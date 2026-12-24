import {
  clampThinkingLevel,
  type Api,
  type Model as PiModel,
  type ModelCost,
  type ModelThinkingLevel,
} from "@earendil-works/pi-ai";
import type { ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import { Status } from "../enums/status";
import { DataProperty } from "../interfaces/endpoints/models";
import type { ModelOverride } from "../interfaces/settings";
import type { Server } from "../servers/server";

/** Pi's chat model config, isolated from its public provider union. */
type ChatModelConfig = Exclude<
  ProviderModelConfig,
  { type: "image" | "classifier" }
>;

/** Pi's classifier model config, isolated from its public provider union. */
type ClassifierModelConfig = Extract<
  ProviderModelConfig,
  { type: "classifier" }
>;

/**
 * Lightweight data carrier for a llama-server model.
 *
 * All HTTP, status, and configuration logic is delegated to its
 * {@link Server} — this class is mode-agnostic and identical across
 * all server types.
 */
export class Model {
  constructor(
    public readonly data: DataProperty,
    public readonly server: Server,
  ) {}

  private readonly labelIcons: Record<Status, string> = {
    [Status.LOADED]: "🟢",
    [Status.LOADING]: "🟡",
    [Status.FAILED]: "🔴",
    [Status.SLEEPING]: "🔵",
    [Status.UNLOADED]: "⚪",
    [Status.UNMANAGED]: "🟣",
  };

  /** Unique identifier of the model. */
  get id(): string {
    return this.data.id;
  }

  /** Display name (resolved by the server). */
  get name(): string {
    return this.server.getModelName(this);
  }

  /** Server URL this model belongs to. */
  get serverUrl(): string {
    return this.server.baseUrl;
  }

  /** Server provider ID. */
  get serverId(): string {
    return this.server.providerId;
  }

  /** Whether the model is a reasoning model (resolved by the server). */
  get reasoning(): boolean {
    return this.server.isReasoning(this.id);
  }

  /** Whether the model can serve decision (classifier) requests. */
  get isDecisionModel(): boolean {
    return this.server.getOutputModalities(this).includes("decisions");
  }

  /** Whether the model is decision-only and cannot generate text. */
  get isDecisionOnly(): boolean {
    const outputs = this.server.getOutputModalities(this);
    return this.isDecisionModel && !outputs.includes("text");
  }

  /** Current load status of the model. */
  async getStatus(): Promise<Status> {
    return this.server.getModelStatus(this.id);
  }

  /**
   * Returns a label for the model selection screen.
   * @returns A label structured as "<icon> <name>"
   */
  async getLabel(): Promise<string> {
    const status = await this.getStatus();
    return `${this.labelIcons[status]} ${this.name}`;
  }

  /**
   * Returns human-readable information about the model.
   * @returns A string with the model information
   */
  async getInfo(): Promise<string> {
    const messages = [
      `Server       : ${this.serverUrl}`,
      `Mode         : ${this.server.mode}`,
      `ID           : ${this.id}`,
      `Model        : ${this.name}`,
      `Reasoning    : ${this.reasoning}`,
      `Capabilities : ${(await this.getCapabilities()).join(", ")}`,
      `Context size : ${await this.getContextSize()}`,
      `Status       : ${await this.getStatus()}`,
    ];

    return `${messages.join("\n")}\n`;
  }

  /** Capabilities of the model (text, image, or both). */
  async getCapabilities(): Promise<("text" | "image")[]> {
    return this.server.getCapabilities(this.id);
  }

  /** Context size in tokens. */
  async getContextSize(): Promise<number> {
    return this.server.getContextSize(this.id);
  }

  /**
   * Converts the model into a configuration object used by Pi.
   * @returns A Pi configuration object
   */
  async toProviderConfig(): Promise<ChatModelConfig> {
    const override = this.server.findOverrideForModel(this.id) ?? {};

    const [input, cost, contextWindow] = await Promise.all([
      this.resolveInput(override),
      this.resolveCost(override),
      this.resolveContextWindow(override),
    ]);
    const maxTokens = this.getMaxTokens(contextWindow);
    const thinkingLevelMap = await this.getThinkingLevelMap();

    const response: ChatModelConfig = {
      id: this.id,
      name: this.name,
      reasoning: this.reasoning,
      thinkingLevelMap,
      input,
      contextWindow,
      cost,
      maxTokens,
    };

    if (override.compat) {
      response.compat = override.compat;
    }
    if (override.samplingParams) {
      response.samplingParams = override.samplingParams;
    }
    if (override.samplingParamsByThinkingLevel) {
      response.samplingParamsByThinkingLevel =
        override.samplingParamsByThinkingLevel;
    }

    return response;
  }

  /**
   * Converts the model into a classifier configuration object used by Pi.
   * Only meaningful for decision models (`isDecisionModel`) — llama.cpp
   * serves their decisions natively via `/v1/systemone`.
   * @returns A Pi classifier configuration object
   */
  async toClassifierConfig(): Promise<ClassifierModelConfig> {
    const override = this.server.findOverrideForModel(this.id) ?? {};

    const [input, cost, contextWindow] = await Promise.all([
      this.resolveInput(override),
      this.resolveCost(override),
      this.resolveContextWindow(override),
    ]);

    const response: ClassifierModelConfig = {
      type: "classifier",
      id: this.id,
      name: this.name,
      api: "typesafe-system-one",
      // Must end with /v1: pi-ai resolves the request as
      // `new URL("systemone", baseUrl + "/")`.
      baseUrl: this.server.apiBaseUrl,
      input,
      cost,
      contextWindow,
    };

    // llama.cpp reads System One images from a data-URL `images` list,
    // not TypeSafe's `assets`, and needs no opt-in header.
    if (input.includes("image")) {
      response.compat = { imageInput: "images", sendImageOptInHeader: false };
    }

    return response;
  }

  /**
   * Resolves the input modalities: the override fully replaces detection
   * when present (it may strip or add image support).
   */
  private async resolveInput(
    override: ModelOverride,
  ): Promise<("text" | "image")[]> {
    return override.capabilities ?? (await this.getCapabilities());
  }

  /** Resolves the cost: override fields fill in over zero defaults. */
  private resolveCost(override: ModelOverride): ModelCost {
    const userCost = override.cost ?? {};
    return {
      input: userCost.input ?? 0,
      output: userCost.output ?? 0,
      cacheRead: userCost.cacheRead ?? 0,
      cacheWrite: userCost.cacheWrite ?? 0,
    };
  }

  /** Resolves the context window: a positive override wins over detection. */
  private async resolveContextWindow(override: ModelOverride): Promise<number> {
    return override.contextSize && override.contextSize > 0
      ? override.contextSize
      : this.getContextSize();
  }

  /** Thinking level map for the model */
  private async getThinkingLevelMap(): Promise<Record<string, string | null>> {
    return this.server.getThinkingLevelMap(this.id);
  }

  /**
   * Clamps a thinking level to the levels the model's chat template supports.
   * llama-server answers unsupported efforts with a 400 (e.g. "medium" on
   * Qwen4), so the raw level must never reach the payload.
   *
   * @param level — the requested thinking level.
   * @returns the closest level supported by the model (Pi's clamping policy).
   */
  async clampThinkingLevel(
    level: ModelThinkingLevel,
  ): Promise<ModelThinkingLevel> {
    const thinkingLevelMap = await this.getThinkingLevelMap();
    // Pi's clamp only reads `reasoning` and `thinkingLevelMap`.
    return clampThinkingLevel(
      { reasoning: true, thinkingLevelMap } as unknown as PiModel<Api>,
      level,
    );
  }

  /** Maximum number of tokens the model can generate. */
  private getMaxTokens(contextSize: number): number {
    return this.server.getMaxTokens(this.id, contextSize);
  }

  /** Load the model in llama-server. */
  async load(): Promise<void> {
    await this.server.loadModel(this.id);
  }

  /** Unload the model from llama-server. */
  async unload(): Promise<void> {
    await this.server.unloadModel(this.id);
  }
}
