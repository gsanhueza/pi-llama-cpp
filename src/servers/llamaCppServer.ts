import { THINKING_LEVELS } from "../constants";
import { Status } from "../enums/status";
import { PropsModelEndpoint } from "../interfaces/endpoints/props";
import { Probe } from "./probe";
import { Server } from "./server";

/**
 * Intermediate base for the llama.cpp server family (Single, Router,
 * Legacy) — the modes that expose llama.cpp's `/props` endpoints.
 *
 * Owns the `/props`-dependent behaviors moved out of {@link Server} so the
 * base class assumes nothing llama.cpp-specific. `LlamaSwapServer` and
 * `GenericServer` extend `Server` directly and never touch `/props`.
 */
export abstract class LlamaCppServer extends Server {
  /**
   * Fetches properties of a specific model from the server
   *
   * @param modelId The ID of the specified model
   * @return The properties of the specified model
   */
  async fetchModelProps(modelId: string): Promise<PropsModelEndpoint> {
    return await this.apiClient.get<PropsModelEndpoint>(
      `/props?model=${modelId}&autoload=false`,
    );
  }

  /**
   * Resolves the status of a model by querying `/props?model=<id>`.
   *
   * @param modelId — The model ID to check.
   * @returns The resolved status.
   */
  override async getModelStatus(modelId: string): Promise<Status> {
    try {
      const { is_sleeping, error } = await this.fetchModelProps(modelId);
      if (is_sleeping) return Status.SLEEPING;
      if (!error) return Status.LOADED;
      if (error.code === 503) return Status.LOADING;
      if (error.code === 400 && error.message === "model is not loaded")
        return Status.UNLOADED;
      return Status.FAILED;
    } catch {
      return Status.FAILED;
    }
  }

  /**
   * Resolves the capabilities of a model by querying `/props?model=<id>`,
   * falling back to `/v1/models` if props is unavailable.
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
      const { modalities } = await this.fetchModelProps(modelId);
      return modalities.vision ? ["text", "image"] : ["text"];
    } catch {
      // The fallback fetch is guarded too: a resolver must never reject.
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
  }

  /**
   * Thinking level map, as reported by llama.cpp's server
   *
   * @param modelId — The model ID to check.
   * @returns The thinking level map, as supported by the model (falls back to all options)
   */
  override async getThinkingLevelMap(
    modelId: string,
  ): Promise<Record<string, string | null>> {
    let supported: string[] = [...THINKING_LEVELS];

    try {
      // Check if the model supports specific efforts
      const { chat_template_caps } = await this.fetchModelProps(modelId);

      // Only narrow to reported levels when the array has values; empty or absent
      // means the template supports reasoning effort but can't distinguish levels.
      const { supports_reasoning_effort, reasoning_effort_levels } =
        chat_template_caps;
      if (supports_reasoning_effort && reasoning_effort_levels?.length) {
        supported = reasoning_effort_levels;
      }
    } catch {
      // Fallback to every level
    }

    const mapBuilder = (acc: Record<string, string | null>, curr: string) => {
      acc[curr] = supported.includes(curr) ? curr : null;
      return acc;
    };

    return THINKING_LEVELS.reduce(mapBuilder, {});
  }
}
