import { Mode } from "../enums/mode";
import { LlamaCppServer } from "./llamaCppServer";

/**
 * Server subclass for standard llama.cpp servers (single-model mode).
 *
 * Detects capabilities from `/props` with a fallback to `/v1/models`,
 * resolves context size from `/v1/models` meta, and uses the standard
 * `/props` endpoint for status. Unloading is not supported (no-op).
 */
export class SingleServer extends LlamaCppServer {
  override mode: Mode = Mode.SINGLE;

  /**
   * Unloading is a no-op: the single model is loaded by the server process
   * itself at startup, so `/models/unload` does not exist here (it's a
   * router-only lifecycle endpoint) and the model cannot be released without
   * stopping the server. Trying anyway would POST an unknown route and then
   * poll until `pollingTimeout` before failing, which `/models unload`
   * discards silently.
   */
  override async unloadModel(_modelId: string): Promise<void> {}

  /**
   * Resolves context size from `/v1/models` meta n_ctx.
   *
   * @param modelId — The model ID.
   * @returns The resolved context size.
   */
  override async getContextSize(modelId: string): Promise<number> {
    const overridden = this.findOverrideForModel(modelId)?.contextSize;
    if (overridden && overridden > 0) return overridden;

    try {
      const { data } = await this.fetchModels();
      return (
        data.find((m) => m.id === modelId)?.meta?.n_ctx ??
        (await this.fallbackCtx())
      );
    } catch {
      return this.fallbackCtx();
    }
  }
}
