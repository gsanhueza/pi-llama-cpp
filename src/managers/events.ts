import {
  type BeforeProviderRequestEvent,
  type ExtensionAPI,
  type ExtensionContext,
  type ProviderStreamEvent,
} from "@earendil-works/pi-coding-agent";
import type { CompletionTracker } from "./completionTracker";
import { PROVIDER_NAME } from "../constants";
import {
  sessionSwitchWarning,
  sessionSwitchCancelledNotice,
  errorMessage,
  unloadingModel,
  unloadedModel,
  loadingModelPolling,
  loadingModelProgress,
  modelReady,
  clampedThinkingLevel,
} from "../ui/notifyMessages";

import { Status } from "../enums/status";
import { ModelSelectEvent } from "../interfaces/events";
import type { SettingsService } from "../settings/settings";
import { Model } from "../models/model";
import { ServerManager } from "./server";
import { InflightTracker } from "./inflightTracker";

export class EventManager {
  /** Per-load stop fns; invoked when a session switch will proceed. */
  private readonly loadCleanups = new Set<() => void>();

  /** Dedupe keys for clamp notices — one per model + level pair. */
  private readonly clampNotices = new Set<string>();

  constructor(
    private readonly serverManager: ServerManager,
    private readonly settings: SettingsService,
    public readonly inflightTracker: InflightTracker,
    private readonly completionTracker: CompletionTracker,
  ) {}

  /**
   * Reacts to a new model event triggered by Pi
   *
   * @param event Model selection event
   * @param ctx Pi context
   * @param pi Pi extension API
   */
  async onModelSelect(
    event: ModelSelectEvent,
    ctx: ExtensionContext,
    pi: ExtensionAPI,
  ) {
    // Check if the model_select event should be used
    if (!(await this.settings.resolveReactToModelSelect())) return;

    for (const { providerId, models } of this.serverManager.servers) {
      if (event.model.provider !== providerId) continue;

      const model = models.find((m) => m.id === event.model.id);
      if (!model) continue;

      // Fire-and-forget: Pi awaits model_select handlers
      void this.loadWithFeedback(model, ctx, pi);
      return;
    }
  }

  /**
   * Loads the model if auto-loading is enabled and the model is unloaded,
   * or waits for an in-flight load if the model is already loading.
   *
   * @param model The model to potentially auto-load
   * @param ctx Pi context
   * @param pi Pi extension API
   */
  private async autoLoadIfNeeded(
    model: Model,
    ctx: ExtensionContext,
    pi: ExtensionAPI,
  ): Promise<void> {
    if (!(await this.settings.resolveAutoloadOnMessage())) return;

    const status = await model.getStatus();

    // UNLOADED: need to load it.
    // LOADING: wait for an external load (our own load() is idempotent).
    if (status === Status.UNLOADED || status === Status.LOADING) {
      return await this.loadWithFeedback(model, ctx, pi);
    }
  }

  /**
   * Unloads a model: shows status notifications and re-scans providers.
   *
   * Fire-and-forget — the caller does not need to await this method.
   *
   * @param model The model to unload
   * @param ctx Pi context
   * @param pi Pi extension API (for provider re-scan)
   */
  async unloadModel(
    model: Model,
    ctx: ExtensionContext,
    pi: ExtensionAPI,
  ): Promise<void> {
    ctx.ui.notify(unloadingModel(model.name), "info");

    try {
      await model.unload();
      try {
        // Post-await notifies can land after a session switch made ctx
        // stale; a stale-ctx touch crashes the process, so swallow it.
        ctx.ui.notify(unloadedModel(model.name), "info");
      } catch {
        /* stale ctx */
      }
    } catch (err) {
      try {
        ctx.ui.notify(errorMessage(err), "error");
      } catch {
        /* stale ctx */
      }
    } finally {
      // Re-scan providers so the model registry reflects the new state.
      // registerProvider throws on the stale runner too.
      try {
        await this.serverManager.update(pi);
      } catch {
        /* stale ctx */
      }
    }
  }

  /**
   * Stops all in-flight loads' session-scoped feedback: heartbeats, SSE
   * progress callbacks, and their post-load continuations. Must be called
   * before a session switch proceeds — Pi marks the old ctx stale on
   * replacement, and any later `ctx.ui.*` call from this instance would
   * crash the process. Idempotent; also run from `onSessionShutdown` as a
   * backstop for paths that bypass the switch dialog (quit, /reload).
   */
  stopInflightLoads(): void {
    for (const stop of this.loadCleanups) stop();
    this.loadCleanups.clear();
  }

  /**
   * Session-shutdown handler. Backstop for load feedback that the switch
   * dialog didn't stop, plus SSE teardown.
   */
  onSessionShutdown(): void {
    this.stopInflightLoads();

    for (const server of this.serverManager.servers) {
      server.sse?.disconnect();
    }
  }

  /**
   * Session-switch handler. Registered once at extension init.
   * Only prompts if a model load is actually in-flight; the dialog blocks
   * the switch until the user decides (there is deliberately no timeout:
   * the user decides, knowing the load keeps running in the background).
   *
   * Switching mid-load is risky, so it requires explicit consent: only
   * "yes" proceeds; "no" and Esc keep the session. Headless runs have no
   * one to answer, so they never block.
   *
   * @param ctx Pi context
   * @returns `{ cancel: true }` when the user declines, else `undefined`
   */
  async onSessionBeforeSwitch(
    ctx: ExtensionContext,
  ): Promise<{ cancel: boolean } | undefined> {
    if (this.inflightTracker.inflightModels.size === 0) return;

    // Headless runs (no UI attached): nobody can answer the prompt, so
    // never block the switch.
    if (!ctx.hasUI) return;

    const name =
      this.inflightTracker.inflightModels.size === 1
        ? this.inflightTracker.inflightModels.values().next().value!.name
        : "<batch reload>";
    const proceed = await ctx.ui.confirm(
      sessionSwitchWarning(name),
      "Switch anyway?",
    );

    if (!proceed) {
      ctx.ui.notify(sessionSwitchCancelledNotice(name), "warning");
      return { cancel: true };
    }
    // Explicit consent: stop all load feedback now — after the switch
    // this instance's ctx is stale.
    this.stopInflightLoads();
  }

  /**
   * Intercepts the request to add extra information, useful to llama.cpp.
   * Adds a custom thinking budget to the request payload.
   *
   * @param event Request event
   * @param ctx Pi context
   * @param pi Pi extension API
   * @returns Updated payload
   */
  async onBeforeProviderRequest(
    event: BeforeProviderRequestEvent,
    ctx: ExtensionContext,
    pi: ExtensionAPI,
  ) {
    const payload = event.payload as { model?: string };
    const { model } = payload;
    if (!model) return payload;

    // Check if this model belongs to one of our servers. Match the
    // provider first — the same model ID can exist on two servers, and
    // the request is being made through one specific provider.
    const allModels = this.serverManager.servers.flatMap((s) => s.models);
    const providerId = ctx.model?.provider;
    const serverModel =
      allModels.find((m) => m.id === model && m.serverId === providerId) ??
      allModels.find((m) => m.id === model);

    if (!serverModel) return payload;

    // Auto-load if enabled and model is unloaded
    await this.autoLoadIfNeeded(serverModel, ctx, pi);

    // Retrieve pi's current thinking level, so we can setup a budget
    const requestedLevel =
      ctx.thinkingLevel ?? this.settings.resolveThinkingLevel() ?? "medium";

    // Non-reasoning model — no reasoning at all.
    if (requestedLevel === "off" || !serverModel.reasoning)
      return { ...payload, chat_template_kwargs: { enable_thinking: false } };

    // Clamp to the levels the model's chat template supports — llama-server
    // rejects unsupported efforts with a 400 (e.g. "medium" on Qwen4).
    const level = await serverModel.clampThinkingLevel(requestedLevel);

    // Tell the user once per model + level pair that the clamp changed
    // something; the request itself proceeds silently.
    if (level !== requestedLevel) {
      const key = `${serverModel.id}:${requestedLevel}->${level}`;
      if (!this.clampNotices.has(key)) {
        this.clampNotices.add(key);
        try {
          ctx.ui.notify(
            clampedThinkingLevel(serverModel.name, requestedLevel, level),
            "info",
          );
        } catch {
          /* stale ctx — session switched mid-request */
        }
      }
    }

    const budgets = this.settings.resolveThinkingBudgets();
    const thinking_budget_tokens = budgets[level];

    // llama.cpp uses the same effort names as Pi (minimal, low, medium, high, xhigh, max).
    const reasoning_effort = level;

    // Reasoning model: arm the budget sampler so /models rush can
    // force-end reasoning mid-stream at any level.
    const reasoning_control = true;

    return {
      ...payload,
      thinking_budget_tokens,
      reasoning_control,
      reasoning_effort,
    };
  }

  /**
   * Reloads a model: unloads it first, then loads with full feedback.
   *
   * Non-blocking internally (fire-and-forget). Callers may `await` the
   * returned promise if they need to block until the load completes.
   *
   * @param model The model to reload
   * @param ctx Pi context
   * @param pi Pi extension API (for model switching and provider re-scan)
   * @param batch When true, skips the per-load provider re-scan (the
   *   batch caller scans once after all loads settle). Defaults to false.
   */
  async reloadModel(
    model: Model,
    ctx: ExtensionContext,
    pi: ExtensionAPI,
    batch = false,
  ): Promise<void> {
    ctx.ui.notify(unloadingModel(model.name), "info");

    try {
      await model.unload();
      try {
        // Post-await notifies can land after a session switch made ctx
        // stale; a stale-ctx touch crashes the process, so swallow it.
        ctx.ui.notify(unloadedModel(model.name), "info");
      } catch {
        // ctx went stale mid-reload: skip the load — its feedback
        // (heartbeat, notifies) would all fire on the stale ctx. The new
        // session's autoload rejoins the model (load() is idempotent).
        // Batch reload pre-registers the model in the inflight tracker; the
        // load path that would remove it is never reached here.
        this.inflightTracker.remove(model);
        return;
      }
    } catch (err) {
      try {
        ctx.ui.notify(errorMessage(err), "error");
      } catch {
        /* stale ctx */
      }
      // Batch reload pre-registers the model in the inflight tracker; the
      // load path that would remove it is never reached on unload failure.
      this.inflightTracker.remove(model);
      return;
    }

    await this.loadWithFeedback(model, ctx, pi, batch);
  }

  /**
   * Reloads several models concurrently, then runs exactly one provider
   * re-scan (not awaited: a hanging scan must not delay the caller's
   * completion notification).
   *
   * @param models The models to reload
   * @param ctx Pi context
   * @param pi Pi extension API (for the batch provider re-scan)
   */
  async reloadMultiple(
    models: Model[],
    ctx: ExtensionContext,
    pi: ExtensionAPI,
  ): Promise<void> {
    await Promise.allSettled(
      models.map((m) => this.reloadModel(m, ctx, pi, true)),
    );
    // registerProvider throws on a stale runner too — surface real
    // failures on a live ctx, swallow on a stale one.
    this.serverManager.update(pi).catch((err) => {
      try {
        ctx.ui.notify(errorMessage(err), "error");
      } catch {
        /* stale ctx */
      }
    });
  }

  /**
   * Loads a model with full feedback: loading notification, SSE progress
   * (when available), inflight tracking, ready/error notifications,
   * model switch, provider re-scan, and status bar refresh.
   *
   * Non-blocking internally (fire-and-forget). Callers may `await` the
   * returned promise if they need to block until the load completes.
   *
   * @param model The model to load
   * @param ctx Pi context
   * @param pi Pi extension API (for model switching and provider re-scan)
   * @param batch When true, skips the per-load provider re-scan (the
   *   batch caller scans once after all loads settle). Defaults to false.
   */
  async loadWithFeedback(
    model: Model,
    ctx: ExtensionContext,
    pi: ExtensionAPI,
    batch = false,
  ): Promise<void> {
    this.inflightTracker.add(model);

    const server = this.serverManager.getServer(model);
    const sse = server?.sse;
    const hasSSE = sse && (await sse.probeSSE());
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    let interval: number;
    // Set once this load is stopped (session switch proceeding): kills the
    // feedback loop and makes the post-load continuation a no-op. The HTTP
    // load itself still completes — llama-server ends up loaded; the new
    // session's autoload rejoins it (load() is idempotent).
    let stopped = false;
    const cleanups = new Set<() => void>();
    const stop = () => {
      stopped = true;
      for (const cleanup of cleanups) cleanup();
    };
    // The switch path must reach these closures: an un-cleaned timer or SSE
    // callback would fire on a stale ctx after the switch and crash the
    // process (errors thrown in timer callbacks are uncaught).
    this.loadCleanups.add(stop);

    // Heartbeat: periodic elapsed-time updates. Bridges the gap caused by
    // async SSE connection setup and server-side delays before the first
    // status_change event; on the SSE path it stops at that first progress
    // event — percentages take over, so the two never interleave. Without
    // SSE it is the only feedback and runs for the whole load.
    const startedAt = Date.now();
    const startHeartbeat = () => {
      stopHeartbeat();
      heartbeat = setInterval(() => {
        if (stopped) return;
        const seconds = Math.round((Date.now() - startedAt) / 1000);
        ctx.ui.notify(loadingModelPolling(model.name, seconds), "info");
      }, interval);
    };
    const stopHeartbeat = () => {
      if (heartbeat !== null) clearInterval(heartbeat);
      heartbeat = null;
    };
    cleanups.add(stopHeartbeat);

    // Everything from here on can throw — notably the first ctx.ui.notify on
    // a ctx gone stale (session switched mid-setup, after stopInflightLoads
    // already ran, so `stop` can't have fired). The finally below must always
    // run: an un-cleaned guard nags every later switch with "Switch anyway?"
    // and the heartbeat interval leaks.
    try {
      interval = await this.settings.resolvePollingInterval();
      startHeartbeat();
      ctx.ui.notify(loadingModelPolling(model.name, 0), "info");

      if (hasSSE) {
        const unsubscribe = sse.subscribeToProgress(
          model.id,
          (percentage, stage) => {
            if (stopped) return;
            stopHeartbeat();
            ctx.ui.notify(
              loadingModelProgress(model.name, percentage, stage),
              "info",
            );
          },
        );
        cleanups.add(unsubscribe);
      }

      // Execute the loading process
      const loadPromise = (async () => {
        await model.load();

        if (stopped) return;
        ctx.ui.notify(modelReady(model.name), "info");

        // Switch the loaded model in Pi's registry
        const { serverId } = model;
        const piModel = ctx.modelRegistry.find(serverId, model.id);
        if (piModel) await pi.setModel(piModel);
      })();

      await loadPromise;
    } catch (err) {
      // A stale ctx (session switched) always arrives with stopped=true, so
      // this notify never runs on the stale path.
      if (!stopped) ctx.ui.notify(errorMessage(err), "error");
    } finally {
      // Clean up directly: stop() flips `stopped`, which only the session
      // switch should set (it suppresses the re-scan below).
      for (const cleanup of cleanups) cleanup();
      this.loadCleanups.delete(stop);
      // Remove only this model: batch reloads run loads concurrently.
      this.inflightTracker.remove(model);

      if (!stopped) {
        // Re-scan providers so the model registry reflects the new state
        if (!batch) await this.serverManager.update(pi);

        ctx.ui.setStatus(PROVIDER_NAME, " ");
        ctx.ui.setStatus(PROVIDER_NAME, undefined);
      }
    }
  }

  /**
   * Captures the latest completion ID from streaming chat responses.
   *
   * Only tracks completions from our own providers.
   */
  onProviderStreamEvent(event: ProviderStreamEvent): void {
    // Only track our own provider's completions — find in one pass
    const server = this.serverManager.servers.find(
      (s) => s.providerId === event.provider,
    );
    if (!server) return;

    // Chat completion chunks have an `id` field
    const data = event.data as { id?: string } | undefined;
    if (!data?.id) return;

    this.completionTracker.set({
      modelId: event.model,
      serverUrl: server.baseUrl,
      completionId: data.id,
      providerId: server.providerId,
      headers: server.headers,
    });
  }

  /**
   * Clears the tracked completion ID when the agent finishes.
   */
  onMessageEnd(): void {
    this.completionTracker.reset();
  }
}
