import { describe, expect, it, vi, beforeEach } from "vitest";
import { RushMenu } from "../../../src/managers/menus/rush";
import { CompletionTracker } from "../../../src/managers/completionTracker";
import { API_KEY_PLACEHOLDER } from "../../../src/constants";
import { makeSettingsStub } from "../../mocks/settings";
import { createMockCtx } from "../../mocks/context";
import { ApiClient } from "../../../src/api/client";
import { RequestPolicy } from "../../../src/api/client";

describe("RushMenu", () => {
  let tracker: CompletionTracker;
  let settings: ReturnType<typeof makeSettingsStub>;
  let ctx: ReturnType<typeof createMockCtx>;

  beforeEach(() => {
    vi.clearAllMocks();
    tracker = new CompletionTracker();
    settings = makeSettingsStub();
    ctx = createMockCtx(() => null);
  });

  it("notifies when no completion is tracked", async () => {
    const menu = new RushMenu(settings, tracker);
    await menu.show(ctx);

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("No reasoning models"),
      "info",
    );
  });

  it("sends a control request when a completion is tracked", async () => {
    tracker.set({
      modelId: "model-a",
      serverUrl: "http://localhost:9931",
      completionId: "comp-123",
      providerId: "llama-server",
    });

    const postMock = vi.fn().mockResolvedValue({
      status: 200,
      text: () => Promise.resolve(""),
    });
    vi.spyOn(ApiClient.prototype, "post").mockImplementation(postMock as any);

    const menu = new RushMenu(settings, tracker);
    await menu.show(ctx);

    expect(postMock).toHaveBeenCalledWith(
      "/v1/chat/completions/control",
      expect.objectContaining({
        id: "comp-123",
        action: "reasoning_end",
        model: "model-a",
      }),
      expect.any(Number),
      RequestPolicy.Raw,
    );
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("Skipped thinking"),
      "info",
    );

    vi.restoreAllMocks();
  });

  it("notifies on 404 from the control endpoint", async () => {
    tracker.set({
      modelId: "model-a",
      serverUrl: "http://localhost:9931",
      completionId: "comp-123",
      providerId: "llama-server",
    });

    const postMock = vi.fn().mockResolvedValue({
      status: 404,
      text: () => Promise.resolve("not found"),
    });
    vi.spyOn(ApiClient.prototype, "post").mockImplementation(postMock as any);

    const menu = new RushMenu(settings, tracker);
    await menu.show(ctx);

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("does not support endpoint"),
      "info",
    );

    vi.restoreAllMocks();
  });

  it("notifies on network error", async () => {
    tracker.set({
      modelId: "model-a",
      serverUrl: "http://localhost:9931",
      completionId: "comp-123",
      providerId: "llama-server",
    });

    const postMock = vi.fn().mockRejectedValue(new Error("network fail"));
    vi.spyOn(ApiClient.prototype, "post").mockImplementation(postMock as any);

    const menu = new RushMenu(settings, tracker);
    await menu.show(ctx);

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("network fail"),
      "info",
    );

    vi.restoreAllMocks();
  });

  it("falls back to the URL-derived ID when the custom-ID key is the placeholder", async () => {
    tracker.set({
      modelId: "model-a",
      serverUrl: "http://localhost:9931",
      completionId: "comp-123",
      providerId: "mybox",
    });
    const resolveApiKey = vi
      .fn<(id: string) => string>()
      .mockImplementation((id: string) =>
        id === "mybox" ? API_KEY_PLACEHOLDER : "sk-real",
      );
    settings = makeSettingsStub({ resolveApiKey });

    const fetchMock = vi.fn().mockResolvedValue({
      status: 200,
      text: () => Promise.resolve(""),
    });
    vi.stubGlobal("fetch", fetchMock);

    const menu = new RushMenu(settings, tracker);
    await menu.show(ctx);

    expect(resolveApiKey).toHaveBeenCalledWith("mybox");
    expect(resolveApiKey).toHaveBeenCalledWith(
      "llama-server=http://localhost:9931",
    );
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers).toMatchObject({ Authorization: "Bearer sk-real" });

    vi.unstubAllGlobals();
  });

  it("sends the tracked server headers with the control request", async () => {
    tracker.set({
      modelId: "model-a",
      serverUrl: "http://localhost:9931",
      completionId: "comp-123",
      providerId: "llama-server",
      headers: { "X-Access-Token": "tok" },
    });

    // No `post` spy here: the real ApiClient path runs so the fetch init
    // (where headers land) is observable.
    const fetchMock = vi.fn().mockResolvedValue({
      status: 200,
      text: () => Promise.resolve(""),
    });
    vi.stubGlobal("fetch", fetchMock);

    const menu = new RushMenu(settings, tracker);
    await menu.show(ctx);

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("Skipped thinking"),
      "info",
    );
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain("/v1/chat/completions/control");
    expect(init.headers).toMatchObject({ "X-Access-Token": "tok" });

    vi.unstubAllGlobals();
  });
});
