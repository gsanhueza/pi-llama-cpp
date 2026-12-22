import { Mode } from "../enums/mode";
import { Status } from "../enums/status";
import { Probe } from "./probe";
import { Server } from "./server";

/**
 * Fallback server for unrecognized endpoints (foreign OpenAI-compatible
 * servers, proxies — anything that answers `/v1/models` but has no
 * llama.cpp `/props` family).
 *
 * The server's model lifecycle is unknown, so every model is reported as
 * {@link Status.UNMANAGED} (switch-only in the UI) and load/unload are
 * no-ops. Capabilities, context size, and thinking levels degrade to
 * `/v1/models` data or static defaults — never `/props`.
 */
export class GenericServer extends Server {
  override mode: Mode = Mode.GENERIC;

  /**
   * The model lifecycle is unknown on generic servers.
   *
   * @param _modelId — The model ID (ignored).
   * @returns Always {@link Status.UNMANAGED}.
   */
  override async getModelStatus(_modelId: string): Promise<Status> {
    return Status.UNMANAGED;
  }

  /**
   * Loading is a no-op: generic servers offer no known lifecycle endpoint.
   *
   * @param _modelId — The model ID (ignored).
   */
  override async loadModel(_modelId: string): Promise<void> {}

  /**
   * Unloading is a no-op: generic servers offer no known lifecycle endpoint.
   *
   * @param _modelId — The model ID (ignored).
   */
  override async unloadModel(_modelId: string): Promise<void> {}

  /**
   * Resolves capabilities from `/v1/models` architecture input_modalities.
   *
   * @param modelId — The model ID to check.
   * @returns The resolved capabilities.
   */
  override async getCapabilities(
    modelId: string,
  ): Promise<("text" | "image")[]> {
    const overridden = this.findOverrideForModel(modelId)?.capabilities;
    if (overridden) return overridden;

    try {
      const { data } = await this.fetchModels();
      const model = data.find((d) => d.id === modelId);
      return Probe.resolveInputModalities(
        model?.architecture?.input_modalities,
      );
    } catch {
      return ["text"];
    }
  }

  /**
   * Returns every thinking level: generic servers report no
   * chat_template_caps to narrow against.
   *
   * @param _modelId — The model ID (ignored).
   * @returns A map with every level supported.
   */
  override getThinkingLevelMap(
    _modelId: string,
  ): Promise<Record<string, string | null>> {
    return Promise.resolve(this.defaultThinkingLevelMap());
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
