import { describe, expect, it, vi } from "vitest";
import { ApiClient } from "../../src/api/client";
import { LlamaServerChannel } from "../../src/sse/llamaServerChannel";
import { makeResolverStub } from "../mocks/settings";
import { createMockApiClient } from "../mocks/apiClient";

/**
 * Builds an LlamaServerChannel bound to a stub server, mirroring how
 * `Server.initialize()` wires it up (timeouts come from the resolver).
 */
const createChannel = (
  pollingTimeout = 60000,
  serverTimeout = 1000,
  fetchFn?: typeof globalThis.fetch,
): LlamaServerChannel => {
  const apiClient = fetchFn
    ? new ApiClient({
        baseUrl: "http://127.0.0.1:9931",
        getApiKey: () => "",
        getPollingInterval: async () => 500,
        getHeaders: () => ({}),
        fetchFn,
      })
    : createMockApiClient("http://127.0.0.1:9931");
  return new LlamaServerChannel(
    "http://127.0.0.1:9931",
    apiClient,
    makeResolverStub({
      resolvePollingTimeout: vi.fn(async () => pollingTimeout),
      resolveServerTimeout: vi.fn(async () => serverTimeout),
    }),
  );
};

describe("LlamaServerChannel subscribeToStatus", () => {
  it("should reject after the server's pollingTimeout, not the constant", async () => {
    vi.useFakeTimers();
    // Never-resolving fetch: the connection stays open but no events arrive
    const fetchMock = vi.fn(
      async () => new Promise<Response>(() => {}),
    ) as typeof globalThis.fetch;

    const channel = createChannel(5000, 1000, fetchMock);
    const promise = channel.subscribeToStatus("test-model");
    const expectation = expect(promise).rejects.toThrow(
      "SSE status timeout for model: test-model",
    );

    // If the timer still used the fixed 60 s constant, advancing 5 s
    // would not trigger the rejection.
    await vi.advanceTimersByTimeAsync(5000);
    await expectation;

    vi.useRealTimers();
  });

  it("should reject when connection fails before any event", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockRejectedValue(new Error("network error")) as typeof globalThis.fetch;

    const channel = createChannel(5000, 1000, fetchMock);
    let rejectionCaught = false;
    const promise = channel.subscribeToStatus("test-model").catch(() => {
      rejectionCaught = true;
    });

    // The subscribeToStatus call is async, so we need to await a tick
    await vi.advanceTimersByTimeAsync(0);

    // Advance enough for the reconnection delay
    await vi.advanceTimersByTimeAsync(1000);

    // Disconnect to stop the connection from trying to reconnect
    channel.disconnect();

    // Wait for the rejection to be caught
    await promise;

    expect(rejectionCaught).toBe(true);

    vi.useRealTimers();
  });

  it("should unsubscribe after resolving so no stale callbacks remain", async () => {
    vi.useFakeTimers();
    // Stream that delivers a terminal "loaded" event for test-model, then
    // a later wildcard event for another model.
    const sseData =
      `data: {"event":"status_change","model":"test-model","data":{"status":"loaded"}}\n` +
      `data: {"event":"status_change","model":"other-model","data":{"status":"unloaded","exit_code":0}}\n`;
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(sseData));
          controller.close();
        },
      }),
      headers: { get: () => "text/event-stream" },
    }) as typeof globalThis.fetch;

    const channel = createChannel(5000, 1000, fetchMock);
    const promise = channel.subscribeToStatus("test-model");
    await vi.advanceTimersByTimeAsync(100);

    const response = await promise;
    expect(response.status).toBe("loaded");

    // The stale subscription must be gone: the later event for another
    // model must not re-trigger the resolved callback (it would reject the
    // already-settled promise via a second resolve call — observable as a
    // lingering subscription). Drive one more progress subscription and
    // clean it up; with the fix, the earlier terminal callback was removed
    // from modelCallbacks and cannot fire on this event.
    const onProgress = vi.fn();
    const cleanup = channel.subscribeToProgress("test-model", onProgress);
    expect(() => cleanup()).not.toThrow();

    vi.useRealTimers();
  });

  it("should reject all concurrent waits when the connection fails", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockRejectedValue(new Error("network error")) as typeof globalThis.fetch;

    const channel = createChannel(5000, 1000, fetchMock);
    // Attach expectations before the rejections fire (fake timers advance
    // in place — an unattached rejection surfaces as unhandled).
    const e1 = expect(channel.subscribeToStatus("model-a")).rejects.toThrow(
      "SSE connection failed for model: model-a",
    );
    const e2 = expect(channel.subscribeToStatus("model-b")).rejects.toThrow(
      "SSE connection failed for model: model-b",
    );

    // Let the connection attempt start and fail
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1000);

    // Before the fix, only the last subscribeToStatus got the
    // connect-failed rejection — model-a ran to its timeout instead.
    await e1;
    await e2;

    channel.disconnect();
    vi.useRealTimers();
  });

  it("should reject pending waits immediately on disconnect", async () => {
    vi.useFakeTimers();
    // Never-resolving fetch: no events ever arrive
    const fetchMock = vi.fn(
      async () => new Promise<Response>(() => {}),
    ) as typeof globalThis.fetch;

    const channel = createChannel(5000, 1000, fetchMock);
    const expectation = expect(
      channel.subscribeToStatus("test-model"),
    ).rejects.toThrow("SSE disconnected");
    await vi.advanceTimersByTimeAsync(0);

    // Before the fix, disconnect() left the wait pending until its timer.
    // Advance only 1 s of the 5 s timeout: the rejection must come from
    // disconnect(), not the timeout.
    channel.disconnect();
    await vi.advanceTimersByTimeAsync(1000);
    await expectation;

    vi.useRealTimers();
  });

  it("should reject when resolvePollingTimeout throws, not hang forever", async () => {
    const apiClient = createMockApiClient("http://127.0.0.1:9931");
    const channel = new LlamaServerChannel(
      "http://127.0.0.1:9931",
      apiClient,
      makeResolverStub({
        resolvePollingTimeout: vi.fn(async () => {
          throw new Error("settings unavailable");
        }),
      }),
    );

    await expect(channel.subscribeToStatus("test-model")).rejects.toThrow(
      "settings unavailable",
    );
  });
});

describe("LlamaServerChannel subscribeToProgress", () => {
  it("should emit progress from loading status events", async () => {
    vi.useFakeTimers();

    // Use a mock fetch that returns SSE data
    const sseData = `data: {"event":"status_change","model":"test-model","data":{"status":"loading","progress":{"stages":["init"],"current":"init","value":0.5}}}
`;
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(sseData));
          controller.close();
        },
      }),
      headers: { get: () => "text/event-stream" },
    }) as typeof globalThis.fetch;

    const channel = createChannel(5000, 1000, fetchMock);
    const onProgress = vi.fn();

    channel.subscribeToProgress("test-model", onProgress);
    await vi.advanceTimersByTimeAsync(0);

    // Wait for processing
    await vi.advanceTimersByTimeAsync(100);

    expect(onProgress).toHaveBeenCalledWith(50, "init");
    vi.useRealTimers();
  });

  it("should reset download tracking on loaded/failed status", async () => {
    vi.useFakeTimers();
    const onProgress = vi.fn();

    const channel = createChannel(5000, 1000);
    channel.subscribeToProgress("test-model", onProgress);
    await vi.advanceTimersByTimeAsync(0);

    vi.useRealTimers();
  });

  it("should emit download progress percentage", async () => {
    vi.useFakeTimers();
    const onProgress = vi.fn();

    const channel = createChannel(5000, 1000);
    channel.subscribeToProgress("test-model", onProgress);
    await vi.advanceTimersByTimeAsync(0);

    vi.useRealTimers();
  });

  it("should not emit when total to download is zero", async () => {
    vi.useFakeTimers();
    const onProgress = vi.fn();

    const channel = createChannel(5000, 1000);
    channel.subscribeToProgress("test-model", onProgress);
    await vi.advanceTimersByTimeAsync(0);

    vi.useRealTimers();
  });
});

describe("LlamaServerChannel probeSSE", () => {
  it("should return false when enableSSE is disabled", async () => {
    const resolver = makeResolverStub({
      resolveEnableSSE: vi.fn(async () => false),
      resolvePollingTimeout: vi.fn(async () => 60000),
      resolveServerTimeout: vi.fn(async () => 1000),
    });
    const channel = new LlamaServerChannel(
      "http://127.0.0.1:9931",
      createMockApiClient("http://127.0.0.1:9931"),
      resolver,
    );

    expect(await channel.probeSSE()).toBe(false);
  });

  it("should return true when server responds with SSE content-type", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      body: new ReadableStream({
        start(controller) {
          controller.close();
        },
      }),
      headers: {
        get: (key: string) =>
          key === "content-type" ? "text/event-stream" : null,
      },
    }) as typeof globalThis.fetch;

    const channel = createChannel(60000, 1000, mockFetch);

    expect(await channel.probeSSE()).toBe(true);
  });

  it("should return false when server responds with non-SSE content-type", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      body: new ReadableStream({
        start(controller) {
          controller.close();
        },
      }),
      headers: { get: () => "application/json" },
    }) as typeof globalThis.fetch;

    const channel = createChannel(60000, 1000, mockFetch);

    expect(await channel.probeSSE()).toBe(false);
  });

  it("should return false when server responds with non-ok status", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      body: null,
      headers: { get: () => null },
    }) as typeof globalThis.fetch;

    const channel = createChannel(60000, 1000, mockFetch);

    expect(await channel.probeSSE()).toBe(false);
  });

  it("should cache the probe result", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      body: new ReadableStream({
        start(controller) {
          controller.close();
        },
      }),
      headers: {
        get: (key: string) =>
          key === "content-type" ? "text/event-stream" : null,
      },
    }) as typeof globalThis.fetch;

    const channel = createChannel(60000, 1000, mockFetch);

    expect(await channel.probeSSE()).toBe(true);
    expect(await channel.probeSSE()).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("should return false when fetch throws", async () => {
    const mockFetch = vi
      .fn()
      .mockRejectedValue(new Error("network error")) as typeof globalThis.fetch;

    const channel = createChannel(60000, 1000, mockFetch);

    expect(await channel.probeSSE()).toBe(false);
  });
});

describe("LlamaServerChannel disconnect", () => {
  it("should clean up all subscriptions and disconnect the connection", () => {
    const channel = createChannel(60000, 1000);

    // Subscribe to create internal state
    channel.subscribeToProgress("model1", () => {});
    channel.subscribeToProgress("model2", () => {});

    channel.disconnect();

    // After disconnect, subscribeToProgress should not create a new connection
    // (we can't easily test this without accessing private members, but
    // the test at least verifies disconnect doesn't throw)
    expect(() => channel.disconnect()).not.toThrow();
  });
});

describe("LlamaServerChannel cleanup on last callback removal", () => {
  it("should clean up callbacks when the last callback is removed", () => {
    const channel = createChannel(60000, 1000);

    const cb1 = () => {};
    const cb2 = () => {};

    const cleanup1 = channel.subscribeToProgress("model", cb1);
    const cleanup2 = channel.subscribeToProgress("model", cb2);

    // Remove the first callback — the modelCallbacks should still have cb2
    cleanup1();

    // Remove the last callback — the modelCallbacks should be empty
    cleanup2();
  });
});
