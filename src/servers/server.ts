import { ApiClient, ApiError, RequestPolicy } from "../api/client";
import { ENDPOINT_PREFIX, PROVIDER_NAME, THINKING_LEVELS } from "../constants";
import { Mode } from "../enums/mode";
import { ServerStatus } from "../enums/serverStatus";
import { Status } from "../enums/status";
import { ModelsEndpoint } from "../interfaces/endpoints/models";
import type { PropsEndpoint } from "../interfaces/endpoints/props";
import type {
  ProbeResult,
  ServerOptions,
  ServerSettingsResolver,
} from "../interfaces/server";
import type { ModelOverride } from "../interfaces/settings";
import { Model } from "../models/model";
import { LlamaServerChannel } from "../sse/llamaServerChannel";
import { ServerIds } from "../utils/serverIds";
import { warnUser } from "../ui/notifyMessages";

/**
 * Base server class holding the HTTP client, settings resolver, SSE
 * support, and common orchestration.  Mode-specific resolution logic
 * is delegated to subclasses.
 */
export abstract class Server {
  readonly models: Model[] = [];
  sse?: LlamaServerChannel;
  private warnings: string[] = [];

  constructor(
    protected readonly resolver: ServerSettingsResolver,
    protected readonly options: ServerOptions,
    protected readonly apiClient: ApiClient,
  ) {}

  /** The detected mode of this server. */
  abstract mode: Mode;

  /** Base URL of this server endpoint. */
  get baseUrl(): string {
    return this.options.baseUrl;
  }

  /**
   * Joins a base URL with {@link ENDPOINT_PREFIX}. Idempotent — a baseUrl
   * that already ends with the prefix is returned untouched, so proxied
   * setups exposing the API under a /v1 path don't double up.
   */
  static joinEndpointPrefix(baseUrl: string): string {
    return baseUrl.endsWith(ENDPOINT_PREFIX)
      ? baseUrl
      : `${baseUrl}${ENDPOINT_PREFIX}`;
  }

  /**
   * Base URL of the OpenAI-compatible API: {@link baseUrl} joined with
   * {@link ENDPOINT_PREFIX}. Idempotent — see {@link joinEndpointPrefix}.
   */
  get apiBaseUrl(): string {
    return Server.joinEndpointPrefix(this.options.baseUrl);
  }

  /**
   * Generates a unique provider ID from a server URL.
   * Uses custom ID if provided, otherwise falls back to URL-based ID.
   */
  get providerId(): string {
    return ServerIds.resolve(this.baseUrl, this.options.customId);
  }

  /**
   * Generates a human-readable provider name from a server URL.
   * Uses custom name as suffix if provided.
   */
  get providerName(): string {
    if (this.options.customName) {
      return `${PROVIDER_NAME} (${this.options.customName})`;
    }
    return `${PROVIDER_NAME} (${this.baseUrl})`;
  }

  /**
   * Retrieves the API key from the injected settings resolver.
   * Uses the shared ServerIds rule: custom ID first, falling back to the
   * URL-based ID while the custom entry is still the placeholder.
   */
  get apiKey(): string {
    return ServerIds.resolveKey(
      (id) => this.resolver.resolveApiKey(id),
      this.baseUrl,
      this.options.customId,
    );
  }

  /**
   * Resolves the server's custom headers (`llamaSettings.servers[].headers`)
   * through the injected settings resolver. `undefined` when none are set.
   */
  get headers(): Record<string, string> | undefined {
    return this.resolver.resolveHeaders(this.providerId, this.options.headers);
  }

  /**
   * Resolves the configured fallback context size (per-model overrides and
   * server detection always take precedence over this value).
   *
   * @returns The fallback context size in tokens.
   */
  protected async fallbackCtx(): Promise<number> {
    return this.resolver.resolveFallbackContextSize();
  }

  /**
   * Fetches models from the server and populates {@link models}.
   */
  async initialize(): Promise<void> {
    this.sse?.disconnect();
    this.sse = new LlamaServerChannel(
      this.baseUrl,
      this.apiClient,
      this.resolver,
    );

    // Mode classification is owned by ServerFactory — initialize() only
    // presents the server to pi as a provider.
    const { data } = await this.fetchModels();

    // Setup models
    const { kept, warnings } = Server.applyModelFilter(
      data.map((m) => m.id),
      this.options.models,
    );
    this.warnings.push(...warnings);
    const models: Model[] = kept.map((id) => {
      const entry = data.find((m) => m.id === id)!;
      return new Model(entry, this);
    });

    this.models.length = 0;
    this.models.push(...models);
  }

  /**
   * Returns and clears warnings collected during initialization
   * (from applying `llamaSettings.servers[].models`).
   */
  takeWarnings(): string[] {
    const warnings = [...this.warnings];
    this.warnings.length = 0;
    return warnings;
  }

  /**
   * Applies the `llamaSettings.servers[].models` filter to a server's
   * reported model IDs. Plain entries are an allowlist (replacing the
   * reported list); `-name` entries remove from the current list, in
   * order; a `+name` or non-string entry makes the whole array malformed
   * (fail-soft: all reported models kept). An empty array keeps zero
   * models. Entries that match nothing are dropped with a warning —
   * notably a fully-unmatched allowlist keeps zero models, not all.
   *
   * @param reported — The model IDs the server reported.
   * @param entries — The `models` filter, or `undefined` when not set.
   * @returns The model IDs to keep, and warnings to surface.
   */
  static applyModelFilter(
    reported: string[],
    entries: readonly unknown[] | undefined,
  ): { kept: string[]; warnings: string[] } {
    const warnings: string[] = [];
    if (entries === undefined) return { kept: reported, warnings };

    if (
      !Array.isArray(entries) ||
      entries.some((e) => typeof e !== "string" || e.startsWith("+"))
    ) {
      warnings.push(
        warnUser(
          `Ignoring invalid models filter (takes plain names or -name entries): ${JSON.stringify(entries)}`,
        ),
      );
      return { kept: reported, warnings };
    }

    if (entries.length === 0) return { kept: [], warnings };

    const reportedSet = new Set(reported);
    // Entries that refer to a model the server actually reported; the
    // rest are dropped with a warning (e.g. a typo, or a swapped model).
    const valid = entries.filter((e) =>
      e.startsWith("-") ? reportedSet.has(e.slice(1)) : reportedSet.has(e),
    );
    for (const e of entries) {
      if (!valid.includes(e)) {
        warnings.push(
          warnUser(`Ignoring models entry '${e}' (matches no reported model)`),
        );
      }
    }

    // Plain entries replace the reported list; only -name entries modify
    // it. The base is decided from the original entries (not the valid
    // ones) so a fully-unmatched allowlist keeps zero models, not all.
    let kept = entries.some((e) => !e.startsWith("-"))
      ? valid.filter((e) => !e.startsWith("-"))
      : [...reported];
    for (const e of valid) {
      if (!e.startsWith("-")) continue;
      kept = kept.filter((m) => m !== e.slice(1));
    }
    return { kept: [...new Set(kept)], warnings };
  }

  /**
   * Shared probe for callers without a `Server` instance — health, auth and
   * props in one pass, with one auth policy: a 401 on either `/v1/models`
   * or `/props` means UNAUTHORIZED (some servers, e.g. legacy, keep
   * `/v1/models` open while guarding `/props`, so the models probe alone
   * can't catch a wrong key).
   *
   * - Health fails (timeout)          → `TIMEOUT`
   * - Health 5xx                      → `UNREACHABLE`
   * - Health 3xx/4xx                  → passes the gate (host is alive);
   *   readiness is decided by the probes below
   * - Models/props 401                → `UNAUTHORIZED`
   * - Models fails                    → `TIMEOUT` / `UNREACHABLE`
   * - Rest OK                         → `READY` with the parsed bodies
   *
   * A failed props fetch is otherwise tolerated (404 on servers without
   * `/props`, HTML from an SPA catch-all): `props` stays undefined.
   *
   * @param client ApiClient configured with the server URL and auth key
   * @param timeout Maximum time (ms) for the probes
   * @returns The classified status and, when READY, the parsed endpoint bodies
   */
  static async probe(
    client: ApiClient,
    timeout?: number,
  ): Promise<ProbeResult> {
    try {
      // Health gate first: dead hosts fail fast, leaving live hosts unstarved.
      const healthStatus = await client.get<number>(
        "/health",
        timeout,
        RequestPolicy.Status,
      );
      if (healthStatus >= 500) return { status: ServerStatus.UNREACHABLE };

      // Auth + props only after health passes.
      const [auth, props] = await Promise.allSettled([
        client.get<ModelsEndpoint>(`${ENDPOINT_PREFIX}/models`, timeout),
        client.get<PropsEndpoint>("/props?autoload=false", timeout),
      ]);

      // 401 on either probe is a wrong key.
      for (const r of [auth, props]) {
        if (
          r.status === "rejected" &&
          r.reason instanceof ApiError &&
          r.reason.type === "authentication"
        )
          return { status: ServerStatus.UNAUTHORIZED };
      }

      if (auth.status === "rejected") throw auth.reason;

      return {
        status: ServerStatus.READY,
        models: auth.value,
        props: props.status === "fulfilled" ? props.value : undefined,
      };
    } catch (err) {
      return {
        status: Server.isTimeout(err)
          ? ServerStatus.TIMEOUT
          : ServerStatus.UNREACHABLE,
      };
    }
  }

  /**
   * Stateless health check for callers without a `Server` instance (editor
   * UIs probing draft URLs). Delegates to {@link Server.probe} and drops the
   * parsed bodies.
   *
   * @param client ApiClient configured with the server URL and auth key
   * @param timeout Maximum time (ms) for the probes
   * @returns The classified server status
   */
  static async check(
    client: ApiClient,
    timeout: number,
  ): Promise<ServerStatus> {
    return (await Server.probe(client, timeout)).status;
  }

  /**
   * Resolves the status of a model. Implemented by subclasses (the
   * llama.cpp family queries `/props?model=<id>`; unmanaged servers report
   * UNMANAGED unconditionally).
   *
   * @param modelId — The model ID to check.
   * @returns The resolved status.
   */
  abstract getModelStatus(modelId: string): Promise<Status>;

  /**
   * Resolves the capabilities of a model. Implemented by subclasses.
   *
   * @param modelId — The model ID to check.
   * @returns The resolved capabilities.
   */
  abstract getCapabilities(modelId: string): Promise<("text" | "image")[]>;

  /**
   * Mode-aware context size resolution. Implemented by subclasses.
   */
  abstract getContextSize(modelId: string): Promise<number>;

  /**
   * Thinking level map, as supported by the model. Implemented by
   * subclasses (falls back to all options when unknown).
   *
   * @param modelId — The model ID to check.
   * @returns The thinking level map.
   */
  abstract getThinkingLevelMap(
    modelId: string,
  ): Promise<Record<string, string | null>>;

  /**
   * Builds the full thinking-level map — the fallback for modes that can't
   * narrow the levels for a specific model (lifecycle unknown, or the
   * server's /props would trigger unwanted loads).
   *
   * @returns A map with every level supported.
   */
  protected defaultThinkingLevelMap(): Record<string, string | null> {
    return Object.fromEntries(THINKING_LEVELS.map((l) => [l, l]));
  }

  /**
   * Mode-aware max tokens resolution.
   *
   * @param modelId — The model ID.
   * @param contextSize — The fallback context size.
   * @returns The resolved max tokens.
   */
  getMaxTokens(modelId: string, contextSize: number): number {
    const overridden = this.findOverrideForModel(modelId)?.maxTokens;
    return overridden && overridden > 0 ? overridden : contextSize;
  }

  /**
   * Resolves whether a model is a reasoning model — the override when
   * present, `true` otherwise.
   *
   * @param modelId — The model ID to check.
   * @returns True if the model is a reasoning model.
   */
  isReasoning(modelId: string): boolean {
    return this.findOverrideForModel(modelId)?.reasoning ?? true;
  }

  /**
   * Reads a model's declared output modalities from `/v1/models`
   * architecture data. Centralized here so per-server wire differences
   * (e.g. llama-swap's `modalities` block) have a single override point.
   *
   * @param model — The model instance.
   * @returns The output modalities, or an empty list when undeclared.
   */
  getOutputModalities(model: Model): ("text" | "decisions")[] {
    return model.data.architecture?.output_modalities ?? [];
  }

  /**
   * Resolves the display name for a model — the override when present,
   * else the first alias or the model ID.
   *
   * @param model — The model instance.
   * @returns The model display name.
   */
  getModelName(model: Model): string {
    return (
      this.findOverrideForModel(model.id)?.name ??
      model.data.aliases?.[0] ??
      model.id
    );
  }

  /**
   * Orchestrate model loading (HTTP call + polling wait).
   */
  async loadModel(modelId: string): Promise<void> {
    const status = await this.getModelStatus(modelId);
    if (status === Status.LOADED || status === Status.SLEEPING) return;

    await this.postRequest("load", modelId);
    await this.pollModelStatus(modelId, Status.LOADED);
  }

  /**
   * Orchestrate model unloading (HTTP call + polling wait).
   */
  async unloadModel(modelId: string): Promise<void> {
    await this.postRequest("unload", modelId);
    await this.pollModelStatus(modelId, Status.UNLOADED);
  }

  /**
   * Polls the model status until it matches the expected state or times out.
   *
   * @param modelId — The model ID to poll.
   * @param expected — The expected status to wait for.
   * @throws When the model fails to reach the expected status within the
   *   timeout, or reports `FAILED` (terminal — polling on would mask it
   *   with a timeout error).
   */
  protected async pollModelStatus(
    modelId: string,
    expected: Status,
  ): Promise<void> {
    const startTime = this.now();
    const timeout = await this.resolver.resolvePollingTimeout();
    const interval = await this.resolver.resolvePollingInterval();

    let current: Status;
    do {
      await new Promise((r) => setTimeout(r, interval));
      current = await this.getModelStatus(modelId);

      if (expected === Status.LOADED && current === Status.UNLOADED) {
        throw new Error(`Model loading failed: ${modelId}`);
      }

      // FAILED is terminal — keep polling would mask it with a timeout error.
      if (current === Status.FAILED) {
        throw new Error(
          `Model ${expected === Status.LOADED ? "loading" : "unloading"} failed: ${modelId}`,
        );
      }

      if (this.now() - startTime > timeout) {
        throw this.timeoutError(
          expected === Status.LOADED ? "loading" : "unloading",
          timeout,
          modelId,
        );
      }
    } while (current !== expected);
  }

  /**
   * Fetches models from the server
   *
   * @return The models from the server
   */
  async fetchModels(): Promise<ModelsEndpoint> {
    return await this.apiClient.get<ModelsEndpoint>(
      `${ENDPOINT_PREFIX}/models`,
    );
  }

  /**
   * Resolves the override for a given model ID using prefix matching.
   *
   * Keys in the overrides map are treated as prefix filters — a model ID
   * matches if it starts with the key. When multiple keys match, the
   * longest (most specific) key wins. Empty keys are ignored.
   *
   * @param modelId — The model ID to look up.
   * @returns The matching override, or `undefined` if no key matches.
   */
  findOverrideForModel(modelId: string): ModelOverride | undefined {
    const overrides = this.options.overrides ?? {};
    let best: ModelOverride | undefined;
    let bestLen = 0;

    for (const [key, override] of Object.entries(overrides)) {
      if (!key) continue;
      if (modelId.startsWith(key) && key.length > bestLen) {
        best = override;
        bestLen = key.length;
      }
    }

    return best;
  }

  /**
   * Sends a request associated to a specific model from the server
   *
   * @param resource The specified resource ("load" | "unload")
   * @param model The targeted model
   */
  async postRequest(
    resource: "load" | "unload",
    model: string,
  ): Promise<ModelsEndpoint> {
    this.apiClient.clearCache();
    return await this.apiClient.post<ModelsEndpoint>(`/models/${resource}`, {
      model,
    });
  }

  /**
   * Builds the standard timeout error for a model load/unload wait.
   *
   * @param action — "loading" or "unloading".
   * @param timeout — The timeout that was exceeded, in ms.
   * @param modelId — The model ID.
   * @returns The error to throw.
   */
  protected timeoutError(
    action: "loading" | "unloading",
    timeout: number,
    modelId: string,
  ): Error {
    return new Error(
      `Model ${action} timed out after ${timeout} ms: ${modelId}`,
    );
  }

  /** Current time — overridable for testing. */
  protected now(): number {
    return Date.now();
  }

  /** True when the error is a fetch timeout (either AbortSignal error name). */
  static isTimeout(err: unknown): boolean {
    return (
      err instanceof Error &&
      (err.name === "TimeoutError" || err.name === "AbortError")
    );
  }

  /**
   * Filters OpenAI `input_modalities` down to the supported set, degrading
   * to ["text"] when absent or empty.
   *
   * @param mods — Raw `input_modalities` from `/v1/models` architecture.
   * @returns The supported modalities, never empty.
   */
  static resolveInputModalities(
    mods?: ("text" | "image" | "audio")[],
  ): ("text" | "image")[] {
    const out = mods?.filter(
      (m): m is "text" | "image" => m === "text" || m === "image",
    );
    return out?.length ? out : ["text"];
  }
}
