import { FALLBACK_CTX } from "../constants";
import { Mode } from "../enums/mode";
import { LlamaCppServer } from "./llamaCppServer";

/**
 * Server subclass for legacy llama.cpp servers (e.g. `ik_llama.cpp`).
 *
 * Resolves context size from `/props` (n_ctx) and `/v1/models`
 * (max_model_len), falling back to the legacy single-server path
 * for capabilities. Unloading is not supported (no-op).
 */
export class LegacyServer extends LlamaCppServer {
  override mode: Mode = Mode.LEGACY;

  /**
   * Unloading is a no-op: the model is loaded by the server process itself at
   * startup, so a legacy server has no unload lifecycle to speak of (the
   * router-only `/models/unload` route is not implemented). Trying anyway
   * would POST an unknown route and then poll until `pollingTimeout` before
   * failing, which `/models unload` discards silently.
   */
  override async unloadModel(_modelId: string): Promise<void> {}

  /**
   * Resolves capabilities using `/props` with a legacy fallback to
   * `/v1/models` capabilities array.
   *
   * @param modelId — The model ID.
   * @returns The resolved capabilities.
   */
  override async getCapabilities(
    modelId: string,
  ): Promise<("text" | "image")[]> {
    const overridden = this.findOverrideForModel(modelId)?.capabilities;
    if (overridden) return overridden;

    // The fallback fetch is guarded too: a resolver must never reject.
    try {
      const { modalities } = await this.fetchModelProps(modelId);

      return modalities.vision ? ["text", "image"] : ["text"];
    } catch {
      try {
        const { models } = await this.fetchModels();
        if (!models || models.length === 0) return ["text"];
        const [{ capabilities }] = models;
        const hasImage = capabilities.includes("multimodal");

        return hasImage ? ["text", "image"] : ["text"];
      } catch {
        return ["text"];
      }
    }
  }

  /**
   * Resolves context size from `/props` (n_ctx) or `/v1/models`
   * (max_model_len), preferring max_model_len when non-zero.
   *
   * @param modelId — The model ID.
   * @returns The resolved context size.
   */
  override async getContextSize(modelId: string): Promise<number> {
    const overridden = this.findOverrideForModel(modelId)?.contextSize;
    if (overridden && overridden > 0) return overridden;

    try {
      const props = await this.fetchModelProps(modelId);
      const { data } = await this.fetchModels();
      if (data.length === 0) return FALLBACK_CTX;
      const { n_ctx } = props as unknown as { n_ctx: number };
      const [{ max_model_len }] = data as unknown as {
        max_model_len: number;
      }[];
      const contextSize = max_model_len === 0 ? n_ctx : max_model_len;

      return contextSize ?? FALLBACK_CTX;
    } catch {
      return FALLBACK_CTX;
    }
  }
}
