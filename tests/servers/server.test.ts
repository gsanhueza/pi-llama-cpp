import { beforeEach, describe, expect, it, vi } from "vitest";
import { API_KEY_PLACEHOLDER } from "../../src/constants";
import { Server } from "../../src/servers/server";
import { ModelFilter } from "../../src/servers/modelFilter";
import { Probe } from "../../src/servers/probe";
import { createMockServer } from "../mocks/server";
import type { CreateMockServerOptions } from "../mocks/server";
import { createRpcFetch } from "../mocks/rpc";
import { createMockRpc } from "../mocks/mockRpc";
import { Status } from "../../src/enums/status";
import { Model } from "../../src/models/model";
import { makeResolverStub } from "../mocks/settings";

/** Per-file isolated mock RPC. */
const mockRpc = createMockRpc();
/** fetch implementation backed by mockRpc — injected into every Server. */
const mockFetch = createRpcFetch(mockRpc);

/** Helper: build a real Server wired to this file's mock RPC. */
const createRpcServer = (opts: CreateMockServerOptions = {}): Server =>
  createMockServer({ ...opts, fetchFn: mockFetch });

beforeEach(() => {
  mockRpc.mockClear();
});

describe("Server providerId", () => {
  it("should use customId when set", () => {
    const server = createMockServer({
      options: { baseUrl: "http://127.0.0.1:9931", customId: "my-server" },
    });
    expect(server.providerId).toBe("my-server");
  });

  it("should generate a unique provider ID from baseUrl", () => {
    const server = createMockServer({
      options: { baseUrl: "http://127.0.0.1:9931" },
    });
    expect(server.providerId).toBe("llama-server=http://127.0.0.1:9931");
  });

  it("should generate different IDs for different baseUrls", () => {
    const server1 = createMockServer({
      options: { baseUrl: "http://127.0.0.1:9931" },
    });
    const server2 = createMockServer({
      options: { baseUrl: "http://127.0.0.1:8081" },
    });
    expect(server1.providerId).not.toBe(server2.providerId);
  });
});

describe("Server providerName", () => {
  it("should generate a human-readable provider name", () => {
    const server = createMockServer({
      options: { baseUrl: "http://127.0.0.1:9931" },
    });
    expect(server.providerName).toBe("Llama.cpp (http://127.0.0.1:9931)");
  });

  it("should include customName when set", () => {
    const server = createMockServer({
      options: { baseUrl: "http://127.0.0.1:9931", customName: "my-server" },
    });
    expect(server.providerName).toBe("Llama.cpp (my-server)");
  });
});

describe("Server headers", () => {
  it("returns empty object when no headers are set", () => {
    const server = createMockServer({
      options: { baseUrl: "http://127.0.0.1:9931" },
    });
    expect(server.headers).toEqual({});
  });

  it("returns resolved headers from resolver", () => {
    const resolver = makeResolverStub({
      resolveHeaders: vi.fn(() => ({ "X-Custom": "value" })),
    });
    const server = createMockServer({
      resolver,
      options: {
        baseUrl: "http://127.0.0.1:9931",
        headers: { "X-Raw": "raw" },
      },
    });
    expect(server.headers).toEqual({ "X-Custom": "value" });
  });
});

describe("Server apiKey", () => {
  it("should use key from customId resolver", () => {
    const customResolver = makeResolverStub({
      resolveApiKey: vi.fn((id) =>
        id === "my-server" ? "custom-key" : API_KEY_PLACEHOLDER,
      ),
    });
    const server = createMockServer({
      resolver: customResolver,
      options: { baseUrl: "http://127.0.0.1:9931", customId: "my-server" },
    });
    expect(server.apiKey).toBe("custom-key");
  });
});

describe("Server apiBaseUrl", () => {
  it("should append the ENDPOINT_PREFIX to baseUrl", () => {
    const server = createMockServer({
      options: { baseUrl: "http://127.0.0.1:9931" },
    });
    expect(server.apiBaseUrl).toBe("http://127.0.0.1:9931/v1");
  });

  it("should not double the prefix when baseUrl already ends with it", () => {
    const server = createMockServer({
      options: { baseUrl: "http://127.0.0.1:9931/v1" },
    });
    expect(server.apiBaseUrl).toBe("http://127.0.0.1:9931/v1");
  });

  it("should keep baseUrl untouched for provider identity", () => {
    const server = createMockServer({
      options: { baseUrl: "http://127.0.0.1:9931" },
    });
    expect(server.baseUrl).toBe("http://127.0.0.1:9931");
    expect(server.providerId).toBe("llama-server=http://127.0.0.1:9931");
  });
});

describe("Server fetchModels", () => {
  it("should call the /models endpoint", async () => {
    mockRpc.mockResolvedValueOnce({
      data: [{ id: "model1" }],
      models: [{ id: "model1" }],
      object: "list",
    });

    const server = createRpcServer();
    const result = await server.fetchModels();

    expect(result).toEqual({
      data: [{ id: "model1" }],
      models: [{ id: "model1" }],
      object: "list",
    });
    expect(mockRpc).toHaveBeenCalledWith("/v1/models");
  });
});

// ── Base class: getModelStatus/getCapabilities/getThinkingLevelMap/fetchModelProps
// moved to LlamaCppServer — their describes live in tests/servers/llamaCppServer.test.ts ──
// former base-class describes moved to tests/servers/llamaCppServer.test.ts ──

// ── Base class: findOverrideForModel ──

describe("Server findOverrideForModel", () => {
  it("should return the most specific (longest) matching override", () => {
    const server = createRpcServer({
      options: {
        overrides: {
          phi: { contextSize: 4096 },
          "phi-3": { contextSize: 8192 },
        },
      },
    });
    expect(server.findOverrideForModel("phi-3-4bit")).toEqual({
      contextSize: 8192,
    });
  });

  it("should return undefined when no key matches", () => {
    const server = createRpcServer({
      options: { overrides: { llama: { contextSize: 4096 } } },
    });
    expect(server.findOverrideForModel("gpt")).toBeUndefined();
  });

  it("should ignore empty keys", () => {
    const server = createRpcServer({
      options: { overrides: { "": { contextSize: 100 } } },
    });
    expect(server.findOverrideForModel("anything")).toBeUndefined();
  });
});

// ── Base class: getModelName ──

describe("Server getModelName", () => {
  it("should return the first alias from /v1/models", () => {
    const server = createRpcServer();
    const model = new Model(
      {
        id: "llama-3",
        aliases: ["llama-3-8b", "llama3"],
        tags: [],
        object: "model",
        owned_by: "test",
        created: Date.now(),
      },
      server,
    );
    expect(server.getModelName(model)).toBe("llama-3-8b");
  });

  it("should fall back to model id when no aliases", () => {
    const server = createRpcServer();
    const model = new Model(
      {
        id: "x",
        tags: [],
        object: "model",
        owned_by: "test",
        created: Date.now(),
      },
      server,
    );
    expect(server.getModelName(model)).toBe("x");
  });

  it("should use the name override when set", () => {
    const server = createRpcServer({
      options: { overrides: { m: { name: "Custom Name" } } },
    });
    const model = new Model(
      {
        id: "m",
        aliases: ["alias"],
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

// ── Base class: getMaxTokens ──

describe("Server getMaxTokens", () => {
  it("should use override maxTokens when set", () => {
    const server = createRpcServer({
      options: { overrides: { m: { maxTokens: 2048 } } },
    });
    expect(server.getMaxTokens("m", 8192)).toBe(2048);
  });

  it("should ignore maxTokens override when 0", () => {
    const server = createRpcServer({
      options: { overrides: { m: { maxTokens: 0 } } },
    });
    expect(server.getMaxTokens("m", 8192)).toBe(8192);
  });

  it("should return contextSize when no override", () => {
    const server = createRpcServer();
    expect(server.getMaxTokens("m", 4096)).toBe(4096);
  });
});

// ── Base class: isReasoning ──

describe("Server isReasoning", () => {
  it("should use override reasoning when set", () => {
    const server = createRpcServer({
      options: { overrides: { m: { reasoning: false } } },
    });
    expect(server.isReasoning("m")).toBe(false);
  });

  it("should default to true when no override", () => {
    const server = createRpcServer();
    expect(server.isReasoning("m")).toBe(true);
  });
});

// ── Probe.isTimeout ──

describe("Probe.isTimeout", () => {
  it("should return true for TimeoutError", () => {
    const err = new Error("timeout");
    err.name = "TimeoutError";
    expect(Probe.isTimeout(err)).toBe(true);
  });

  it("should return true for AbortError", () => {
    const err = new Error("abort");
    err.name = "AbortError";
    expect(Probe.isTimeout(err)).toBe(true);
  });

  it("should return false for other errors", () => {
    expect(Probe.isTimeout(new Error("other"))).toBe(false);
  });

  it("should return false for non-Error values", () => {
    expect(Probe.isTimeout("string")).toBe(false);
    expect(Probe.isTimeout(null)).toBe(false);
    expect(Probe.isTimeout(undefined)).toBe(false);
  });
});

// ── Base class: loadModel / pollModelStatus ──

describe("Server loadModel", () => {
  it("should return early when model is already LOADED", async () => {
    const server = createRpcServer();
    server.getModelStatus = vi.fn().mockResolvedValue(Status.LOADED);
    server.loadModel = Server.prototype.loadModel;
    await server.loadModel("m");
    // no HTTP calls, no polling — just returns
  });

  it("should return early when model is SLEEPING", async () => {
    const server = createRpcServer();
    server.getModelStatus = vi.fn().mockResolvedValue(Status.SLEEPING);
    server.loadModel = Server.prototype.loadModel;
    await server.loadModel("m");
  });

  it("should call POST /models/load then poll when model is not loaded", async () => {
    const server = createRpcServer();
    server.getModelStatus = vi
      .fn()
      .mockResolvedValueOnce(Status.UNLOADED) // triggers load path
      .mockResolvedValue(Status.LOADED); // polling succeeds
    server.loadModel = Server.prototype.loadModel;
    await server.loadModel("m");
    expect(mockRpc).toHaveBeenCalledWith("/models/load", { model: "m" });
  });
});

describe("Server pollModelStatus (via loadModel)", () => {
  it("should throw when expecting LOADED but getting UNLOADED", async () => {
    const server = createRpcServer();
    server.getModelStatus = vi.fn().mockResolvedValue(Status.UNLOADED);
    server.loadModel = Server.prototype.loadModel;
    await expect(server.loadModel("m")).rejects.toThrow(
      "Model loading failed: m",
    );
  });

  it("should throw immediately when the model reports FAILED during load", async () => {
    const server = createRpcServer();
    server.getModelStatus = vi
      .fn()
      .mockResolvedValueOnce(Status.UNLOADED) // triggers the load path
      .mockResolvedValue(Status.FAILED); // polling sees the terminal state
    server.loadModel = Server.prototype.loadModel;
    await expect(server.loadModel("m")).rejects.toThrow(
      "Model loading failed: m",
    );
  });

  it("should throw immediately when the model reports FAILED during unload", async () => {
    const server = createRpcServer();
    server.getModelStatus = vi
      .fn()
      .mockResolvedValueOnce(Status.LOADED) // pre-check passes
      .mockResolvedValue(Status.FAILED); // polling sees the terminal state
    server.unloadModel = Server.prototype.unloadModel;
    await expect(server.unloadModel("m")).rejects.toThrow(
      "Model unloading failed: m",
    );
  });
});

describe("Server unloadModel", () => {
  it("should call POST /models/unload then poll for UNLOADED", async () => {
    const server = createRpcServer();
    server.getModelStatus = vi
      .fn()
      .mockResolvedValueOnce(Status.LOADED) // pre-check
      .mockResolvedValue(Status.UNLOADED); // polling succeeds
    server.unloadModel = Server.prototype.unloadModel;
    await server.unloadModel("m");
    expect(mockRpc).toHaveBeenCalledWith("/models/unload", { model: "m" });
  });
});

describe("Server initialize", () => {
  it("should fetch models and populate them without probing /props (mode is factory-owned)", async () => {
    mockRpc.mockResolvedValueOnce({ data: [{ id: "m" }], object: "list" });

    const server = createRpcServer();
    server.initialize = Server.prototype.initialize;
    await server.initialize();

    expect(mockRpc).toHaveBeenCalledWith("/v1/models");
    expect(mockRpc).not.toHaveBeenCalledWith("/props?autoload=false");
    expect(server.models.map((m) => m.id)).toEqual(["m"]);
  });

  it("should apply the models filter and surface warnings", async () => {
    mockRpc.mockResolvedValueOnce({
      data: [{ id: "a" }, { id: "b" }, { id: "c" }],
      object: "list",
    });

    const server = createRpcServer({
      options: {
        baseUrl: "http://127.0.0.1:9931",
        models: ["a", "-b", "typo"],
      },
    });
    server.initialize = Server.prototype.initialize;
    await server.initialize();

    // Plain entries replace the base: ["a"]; "-b" is a no-op on it.
    expect(server.models.map((m) => m.id)).toEqual(["a"]);
    expect(server.takeWarnings()).toHaveLength(1); // "typo" matches nothing
    expect(server.takeWarnings()).toHaveLength(0); // drained
  });

  it("should keep zero models for an empty or unmatched filter", async () => {
    mockRpc.mockResolvedValueOnce({
      data: [{ id: "a" }, { id: "b" }],
      object: "list",
    });

    const server = createRpcServer({
      options: { baseUrl: "http://127.0.0.1:9931", models: [] },
    });
    server.initialize = Server.prototype.initialize;
    await server.initialize();

    expect(server.models).toEqual([]);
    expect(server.takeWarnings()).toEqual([]);
  });

  it("should ignore a malformed filter (all reported models kept)", async () => {
    mockRpc.mockResolvedValueOnce({ data: [{ id: "a" }], object: "list" });

    const server = createRpcServer({
      options: { baseUrl: "http://127.0.0.1:9931", models: ["+a"] },
    });
    server.initialize = Server.prototype.initialize;
    await server.initialize();

    expect(server.models.map((m) => m.id)).toEqual(["a"]);
    expect(server.takeWarnings()).toHaveLength(1);
  });
});

describe("ModelFilter.applyModelFilter", () => {
  const reported = ["m1", "m2", "m3"];

  it("should keep everything when the filter is absent", () => {
    expect(ModelFilter.applyModelFilter(reported, undefined)).toEqual({
      kept: reported,
      warnings: [],
    });
  });

  it("should keep zero models for an empty filter", () => {
    expect(ModelFilter.applyModelFilter(reported, [])).toEqual({
      kept: [],
      warnings: [],
    });
  });

  it("should treat plain entries as an allowlist", () => {
    expect(ModelFilter.applyModelFilter(reported, ["m1", "m3"])).toEqual({
      kept: ["m1", "m3"],
      warnings: [],
    });
  });

  it("should treat only-minus entries as a blocklist", () => {
    expect(ModelFilter.applyModelFilter(reported, ["-m2"])).toEqual({
      kept: ["m1", "m3"],
      warnings: [],
    });
  });

  it("should let plain entries replace the base before modifiers apply", () => {
    expect(ModelFilter.applyModelFilter(reported, ["m1", "-m2"])).toEqual({
      kept: ["m1"],
      warnings: [],
    });
  });

  it("should apply modifiers in order", () => {
    expect(ModelFilter.applyModelFilter(reported, ["-m1", "-m2"])).toEqual({
      kept: ["m3"],
      warnings: [],
    });
  });

  it("should warn on unmatched entries but keep zero models for an unmatched allowlist", () => {
    const { kept, warnings } = ModelFilter.applyModelFilter(reported, ["typo"]);
    expect(kept).toEqual([]);
    expect(warnings).toEqual([
      "[pi-llama-cpp]\nIgnoring models entry 'typo' (matches no reported model)",
    ]);
  });

  it("should warn on unmatched -name entries without touching the rest", () => {
    expect(ModelFilter.applyModelFilter(reported, ["-nope"])).toEqual({
      kept: reported,
      warnings: [
        "[pi-llama-cpp]\nIgnoring models entry '-nope' (matches no reported model)",
      ],
    });
  });

  it("should fail soft on +name and non-string entries", () => {
    for (const entries of [["+m1"], ["m1", 42], "not-an-array"]) {
      expect(ModelFilter.applyModelFilter(reported, entries as never)).toEqual({
        kept: reported,
        warnings: [
          `[pi-llama-cpp]\nIgnoring invalid models filter (takes plain names or -name entries): ${JSON.stringify(entries)}`,
        ],
      });
    }
  });

  it("should deduplicate kept models", () => {
    expect(ModelFilter.applyModelFilter(reported, ["m1", "m1"])).toEqual({
      kept: ["m1"],
      warnings: [],
    });
  });
});

describe("Server pollModelStatus timeout", () => {
  it("should throw when polling exceeds timeout", async () => {
    const server = createRpcServer({
      resolver: {
        resolveServerTimeout: vi.fn(async () => 5000),
        resolvePollingInterval: vi.fn(async () => 5),
        resolvePollingTimeout: vi.fn(async () => 10),
        resolveApiKey: vi.fn(() => "test-key"),
        resolveHeaders: vi.fn(() => ({})),
        resolveEnableSSE: vi.fn(async () => true),
        resolveFallbackContextSize: vi.fn(async () => 128000),
      },
    });
    server.getModelStatus = vi.fn().mockResolvedValue(Status.LOADING); // never matches
    let tick = 0;
    (server as unknown as { now: ReturnType<typeof vi.fn> }).now = vi
      .fn()
      .mockImplementation(() => ++tick * 5); // 5, 10, 15… exceeds 10ms
    server.loadModel = Server.prototype.loadModel;

    await expect(server.loadModel("m")).rejects.toThrow("timed out");
  });
});
