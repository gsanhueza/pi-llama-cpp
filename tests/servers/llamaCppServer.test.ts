import { beforeEach, describe, expect, it, vi } from "vitest";
import { LlamaCppServer } from "../../src/servers/llamaCppServer";
import { Status } from "../../src/enums/status";
import { createRpcFetch } from "../mocks/rpc";
import { createMockRpc } from "../mocks/mockRpc";
import { createMockApiClient } from "../mocks/apiClient";

/** Per-file isolated mock RPC. */
const mockRpc = createMockRpc();
/** fetch implementation backed by mockRpc — injected into every Server. */
const mockFetch = createRpcFetch(mockRpc);

beforeEach(() => {
  mockRpc.mockReset();
});

/** Minimal concrete subclass — LlamaCppServer is abstract. */
class TestLlamaCppServer extends LlamaCppServer {
  override mode = "test" as never;
  override async getContextSize(): Promise<number> {
    return 0;
  }
}

const createServer = (overrides = {}) => {
  const apiClient = createMockApiClient("http://127.0.0.1:9931", mockFetch);
  return Object.assign(
    new TestLlamaCppServer(
      {
        resolveServerTimeout: vi.fn(async () => 5000),
        resolvePollingInterval: vi.fn(async () => 500),
        resolvePollingTimeout: vi.fn(async () => 30000),
        resolveApiKey: vi.fn(() => "test-key"),
        resolveHeaders: vi.fn(() => ({})),
        resolveEnableSSE: vi.fn(async () => true),
        resolveFallbackContextSize: vi.fn(async () => 128000),
      },
      { baseUrl: "http://127.0.0.1:9931", ...overrides },
      apiClient,
    ),
    overrides,
  );
};

describe("LlamaCppServer fetchModelProps", () => {
  it("should call the /props endpoint with model id", async () => {
    mockRpc.mockResolvedValueOnce({
      is_sleeping: false,
      default_generation_settings: {},
      total_slots: 1,
      model_alias: "test",
      model_path: "/path/to/model.gguf",
      modalities: { vision: false, audio: false },
      media_marker: "",
      endpoint_slots: false,
      endpoint_props: false,
      endpoint_metrics: false,
      webui: false,
      webui_settings: {},
      chat_template: "",
      chat_template_caps: {},
      bos_token: "",
      eos_token: "",
      build_info: "",
    });

    const server = createServer();
    const result = await server.fetchModelProps("test-model");

    expect(result.is_sleeping).toBe(false);
    expect(mockRpc).toHaveBeenCalledWith(
      "/props?model=test-model&autoload=false",
    );
  });
});

describe("LlamaCppServer getThinkingLevelMap", () => {
  it("should return all levels as supported when /props fails", async () => {
    mockRpc.mockRejectedValueOnce(new Error("props error"));

    const server = createServer();
    const result = await server.getThinkingLevelMap("test-model");

    expect(result).toEqual({
      minimal: "minimal",
      low: "low",
      medium: "medium",
      high: "high",
      xhigh: "xhigh",
      max: "max",
    });
  });

  it("should return all levels as supported when effort not supported", async () => {
    mockRpc.mockResolvedValueOnce({
      chat_template_caps: { supports_reasoning_effort: false },
    });

    const server = createServer();
    const result = await server.getThinkingLevelMap("test-model");

    expect(result).toEqual({
      minimal: "minimal",
      low: "low",
      medium: "medium",
      high: "high",
      xhigh: "xhigh",
      max: "max",
    });
  });

  it("should mark unsupported levels as null when effort is supported", async () => {
    mockRpc.mockResolvedValueOnce({
      chat_template_caps: {
        supports_reasoning_effort: true,
        reasoning_effort_levels: ["low", "medium", "high"],
      },
    });

    const server = createServer();
    const result = await server.getThinkingLevelMap("test-model");

    expect(result).toEqual({
      minimal: null,
      low: "low",
      medium: "medium",
      high: "high",
      xhigh: null,
      max: null,
    });
  });

  it("should fall back to all levels when reasoning_effort_levels is empty", async () => {
    mockRpc.mockResolvedValueOnce({
      chat_template_caps: {
        supports_reasoning_effort: true,
        reasoning_effort_levels: [],
      },
    });

    const server = createServer();
    const result = await server.getThinkingLevelMap("test-model");

    expect(result).toEqual({
      minimal: "minimal",
      low: "low",
      medium: "medium",
      high: "high",
      xhigh: "xhigh",
      max: "max",
    });
  });

  it("should fall back to all levels when reasoning_effort_levels is absent", async () => {
    mockRpc.mockResolvedValueOnce({
      chat_template_caps: {
        supports_reasoning_effort: true,
      },
    });

    const server = createServer();
    const result = await server.getThinkingLevelMap("test-model");

    expect(result).toEqual({
      minimal: "minimal",
      low: "low",
      medium: "medium",
      high: "high",
      xhigh: "xhigh",
      max: "max",
    });
  });
});

describe("LlamaCppServer getModelStatus", () => {
  it("should return LOADED when not sleeping and no error", async () => {
    mockRpc.mockResolvedValueOnce({ is_sleeping: false });
    const server = createServer();
    expect(await server.getModelStatus("m")).toBe(Status.LOADED);
  });

  it("should return SLEEPING when is_sleeping is true", async () => {
    mockRpc.mockResolvedValueOnce({ is_sleeping: true });
    const server = createServer();
    expect(await server.getModelStatus("m")).toBe(Status.SLEEPING);
  });

  it("should return LOADING when error code is 503", async () => {
    mockRpc.mockResolvedValueOnce({ error: { code: 503 } });
    const server = createServer();
    expect(await server.getModelStatus("m")).toBe(Status.LOADING);
  });

  it("should return UNLOADED when model is not loaded", async () => {
    mockRpc.mockResolvedValueOnce({
      error: { code: 400, message: "model is not loaded" },
    });
    const server = createServer();
    expect(await server.getModelStatus("m")).toBe(Status.UNLOADED);
  });

  it("should return FAILED for other errors", async () => {
    mockRpc.mockResolvedValueOnce({ error: { code: 500 } });
    const server = createServer();
    expect(await server.getModelStatus("m")).toBe(Status.FAILED);
  });

  it("should return FAILED on exception", async () => {
    mockRpc.mockRejectedValueOnce(new Error("network"));
    const server = createServer();
    expect(await server.getModelStatus("m")).toBe(Status.FAILED);
  });
});

describe("LlamaCppServer getCapabilities", () => {
  it("should return ['text','image'] when modalities.vision is true", async () => {
    mockRpc.mockResolvedValueOnce({ modalities: { vision: true } });
    const server = createServer();
    expect(await server.getCapabilities("m")).toEqual(["text", "image"]);
  });

  it("should return ['text'] when modalities.vision is false", async () => {
    mockRpc.mockResolvedValueOnce({ modalities: { vision: false } });
    const server = createServer();
    expect(await server.getCapabilities("m")).toEqual(["text"]);
  });

  it("should fall back to /v1/models when /props fails", async () => {
    mockRpc
      .mockRejectedValueOnce(new Error("props error"))
      .mockResolvedValueOnce({
        data: [
          { id: "m", architecture: { input_modalities: ["text", "image"] } },
        ],
      });
    const server = createServer();
    expect(await server.getCapabilities("m")).toEqual(["text", "image"]);
  });

  it("should return ['text'] when model not found in fallback", async () => {
    mockRpc
      .mockRejectedValueOnce(new Error("props error"))
      .mockResolvedValueOnce({ data: [] });
    const server = createServer();
    expect(await server.getCapabilities("m")).toEqual(["text"]);
  });

  it("should return ['text'] instead of rejecting when both fetches fail", async () => {
    mockRpc
      .mockRejectedValueOnce(new Error("props error"))
      .mockRejectedValueOnce(new Error("models error"));
    const server = createServer();
    expect(await server.getCapabilities("m")).toEqual(["text"]);
  });

  it("should return ['text'] when model has no input_modalities", async () => {
    mockRpc
      .mockRejectedValueOnce(new Error("props error"))
      .mockResolvedValueOnce({ data: [{ id: "m" }] });
    const server = createServer();
    expect(await server.getCapabilities("m")).toEqual(["text"]);
  });

  it("should use override capabilities when set", async () => {
    const server = createServer({
      overrides: { m: { capabilities: ["text", "image"] } },
    });
    expect(await server.getCapabilities("m")).toEqual(["text", "image"]);
  });
});
