import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClient } from "../../src/api/client";
import { SSEConnection } from "../../src/sse/connection";
import { PollingIntervalSettingsItem } from "../../src/settings/items/pollingInterval";

describe("SSEConnection", () => {
  afterEach(() => {
    // Disconnect any connections still alive from previous tests so they
    // don't get disconnected again.
  });

  it("should connect and call onMessage with parsed events", async () => {
    // Mock stream response with SSE data
    const sseData = `data: {"event":"status_change","model":"test-model","data":{"status":"loading"}}
data: {"event":"status_change","model":"test-model","data":{"status":"loaded"}}
`;
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(sseData));
          controller.close();
        },
      }),
      headers: { get: () => "text/event-stream" },
    }) as typeof globalThis.fetch;

    const apiClient = new ApiClient({
      baseUrl: "http://127.0.0.1:9999",
      getApiKey: () => "test-key",
      getPollingInterval: async () => PollingIntervalSettingsItem.defaultValue,
      getHeaders: () => ({}),
      fetchFn: mockFetch,
    });
    const messages: unknown[] = [];
    const conn = new SSEConnection(
      apiClient,
      async () => PollingIntervalSettingsItem.defaultValue,
    );

    conn.connect("http://127.0.0.1:9999/models/sse", (data) => {
      messages.push(data);
    });

    // Wait for the connection to process
    await new Promise((r) => setTimeout(r, 100));
    conn.disconnect();

    expect(messages.length).toBeGreaterThan(0);
    expect(messages[0]).toEqual({
      event: "status_change",
      model: "test-model",
      data: { status: "loading" },
    });
  });

  it("should disconnect and stop reconnection", async () => {
    const mockFetch = vi
      .fn()
      .mockReturnValue(
        new Promise<Response>(() => {}),
      ) as typeof globalThis.fetch;
    const apiClient = new ApiClient({
      baseUrl: "http://127.0.0.1:9999",
      getApiKey: () => "test-key",
      getPollingInterval: async () => PollingIntervalSettingsItem.defaultValue,
      getHeaders: () => ({}),
      fetchFn: mockFetch,
    });
    const conn = new SSEConnection(
      apiClient,
      async () => PollingIntervalSettingsItem.defaultValue,
    );

    conn.connect("http://127.0.0.1:9999/models/sse", () => {});

    // Give it a moment to start connecting
    await new Promise((r) => setTimeout(r, 50));

    // Disconnect should stop the connection
    conn.disconnect();

    // Should not have made multiple fetch calls (no reconnection)
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("should wait for the resolver-provided delay between reconnects", async () => {
    vi.useFakeTimers();
    try {
      // Always-failing endpoint
      const mockFetch = vi
        .fn()
        .mockRejectedValue(
          new Error("connection refused"),
        ) as unknown as typeof globalThis.fetch;
      const apiClient = new ApiClient({
        baseUrl: "http://127.0.0.1:9999",
        getApiKey: () => "test-key",
        getPollingInterval: async () =>
          PollingIntervalSettingsItem.defaultValue,
        getHeaders: () => ({}),
        fetchFn: mockFetch,
      });
      const reconnectDelay = vi.fn(async () => 5000);
      const conn = new SSEConnection(apiClient, reconnectDelay);

      conn.connect("http://127.0.0.1:9999/models/sse", () => {});
      await vi.advanceTimersByTimeAsync(0);
      expect(mockFetch).toHaveBeenCalledTimes(1);

      // Before the delay elapses: no retry
      await vi.advanceTimersByTimeAsync(4999);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(reconnectDelay).toHaveBeenCalledTimes(1);

      // After the injected delay: exactly one retry, delay re-resolved
      await vi.advanceTimersByTimeAsync(1);
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(reconnectDelay).toHaveBeenCalledTimes(2);

      conn.disconnect();
    } finally {
      vi.useRealTimers();
    }
  });
});
