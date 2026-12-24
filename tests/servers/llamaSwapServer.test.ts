import { beforeEach, describe, expect, it, vi } from "vitest";
import { FallbackContextSizeSettingsItem } from "../../src/settings/items/fallbackContextSize";

const FALLBACK_CTX = FallbackContextSizeSettingsItem.defaultValue;
import { Status } from "../../src/enums/status";
import { Model } from "../../src/models/model";
import { LlamaSwapServer } from "../../src/servers/llamaSwapServer";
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

const createServer = (overrides = {}) => {
  const apiClient = createMockApiClient("http://127.0.0.1:9931", mockFetch);
  return Object.assign(
    new LlamaSwapServer(
      {
        resolveServerTimeout: vi.fn(async () => 5000),
        resolvePollingInterval: vi.fn(async () => 0),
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

describe("LlamaSwapServer", () => {
  describe("getModelStatus", () => {
    it("should return LOADING when /running reports the model as starting", async () => {
      mockRpc.mockImplementation(async (endpoint: string) => {
        if (endpoint === "/running") {
          return { running: [{ model: "test-model", state: "starting" }] };
        }
        return { data: [] };
      });

      const server = createServer();
      const status = await server.getModelStatus("test-model");

      expect(status).toBe(Status.LOADING);
    });

    it("should return LOADED when /running reports the model as ready", async () => {
      mockRpc.mockImplementation(async (endpoint: string) => {
        if (endpoint === "/running") {
          return { running: [{ model: "test-model", state: "ready" }] };
        }
        return { data: [] };
      });

      const server = createServer();
      const status = await server.getModelStatus("test-model");

      expect(status).toBe(Status.LOADED);
    });

    it("should fall back to /v1/models when the model is not in /running", async () => {
      mockRpc.mockImplementation(async (endpoint: string) => {
        if (endpoint === "/running") {
          return { running: [{ model: "other-model", state: "ready" }] };
        }
        return {
          data: [{ id: "test-model", status: { value: "loaded" } }],
        };
      });

      const server = createServer();
      const status = await server.getModelStatus("test-model");

      expect(status).toBe(Status.LOADED);
    });

    it("should fall back to /v1/models when /running fails", async () => {
      mockRpc.mockImplementation(async (endpoint: string) => {
        if (endpoint === "/running") throw new Error("network error");
        return {
          data: [{ id: "test-model", status: { value: "loaded" } }],
        };
      });

      const server = createServer();
      const status = await server.getModelStatus("test-model");

      expect(status).toBe(Status.LOADED);
    });

    it("should return UNMANAGED for peer models", async () => {
      mockRpc.mockResolvedValueOnce({
        data: [
          {
            id: "flashfire/fim",
            meta: { llamaswap: { type: "peer" } },
          },
        ],
      });

      const server = createServer();
      const status = await server.getModelStatus("flashfire/fim");

      expect(status).toBe(Status.UNMANAGED);
    });

    it("should return LOADED when status.value is 'loaded'", async () => {
      mockRpc.mockResolvedValueOnce({
        data: [
          {
            id: "test-model",
            status: {
              value: "loaded",
              args: [],
              preset: "default",
              failed: false,
            },
          },
        ],
      });

      const server = createServer();
      const status = await server.getModelStatus("test-model");

      expect(status).toBe(Status.LOADED);
    });

    it("should return UNLOADED when status.value is 'unloaded'", async () => {
      mockRpc.mockResolvedValueOnce({
        data: [
          {
            id: "test-model",
            status: {
              value: "unloaded",
              args: [],
              preset: "default",
              failed: false,
            },
          },
        ],
      });

      const server = createServer();
      const status = await server.getModelStatus("test-model");

      expect(status).toBe(Status.UNLOADED);
    });

    it("should return UNLOADED when model is not found", async () => {
      mockRpc.mockResolvedValueOnce({
        data: [
          {
            id: "other-model",
            status: { value: "loaded" },
          },
        ],
      });

      const server = createServer();
      const status = await server.getModelStatus("test-model");

      expect(status).toBe(Status.UNLOADED);
    });

    it("should return UNLOADED on error", async () => {
      mockRpc.mockRejectedValueOnce(new Error("network error"));

      const server = createServer();
      const status = await server.getModelStatus("test-model");

      expect(status).toBe(Status.UNLOADED);
    });
  });

  describe("getCapabilities", () => {
    it("should detect image capability when input_modalities includes image", async () => {
      mockRpc.mockResolvedValueOnce({
        data: [
          {
            id: "test-model",
            architecture: {
              input_modalities: ["text", "image"],
              output_modalities: ["text"],
            },
          },
        ],
      });

      const server = createServer();
      const caps = await server.getCapabilities("test-model");

      expect(caps).toEqual(["text", "image"]);
    });

    it("should detect text-only when input_modalities only has text", async () => {
      mockRpc.mockResolvedValueOnce({
        data: [
          {
            id: "test-model",
            architecture: {
              input_modalities: ["text"],
              output_modalities: ["text"],
            },
          },
        ],
      });

      const server = createServer();
      const caps = await server.getCapabilities("test-model");

      expect(caps).toEqual(["text"]);
    });

    it("should return text-only when architecture is undefined", async () => {
      mockRpc.mockResolvedValueOnce({
        data: [{ id: "test-model" }],
      });

      const server = createServer();
      const caps = await server.getCapabilities("test-model");

      expect(caps).toEqual(["text"]);
    });

    it("should return text-only instead of rejecting when the fetch fails", async () => {
      mockRpc.mockRejectedValueOnce(new Error("models error"));

      const server = createServer();

      expect(await server.getCapabilities("test-model")).toEqual(["text"]);
    });

    it("should use override when set", async () => {
      const server = createServer({
        overrides: { "test-model": { capabilities: ["text", "image"] } },
      });
      expect(await server.getCapabilities("test-model")).toEqual([
        "text",
        "image",
      ]);
    });
  });

  describe("getContextSize", () => {
    it("should return n_ctx from meta", async () => {
      mockRpc.mockResolvedValueOnce({
        data: [{ id: "test-model", meta: { n_ctx: 8192 } }],
      });

      const server = createServer();
      const ctx = await server.getContextSize("test-model");

      expect(ctx).toBe(8192);
    });

    it("should return FALLBACK_CTX when meta is missing", async () => {
      mockRpc.mockResolvedValueOnce({
        data: [{ id: "test-model" }],
      });

      const server = createServer();
      const ctx = await server.getContextSize("test-model");

      expect(ctx).toBe(FALLBACK_CTX);
    });

    it("should use override when set", async () => {
      const server = createServer({
        overrides: { "test-model": { contextSize: 65536 } },
      });

      const ctx = await server.getContextSize("test-model");

      expect(ctx).toBe(65536);
    });
  });

  describe("getThinkingLevelMap", () => {
    it("should map supported levels from meta.llamaswap.reasoning_effort_levels", async () => {
      mockRpc.mockResolvedValueOnce({
        data: [
          {
            id: "test-model",
            meta: {
              llamaswap: {
                type: "model",
                reasoning_effort_levels: ["none", "low", "medium", "xhigh"],
              },
            },
          },
        ],
      });

      const server = createServer();
      const map = await server.getThinkingLevelMap("test-model");

      expect(map).toEqual({
        minimal: null,
        low: "low",
        medium: "medium",
        high: null,
        xhigh: "xhigh",
        max: null,
      });
    });

    it("should map supported levels from meta.llamaswap.reasoning.efforts", async () => {
      mockRpc.mockResolvedValueOnce({
        data: [
          {
            id: "test-model",
            meta: {
              llamaswap: {
                type: "model",
                reasoning: { supported: true, efforts: ["low", "high"] },
              },
            },
          },
        ],
      });

      const server = createServer();
      const map = await server.getThinkingLevelMap("test-model");

      expect(map).toEqual({
        minimal: null,
        low: "low",
        medium: null,
        high: "high",
        xhigh: null,
        max: null,
      });
    });

    it("should prefer the legacy flat levels over the rendered shape", async () => {
      mockRpc.mockResolvedValueOnce({
        data: [
          {
            id: "test-model",
            meta: {
              llamaswap: {
                type: "model",
                reasoning_effort_levels: ["low"],
                reasoning: { supported: true, efforts: ["high"] },
              },
            },
          },
        ],
      });

      const server = createServer();
      const map = await server.getThinkingLevelMap("test-model");

      expect(map.low).toBe("low");
      expect(map.high).toBeNull();
    });

    it("should return the default map when reasoning_effort_levels is missing (older llama-swap)", async () => {
      mockRpc.mockResolvedValueOnce({
        data: [{ id: "test-model" }],
      });

      const server = createServer();
      const map = await server.getThinkingLevelMap("test-model");

      expect(map).toEqual({
        minimal: "minimal",
        low: "low",
        medium: "medium",
        high: "high",
        xhigh: "xhigh",
        max: "max",
      });
    });

    it("should return the default map on fetch error", async () => {
      mockRpc.mockRejectedValueOnce(new Error("network error"));

      const server = createServer();
      const map = await server.getThinkingLevelMap("test-model");

      expect(map).toEqual({
        minimal: "minimal",
        low: "low",
        medium: "medium",
        high: "high",
        xhigh: "xhigh",
        max: "max",
      });
    });
  });

  describe("getModelName", () => {
    it("should use llamaswap nested aliases", () => {
      const server = createServer();
      const model = new Model(
        {
          id: "test-model",
          meta: { llamaswap: { aliases: ["my-alias"], type: "proxy" } } as any,
          aliases: ["fallback"],
          tags: [],
          object: "model",
          owned_by: "test",
          created: Date.now(),
        },
        server,
      );
      expect(server.getModelName(model)).toBe("my-alias");
    });

    it("should fall back to standard aliases", () => {
      const server = createServer();
      const model = new Model(
        {
          id: "test-model",
          aliases: ["my-alias"],
          tags: [],
          object: "model",
          owned_by: "test",
          created: Date.now(),
        },
        server,
      );
      expect(server.getModelName(model)).toBe("my-alias");
    });

    it("should fall back to model id", () => {
      const server = createServer();
      const model = new Model(
        {
          id: "test-model",
          tags: [],
          object: "model",
          owned_by: "test",
          created: Date.now(),
        },
        server,
      );
      expect(server.getModelName(model)).toBe("test-model");
    });

    it("should use the name override when set", () => {
      const server = createServer({
        overrides: { "test-model": { name: "Custom Name" } },
      });
      const model = new Model(
        {
          id: "test-model",
          meta: {
            llamaswap: { aliases: ["my-alias"], type: "proxy" },
          } as any,
          tags: [],
          object: "model",
          owned_by: "test",
          created: Date.now(),
        },
        server,
      );
      expect(server.getModelName(model)).toBe("Custom Name");
    });
  });

  describe("isReasoning", () => {
    it("should return false when metadata declares supports_reasoning: false", () => {
      mockRpc.mockResolvedValue({
        data: [
          {
            id: "test-model",
            meta: { llamaswap: { type: "model", supports_reasoning: false } },
          },
        ],
      });

      const server = createServer();
      server.models.push(
        new Model(
          {
            id: "test-model",
            meta: { llamaswap: { type: "model", supports_reasoning: false } },
          } as any,
          server,
        ),
      );

      expect(server.isReasoning("test-model")).toBe(false);
    });

    it("should return true when metadata declares supports_reasoning: true", () => {
      const server = createServer();
      server.models.push(
        new Model(
          {
            id: "test-model",
            meta: { llamaswap: { type: "model", supports_reasoning: true } },
          } as any,
          server,
        ),
      );

      expect(server.isReasoning("test-model")).toBe(true);
    });

    it("should default to true when metadata is absent", () => {
      const server = createServer();
      server.models.push(new Model({ id: "test-model" } as any, server));

      expect(server.isReasoning("test-model")).toBe(true);
    });

    it("should prefer the override over metadata", () => {
      const server = createServer({
        overrides: { "test-model": { reasoning: false } },
      });
      server.models.push(
        new Model(
          {
            id: "test-model",
            meta: { llamaswap: { type: "model", supports_reasoning: true } },
          } as any,
          server,
        ),
      );

      expect(server.isReasoning("test-model")).toBe(false);
    });
  });

  describe("loadModel", () => {
    it("should skip for peer models", async () => {
      mockRpc.mockResolvedValueOnce({
        data: [
          {
            id: "flashfire/fim",
            meta: { llamaswap: { type: "peer" } },
          },
        ],
      });

      const server = createServer();
      await server.loadModel("flashfire/fim");

      expect(mockRpc).not.toHaveBeenCalledWith("/upstream/flashfire/fim");
    });

    it("should call upstream endpoint then poll", async () => {
      const server = createServer();
      mockRpc.mockResolvedValueOnce({ data: [] }); // isPeerModel
      mockRpc.mockResolvedValueOnce({});
      server.getModelStatus = vi.fn().mockResolvedValue(Status.LOADED);
      server.loadModel = LlamaSwapServer.prototype.loadModel;
      await server.loadModel("test-model");
      expect(mockRpc).toHaveBeenCalledWith("/upstream/test-model");
    });

    it("should forward pollingTimeout to the upstream request", async () => {
      const server = createServer();
      mockRpc.mockResolvedValueOnce({ data: [] }); // isPeerModel
      mockRpc.mockResolvedValueOnce({});
      server.getModelStatus = vi.fn().mockResolvedValue(Status.LOADED);
      server.loadModel = LlamaSwapServer.prototype.loadModel;
      await server.loadModel("test-model");

      // createRpcFetch receives the fetch init as 2nd arg
      const init = mockFetch.mock.calls.find((call) =>
        String(call[0]).endsWith("/upstream/test-model"),
      )?.[1] as RequestInit;
      expect(init?.signal).toBeInstanceOf(AbortSignal);
    });

    it("should throw a timeout error when the upstream request times out", async () => {
      const server = createServer();
      mockRpc.mockResolvedValueOnce({ data: [] }); // isPeerModel
      mockRpc.mockRejectedValueOnce(
        new DOMException("signal timed out", "TimeoutError"),
      );

      await expect(server.loadModel("test-model")).rejects.toThrow(
        "Model loading timed out after 30000 ms: test-model",
      );
    });

    it("should throw when upstream fails", async () => {
      const server = createServer();
      mockRpc.mockRejectedValueOnce(new Error("GET failed"));

      await expect(server.loadModel("test-model")).rejects.toThrow(
        "Model loading failed: test-model",
      );
    });
  });

  describe("unloadModel", () => {
    it("should skip for peer models", async () => {
      mockRpc.mockResolvedValueOnce({
        data: [
          {
            id: "flashfire/fim",
            meta: { llamaswap: { type: "peer" } },
          },
        ],
      });

      const server = createServer();
      await server.unloadModel("flashfire/fim");

      expect(mockRpc).not.toHaveBeenCalledWith(
        "/api/models/unload/flashfire/fim",
      );
    });

    it("should call unload endpoint then poll", async () => {
      const server = createServer();
      mockRpc.mockResolvedValueOnce({ data: [] }); // isPeerModel
      mockRpc.mockResolvedValueOnce({});
      server.getModelStatus = vi.fn().mockResolvedValue(Status.UNLOADED);
      server.unloadModel = LlamaSwapServer.prototype.unloadModel;
      await server.unloadModel("test-model");
      expect(mockRpc).toHaveBeenCalledWith("/api/models/unload/test-model");
    });
  });
});
