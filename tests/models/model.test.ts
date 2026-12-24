import { describe, expect, it, vi } from "vitest";
import { Status } from "../../src/enums/status";
import { DataProperty } from "../../src/interfaces/endpoints/models";
import { Model } from "../../src/models/model";
import { THINKING_LEVELS } from "../../src/constants";
import type { SingleServer } from "../../src/servers/singleServer";
import { createMockServer } from "../mocks/server";

const createModel = (
  extra: Partial<DataProperty> = {},
  serverOverrides: Partial<SingleServer> = {},
) =>
  new Model(
    {
      id: "test-model",
      aliases: ["test-alias"],
      tags: [],
      object: "model",
      owned_by: "test",
      created: Date.now(),
      ...extra,
    },
    createMockServer({
      overrides: {
        findOverrideForModel: vi.fn(),
        getCapabilities: vi
          .fn()
          .mockResolvedValue(["text"] as ("text" | "image")[]),
        getContextSize: vi.fn().mockResolvedValue(4096),
        getModelStatus: vi.fn().mockResolvedValue(Status.LOADED),
        getMaxTokens: vi.fn().mockReturnValue(4096),
        ...serverOverrides,
      },
    }),
  );

/** DataProperty extras for a decision-only model (no text output). */
const decisionOnly = {
  architecture: {
    input_modalities: ["text"],
    output_modalities: ["decisions"],
  },
} as Partial<DataProperty>;

/** DataProperty extras for a model that can decide and generate text. */
const decisionAndText = {
  architecture: {
    input_modalities: ["text"],
    output_modalities: ["text", "decisions"],
  },
} as Partial<DataProperty>;

describe("Model (facade)", () => {
  describe("id", () => {
    it("returns the model id", () => {
      const model = createModel({ id: "my-model" });
      expect(model.id).toBe("my-model");
    });
  });

  describe("name", () => {
    it("returns the first alias", () => {
      expect(createModel().name).toBe("test-alias");
    });

    it("falls back to id when no aliases", () => {
      expect(createModel({ aliases: undefined }).name).toBe("test-model");
    });
  });

  describe("serverUrl", () => {
    it("returns the server base URL", () => {
      expect(createModel().serverUrl).toBe("http://127.0.0.1:9931");
    });
  });

  describe("serverId", () => {
    it("returns the server provider ID", () => {
      expect(createModel().serverId).toBe("llama-server=http://127.0.0.1:9931");
    });
  });

  describe("reasoning", () => {
    it("defaults to true", () => {
      const model = createModel();
      expect(model.reasoning).toBe(true);
    });

    it("uses override when set", () => {
      const server = createMockServer({
        overrides: { findOverrideForModel: () => ({ reasoning: false }) },
      });
      const model = new Model(
        {
          id: "test-model",
          aliases: ["test-alias"],
          tags: [],
          object: "model",
          owned_by: "test",
          created: Date.now(),
        },
        server,
      );
      expect(model.reasoning).toBe(false);
    });
  });

  describe("clampThinkingLevel", () => {
    /** Qwen4-style template: only low, high and xhigh render. */
    const qwen4Map: Record<string, string | null> = {
      minimal: null,
      low: "low",
      medium: null,
      high: "high",
      xhigh: "xhigh",
      max: null,
    };

    it("keeps supported levels as-is", async () => {
      const model = createModel(
        {},
        {
          getThinkingLevelMap: async () => qwen4Map,
        },
      );
      expect(await model.clampThinkingLevel("low")).toBe("low");
    });

    it("clamps an unsupported level up to the closest supported one", async () => {
      const model = createModel(
        {},
        {
          getThinkingLevelMap: async () => qwen4Map,
        },
      );
      expect(await model.clampThinkingLevel("medium")).toBe("high");
    });

    it("falls back down when nothing above is supported", async () => {
      const map: Record<string, string | null> = {
        minimal: null,
        low: "low",
        medium: null,
        high: null,
        xhigh: null,
        max: null,
      };
      const model = createModel({}, { getThinkingLevelMap: async () => map });
      expect(await model.clampThinkingLevel("xhigh")).toBe("low");
    });

    it("is a no-op when every level is supported", async () => {
      const map = Object.fromEntries(THINKING_LEVELS.map((l) => [l, l]));
      const model = createModel(
        {},
        {
          getThinkingLevelMap: async () => map,
        },
      );
      expect(await model.clampThinkingLevel("medium")).toBe("medium");
    });
  });

  describe("getLabel", () => {
    it("returns icon + name for loaded status", async () => {
      const model = createModel();
      const label = await model.getLabel();
      expect(label).toBe("🟢 test-alias");
    });

    it("returns correct icon for unloaded status", async () => {
      const server = createMockServer({
        overrides: { getModelStatus: () => Promise.resolve(Status.UNLOADED) },
      });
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
      const label = await model.getLabel();
      expect(label).toBe("⚪ my-alias");
    });
  });

  describe("getInfo", () => {
    it("returns formatted model info", async () => {
      const info = await createModel().getInfo();
      expect(info).toContain("test-model");
      expect(info).toContain("test-alias");
    });
  });

  describe("load", () => {
    it("delegates to server.loadModel", async () => {
      const model = createModel();
      await model.load();
      expect(model.server.loadModel).toHaveBeenCalledWith("test-model");
    });
  });

  describe("unload", () => {
    it("delegates to server.unloadModel", async () => {
      const model = createModel();
      await model.unload();
      expect(model.server.unloadModel).toHaveBeenCalledWith("test-model");
    });
  });

  describe("samplingParams passthrough (via toProviderConfig)", () => {
    it("should pass samplingParams through to the provider config", async () => {
      const server = createMockServer({
        overrides: {
          findOverrideForModel: () => ({
            samplingParams: { temperature: 0.7, mirostat: 1 },
          }),
          getCapabilities: vi
            .fn()
            .mockResolvedValue(["text"] as ("text" | "image")[]),
          getContextSize: vi.fn().mockResolvedValue(4096),
          getModelStatus: vi.fn().mockResolvedValue(Status.LOADED),
          getMaxTokens: vi.fn().mockReturnValue(4096),
        },
      });
      const model = new Model(
        {
          id: "test-model",
          aliases: ["test-alias"],
          tags: [],
          object: "model",
          owned_by: "test",
          created: Date.now(),
        },
        server,
      );
      const config = await model.toProviderConfig();
      expect(config.samplingParams).toEqual({ temperature: 0.7, mirostat: 1 });
    });

    it("should pass samplingParamsByThinkingLevel through to the provider config", async () => {
      const server = createMockServer({
        overrides: {
          findOverrideForModel: () => ({
            samplingParamsByThinkingLevel: {
              off: { temperature: 0.3 },
              high: { temperature: 0.7 },
            },
          }),
          getCapabilities: vi
            .fn()
            .mockResolvedValue(["text"] as ("text" | "image")[]),
          getContextSize: vi.fn().mockResolvedValue(4096),
          getModelStatus: vi.fn().mockResolvedValue(Status.LOADED),
          getMaxTokens: vi.fn().mockReturnValue(4096),
        },
      });
      const model = new Model(
        {
          id: "test-model",
          aliases: ["test-alias"],
          tags: [],
          object: "model",
          owned_by: "test",
          created: Date.now(),
        },
        server,
      );
      const config = await model.toProviderConfig();
      expect(config.samplingParamsByThinkingLevel).toEqual({
        off: { temperature: 0.3 },
        high: { temperature: 0.7 },
      });
    });

    it("should leave both undefined when no override is set", async () => {
      const server = createMockServer({
        overrides: {
          findOverrideForModel: () => undefined,
          getCapabilities: vi
            .fn()
            .mockResolvedValue(["text"] as ("text" | "image")[]),
          getContextSize: vi.fn().mockResolvedValue(4096),
          getModelStatus: vi.fn().mockResolvedValue(Status.LOADED),
          getMaxTokens: vi.fn().mockReturnValue(4096),
        },
      });
      const model = new Model(
        {
          id: "test-model",
          aliases: ["test-alias"],
          tags: [],
          object: "model",
          owned_by: "test",
          created: Date.now(),
        },
        server,
      );
      const config = await model.toProviderConfig();
      expect(config.samplingParams).toBeUndefined();
      expect(config.samplingParamsByThinkingLevel).toBeUndefined();
    });
  });

  describe("decision detection", () => {
    it("detects a decision-only model", () => {
      const model = createModel(decisionOnly);
      expect(model.isDecisionModel).toBe(true);
      expect(model.isDecisionOnly).toBe(true);
    });

    it("detects a model that can decide and generate text", () => {
      const model = createModel(decisionAndText);
      expect(model.isDecisionModel).toBe(true);
      expect(model.isDecisionOnly).toBe(false);
    });

    it("reports plain chat models as non-decision", () => {
      const model = createModel({
        architecture: {
          input_modalities: ["text"],
          output_modalities: ["text"],
        },
      });
      expect(model.isDecisionModel).toBe(false);
      expect(model.isDecisionOnly).toBe(false);
    });

    it("treats a missing architecture block as non-decision", () => {
      const model = createModel({ architecture: undefined });
      expect(model.isDecisionModel).toBe(false);
      expect(model.isDecisionOnly).toBe(false);
    });

    it("uses the outputModalities override when the server reports nothing", () => {
      const server = createMockServer({
        options: {
          overrides: {
            "test-model": { outputModalities: ["text", "decisions"] },
          },
        },
      });
      const model = new Model(
        {
          id: "test-model",
          aliases: ["test-alias"],
          tags: [],
          object: "model",
          owned_by: "test",
          created: Date.now(),
        },
        server,
      );
      expect(model.isDecisionModel).toBe(true);
      expect(model.isDecisionOnly).toBe(false);
    });

    it("outputModalities override fully replaces detection", () => {
      const server = createMockServer({
        options: {
          overrides: { "test-model": { outputModalities: ["text"] } },
        },
      });
      const model = new Model(
        {
          id: "test-model",
          aliases: ["test-alias"],
          tags: [],
          object: "model",
          owned_by: "test",
          created: Date.now(),
          ...decisionOnly,
        },
        server,
      );
      expect(model.isDecisionModel).toBe(false);
    });
  });

  describe("toClassifierConfig", () => {
    it("builds a typesafe-system-one config on the /v1 endpoint", async () => {
      const config = await createModel(decisionOnly).toClassifierConfig();
      expect(config).toMatchObject({
        type: "classifier",
        id: "test-model",
        name: "test-alias",
        api: "typesafe-system-one",
        baseUrl: "http://127.0.0.1:9931/v1",
        input: ["text"],
        contextWindow: 4096,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      });
      expect(config.compat).toBeUndefined();
    });

    it("adds the images compat for an image-capable decision model", async () => {
      const server = createMockServer({
        overrides: {
          findOverrideForModel: vi.fn(),
          getCapabilities: vi
            .fn()
            .mockResolvedValue(["text", "image"] as ("text" | "image")[]),
          getContextSize: vi.fn().mockResolvedValue(4096),
          getMaxTokens: vi.fn().mockReturnValue(4096),
        },
      });
      const model = new Model(
        {
          id: "test-model",
          tags: [],
          object: "model",
          owned_by: "test",
          created: Date.now(),
          ...decisionOnly,
        },
        server,
      );
      const config = await model.toClassifierConfig();
      expect(config.input).toEqual(["text", "image"]);
      expect(config.compat).toEqual({
        imageInput: "images",
        sendImageOptInHeader: false,
      });
    });

    it("applies a capabilities override, including the compat gate", async () => {
      const server = createMockServer({
        overrides: {
          findOverrideForModel: () => ({ capabilities: ["text"] }),
          getCapabilities: vi
            .fn()
            .mockResolvedValue(["text", "image"] as ("text" | "image")[]),
          getContextSize: vi.fn().mockResolvedValue(4096),
          getMaxTokens: vi.fn().mockReturnValue(4096),
        },
      });
      const model = new Model(
        {
          id: "test-model",
          tags: [],
          object: "model",
          owned_by: "test",
          created: Date.now(),
          ...decisionOnly,
        },
        server,
      );
      const config = await model.toClassifierConfig();
      expect(config.input).toEqual(["text"]);
      expect(config.compat).toBeUndefined();
    });

    it("applies a cost override over the zero defaults", async () => {
      const server = createMockServer({
        overrides: {
          findOverrideForModel: () => ({
            cost: { input: 0.5 },
          }),
          getCapabilities: vi
            .fn()
            .mockResolvedValue(["text"] as ("text" | "image")[]),
          getContextSize: vi.fn().mockResolvedValue(4096),
          getMaxTokens: vi.fn().mockReturnValue(4096),
        },
      });
      const model = new Model(
        {
          id: "test-model",
          tags: [],
          object: "model",
          owned_by: "test",
          created: Date.now(),
          ...decisionOnly,
        },
        server,
      );
      const config = await model.toClassifierConfig();
      expect(config.cost).toEqual({
        input: 0.5,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
      });
    });
  });
});
