import { THINKING_LEVELS } from "../constants";
import { RequestPolicy } from "../api/client";
import { Mode } from "../enums/mode";
import { Status } from "../enums/status";
import { RunningEndpoint } from "../interfaces/endpoints/running";
import { Model } from "../models/model";
import { Probe } from "./probe";
import { Server } from "./server";

/**
 * Server subclass for llama-swap (cloud model proxy).
 *
 * Resolves status, capabilities, and context size from the `/v1/models`
 * endpoint, and uses llama-swap's own `/upstream/{id}` and
 * `/api/models/unload/{id}` endpoints for load/unload.
 */
export class LlamaSwapServer extends Server {
  override mode: Mode = Mode.LLAMASWAP;

  /**
   * Resolves status from `/v1/models` status field.
   * Peer models are UNMANAGED since llama-swap
   * does not manage their lifecycle.
   *
   * @param modelId — The model ID.
   * @returns The resolved status.
   */
  override async getModelStatus(modelId: string): Promise<Status> {
    if (await this.isPeerModel(modelId)) return Status.UNMANAGED;

    // /v1/models reports any starting process as "loaded", so consult
    // /running first to distinguish loading from fully loaded.
    try {
      const { running } = await this.apiClient.get<RunningEndpoint>("/running");
      const entry = running?.find((r) => r.model === modelId);
      if (entry) {
        if (entry.state === "starting") return Status.LOADING;
        if (entry.state === "ready") return Status.LOADED;
        if (entry.state === "stopping") return Status.UNLOADED;
      }
    } catch {
      // Fall through to /v1/models status.
    }

    try {
      const { data } = await this.fetchModels();
      const model = data?.find((m) => m.id === modelId);
      return model?.status?.value === "loaded"
        ? Status.LOADED
        : Status.UNLOADED;
    } catch {
      return Status.UNLOADED;
    }
  }

  /**
   * Resolves capabilities from `/v1/models` architecture input_modalities.
   *
   * @param modelId — The model ID.
   * @returns The resolved capabilities.
   */
  override async getCapabilities(
    modelId: string,
  ): Promise<("text" | "image")[]> {
    const overridden = this.findOverrideForModel(modelId)?.capabilities;
    if (overridden) return overridden;

    // Guarded like getContextSize: a resolver must never reject.
    try {
      const { data } = await this.fetchModels();
      const model = data.find((m) => m.id === modelId);
      const inputModalities = model?.architecture?.input_modalities ?? [];

      return inputModalities.includes("image") ? ["text", "image"] : ["text"];
    } catch {
      return ["text"];
    }
  }

  /**
   * Resolves context size from `/v1/models` meta n_ctx.
   *
   * @param modelId — The model ID.
   * @returns The resolved context size.
   */
  override async getContextSize(modelId: string): Promise<number> {
    const overridden = this.findOverrideForModel(modelId)?.contextSize;
    if (overridden && overridden > 0) return overridden;

    // A resolver must never reject — degrade to the fallback context size.
    try {
      const { data } = await this.fetchModels();
      const model = data.find((m) => m.id === modelId);

      return model?.meta?.n_ctx ?? (await this.fallbackCtx());
    } catch {
      return this.fallbackCtx();
    }
  }

  /**
   * Loads a model via llama-swap's upstream endpoint, then polls
   * until loaded or timeout. The upstream call blocks until llama-swap
   * finishes loading the model, so it is bounded by `pollingTimeout` —
   * otherwise `pollModelStatus` would only start after the load was
   * already over and its timeout would never fire.
   * Peer models are not managed by llama-swap so the call is skipped.
   *
   * @param modelId — The model ID to load.
   * @throws When the load times out or the upstream request fails.
   */
  override async loadModel(modelId: string): Promise<void> {
    if (await this.isPeerModel(modelId)) return;

    const timeout = await this.resolver.resolvePollingTimeout();
    try {
      await this.apiClient.get<void>(
        `/upstream/${modelId}`,
        timeout,
        RequestPolicy.Raw,
      );
    } catch (err) {
      if (Probe.isTimeout(err)) {
        throw this.timeoutError("loading", timeout, modelId);
      }
      throw new Error(`Model loading failed: ${modelId}`);
    }
    await this.pollModelStatus(modelId, Status.LOADED);
  }

  /**
   * Unloads a model via llama-swap's API, then polls until unloaded.
   * Peer models are not managed by llama-swap so the call is skipped.
   *
   * @param modelId — The model ID to unload.
   */
  override async unloadModel(modelId: string): Promise<void> {
    if (await this.isPeerModel(modelId)) return;

    await this.apiClient.post<void>(
      `/api/models/unload/${modelId}`,
      undefined,
      undefined,
      RequestPolicy.Raw,
    );
    await this.pollModelStatus(modelId, Status.UNLOADED);
  }

  /**
   * Checks whether a model is a peer (remote, not managed by llama-swap).
   *
   * @param modelId — The model ID.
   * @returns True if the model is a peer.
   */
  private async isPeerModel(modelId: string): Promise<boolean> {
    try {
      const { data } = await this.fetchModels();
      const model = data?.find((m) => m.id === modelId);
      return model?.meta?.llamaswap?.type === "peer";
    } catch {
      return false;
    }
  }

  /**
   * Resolves thinking levels from /v1/models meta.llamaswap metadata
   * (declared per-model in llama-swap's config.yaml). Reading the listing
   * never triggers model loads — unlike /props, which is why llama-swap
   * resolves levels from config instead of chat_template_caps. Models on
   * older llama-swap versions simply omit the field and fall back to the
   * default map.
   *
   * @param modelId — The model ID.
   * @returns The thinking level map, as supported by the model.
   */
  override async getThinkingLevelMap(
    modelId: string,
  ): Promise<Record<string, string | null>> {
    try {
      const { data } = await this.fetchModels();
      const model = data?.find((m) => m.id === modelId);
      const levels = model?.meta?.llamaswap?.reasoning_effort_levels;

      if (Array.isArray(levels) && levels.length > 0) {
        return Object.fromEntries(
          THINKING_LEVELS.map((l) => [l, levels.includes(l) ? l : null]),
        );
      }
    } catch {
      // Fall through to the default map.
    }

    return this.defaultThinkingLevelMap();
  }

  /**
   * Resolves whether a model reasons: the override when present, else
   * llama-swap's `supports_reasoning` metadata, defaulting to true.
   *
   * @param modelId — The model ID.
   * @returns True if the model reasons.
   */
  override isReasoning(modelId: string): boolean {
    const overridden = this.findOverrideForModel(modelId)?.reasoning;
    if (overridden !== undefined) return overridden;

    const model = this.models.find((m) => m.id === modelId);
    return model?.data.meta?.llamaswap?.supports_reasoning ?? true;
  }

  /**
   * Resolves the display name for llama-swap models — the override when
   * present, else nested llamaswap aliases, standard aliases, model ID.
   *
   * @param model — The model instance.
   * @returns The model display name.
   */
  override getModelName(model: Model): string {
    return (
      this.findOverrideForModel(model.id)?.name ??
      model.data.meta?.llamaswap?.aliases?.[0] ??
      model.data.aliases?.[0] ??
      model.id
    );
  }
}
