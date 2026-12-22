import { Mode } from "../enums/mode";
import { Status } from "../enums/status";
import { LlamaCppServer } from "./llamaCppServer";

/**
 * Server subclass for llama.cpp routers (multi-model mode).
 *
 * Uses the same status resolution as `SingleServer` but extracts
 * context size from the model's CLI args when unloaded.
 */
export class RouterServer extends LlamaCppServer {
  override mode: Mode = Mode.ROUTER;

  /**
   * Orchestrate model loading (HTTP call + SSE or polling wait).
   *
   * @param modelId — The model ID to load.
   * @throws When the model fails to load.
   */
  override async loadModel(modelId: string): Promise<void> {
    const status = await this.getModelStatus(modelId);
    if (status === Status.LOADED || status === Status.SLEEPING) return;

    await this.postRequest("load", modelId);

    // SSE or polling fallback
    if (this.sse && (await this.sse.probeSSE())) {
      try {
        const { status: sseStatus, exit_code } =
          await this.sse.subscribeToStatus(modelId);
        if (
          sseStatus === "failed" ||
          (sseStatus === "unloaded" && exit_code !== 0)
        ) {
          throw new Error(`Model loading failed: ${modelId}`);
        }
      } catch (err) {
        if (
          err instanceof Error &&
          err.message.startsWith("Model loading failed")
        ) {
          throw err;
        }
        await this.pollModelStatus(modelId, Status.LOADED);
        const finalStatus = await this.getModelStatus(modelId);
        if (finalStatus !== Status.LOADED && finalStatus !== Status.SLEEPING) {
          throw new Error(`Model loading failed: ${modelId}`);
        }
      }
    } else {
      await this.pollModelStatus(modelId, Status.LOADED);
    }
  }

  /**
   * Orchestrate model unloading (status pre-check + SSE pre-subscription +
   * HTTP call + SSE or polling wait).
   *
   * Short-circuits models that are not LOADED or SLEEPING (mirror of
   * `loadModel`'s early check): models in any other state emit no
   * "unloaded" transition, so waiting for an SSE "unloaded" event would
   * stall until the polling timeout (this is what froze `/models unload`),
   * and unloading them may be rejected by the server outright.
   *
   * Subscribes to SSE *before* issuing the unload POST: llama-server
   * emits the terminal "unloaded" status change as soon as the unload
   * runs, so subscribing afterwards can miss the event entirely.
   *
   * @param modelId — The model ID to unload.
   * @throws When the model fails to unload.
   */
  override async unloadModel(modelId: string): Promise<void> {
    const status = await this.getModelStatus(modelId);
    if (status !== Status.LOADED && status !== Status.SLEEPING) return;

    // Pre-subscribe before the POST so the terminal event can't be missed.
    let sseWait: Promise<{ status: string; exit_code?: number }> | null = null;
    if (this.sse && (await this.sse.probeSSE())) {
      sseWait = this.sse.subscribeToStatus(modelId);
      // If the subscription is abandoned (e.g. the POST fails), swallow its
      // eventual rejection so it can't surface as unhandled.
      sseWait.catch(() => {});
    }

    try {
      await this.postRequest("unload", modelId);
    } catch {
      throw new Error(`Model unload failed: ${modelId}`);
    }

    if (sseWait) {
      try {
        const { status: sseStatus } = await sseWait;
        if (sseStatus !== Status.UNLOADED) {
          throw new Error(`Model unload failed: ${modelId}`);
        }
        return;
      } catch (err) {
        if (
          err instanceof Error &&
          err.message.startsWith("Model unload failed")
        ) {
          throw err;
        }
        // SSE timed out or the connection failed — fall back to polling.
      }
    }

    // Let pollModelStatus's specific timeoutError propagate — the generic
    // replacement here would discard "timed out after X ms".
    await this.pollModelStatus(modelId, Status.UNLOADED);
    const finalStatus = await this.getModelStatus(modelId);
    if (finalStatus !== Status.UNLOADED) {
      throw new Error(`Model unload failed: ${modelId}`);
    }
  }

  /**
   * Resolves context size from meta when loaded, or from CLI args
   * (--ctx-size, --fit-ctx) when unloaded. Zero or unparsable values
   * fall through to the model's advertised context_length, then the
   * fallback context size.
   *
   * @param modelId — The model ID.
   * @returns The resolved context size.
   */
  override async getContextSize(modelId: string): Promise<number> {
    const overridden = this.findOverrideForModel(modelId)?.contextSize;
    if (overridden && overridden > 0) return overridden;

    if ((await this.getModelStatus(modelId)) === Status.LOADED) {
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

    try {
      const { data } = await this.fetchModels();
      const model = data.find((m) => m.id === modelId);
      const args = model?.status?.args;

      if (args) {
        const ctxIdx = args.indexOf("--ctx-size");
        if (ctxIdx !== -1 && args.length > ctxIdx + 1) {
          const parsed = parseInt(args[ctxIdx + 1], 10);
          // 0 means "use the model's context size" to llama.cpp, not zero
          if (!isNaN(parsed) && parsed > 0) return parsed;
        }

        const fitIdx = args.indexOf("--fit-ctx");
        if (fitIdx !== -1 && args.length > fitIdx + 1) {
          const parsed = parseInt(args[fitIdx + 1], 10);
          if (!isNaN(parsed) && parsed > 0) return parsed;
        }
      }

      // no usable CLI value (absent, NaN, or 0): use the model's
      // advertised trained context before degrading to the fallback
      if (model?.context_length) return model.context_length;

      return this.fallbackCtx();
    } catch {
      return this.fallbackCtx();
    }
  }
}
