import { beforeEach, describe, expect, it, vi } from "vitest";
import { FALLBACK_CTX } from "../../src/constants";
import { GenericServer } from "../../src/servers/genericServer";
import { Mode } from "../../src/enums/mode";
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

const createServer = (overrides = {}) => {
  const apiClient = createMockApiClient("http://127.0.0.1:9931", mockFetch);
  return Object.assign(
    new GenericServer(
      {
        resolveServerTimeout: vi.fn(async () => 5000),
        resolvePollingInterval: vi.fn(async () => 500),
        resolvePollingTimeout: vi.fn(async () => 30000),
        resolveApiKey: vi.fn(() => "test-key"),
        resolveHeaders: vi.fn(() => ({})),
        resolveEnableSSE: vi.fn(async () => true),
      },
      { baseUrl: "http://127.0.0.1:9931", ...overrides },
      apiClient,
    ),
    overrides,
  );
};

describe("GenericServer", () => {
  it("should report mode UNMANAGED", () => {
    expect(createServer().mode).toBe(Mode.GENERIC);
  });

  describe("getModelStatus", () => {
    it("should always return UNMANAGED without contacting the server", async () => {
      const server = createServer();

      expect(await server.getModelStatus("any-model")).toBe(Status.UNMANAGED);
      expect(mockRpc).not.toHaveBeenCalled();
    });
  });

  describe("loadModel / unloadModel", () => {
    it("should be no-ops that never contact the server", async () => {
      const server = createServer();

      await server.loadModel("any-model");
      await server.unloadModel("any-model");

      expect(mockRpc).not.toHaveBeenCalled();
    });
  });

  describe("getCapabilities", () => {
    it("should read input_modalities from /v1/models", async () => {
      mockRpc.mockResolvedValueOnce({
        data: [
          { id: "m", architecture: { input_modalities: ["text", "image"] } },
        ],
      });

      const server = createServer();
      expect(await server.getCapabilities("m")).toEqual(["text", "image"]);
      expect(mockRpc).toHaveBeenCalledWith("/v1/models");
    });

    it("should return ['text'] when the model is missing or lacks modalities", async () => {
      mockRpc.mockResolvedValueOnce({ data: [{ id: "other" }] });

      const server = createServer();
      expect(await server.getCapabilities("m")).toEqual(["text"]);
    });

    it("should return ['text'] when input_modalities filter to empty (audio-only)", async () => {
      mockRpc.mockResolvedValueOnce({
        data: [{ id: "m", architecture: { input_modalities: ["audio"] } }],
      });

      const server = createServer();
      expect(await server.getCapabilities("m")).toEqual(["text"]);
    });

    it("should return ['text'] when /v1/models fails", async () => {
      mockRpc.mockRejectedValueOnce(new Error("network"));

      const server = createServer();
      expect(await server.getCapabilities("m")).toEqual(["text"]);
    });

    it("should never probe /props", async () => {
      mockRpc.mockResolvedValueOnce({ data: [{ id: "m" }] });

      const server = createServer();
      await server.getCapabilities("m");

      expect(
        mockRpc.mock.calls.some(([url]) => String(url).includes("/props")),
      ).toBe(false);
    });

    it("should use override capabilities when set", async () => {
      const server = createServer({
        overrides: { m: { capabilities: ["text", "image"] } },
      });
      expect(await server.getCapabilities("m")).toEqual(["text", "image"]);
    });
  });

  describe("getThinkingLevelMap", () => {
    it("should return every level as supported without contacting the server", async () => {
      const server = createServer();

      expect(await server.getThinkingLevelMap("m")).toEqual({
        minimal: "minimal",
        low: "low",
        medium: "medium",
        high: "high",
        xhigh: "xhigh",
        max: "max",
      });
      expect(mockRpc).not.toHaveBeenCalled();
    });
  });

  describe("getContextSize", () => {
    it("should return n_ctx from /v1/models meta", async () => {
      mockRpc.mockResolvedValueOnce({
        data: [{ id: "m", meta: { n_ctx: 8192 } }],
      });

      const server = createServer();
      expect(await server.getContextSize("m")).toBe(8192);
    });

    it("should return FALLBACK_CTX when meta is missing", async () => {
      mockRpc.mockResolvedValueOnce({ data: [{ id: "m" }] });

      const server = createServer();
      expect(await server.getContextSize("m")).toBe(FALLBACK_CTX);
    });

    it("should return FALLBACK_CTX when /v1/models fails", async () => {
      mockRpc.mockRejectedValueOnce(new Error("network"));

      const server = createServer();
      expect(await server.getContextSize("m")).toBe(FALLBACK_CTX);
    });

    it("should use override when set", async () => {
      const server = createServer({
        overrides: { m: { contextSize: 65536 } },
      });
      expect(await server.getContextSize("m")).toBe(65536);
    });
  });
});
