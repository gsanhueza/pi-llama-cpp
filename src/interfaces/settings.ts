import type {
  ModelCost,
  OpenAICompletionsCompat,
  SamplingParams,
  SamplingParamsByThinkingLevel,
} from "@earendil-works/pi-ai";
import type { SortBy } from "./sortBy";

/**
 * Per-model overrides applied on top of what llama-server reports.
 * Every field is optional — absent fields fall back to detection/defaults.
 */
export interface ModelOverride {
  /**
   * Override the model's display name, replacing the alias-based name
   * reported by the server. When absent, falls back to the first alias
   * (or the model ID).
   */
  name?: string;
  /**
   * Per-model token pricing. All four cost fields are optional —
   * unspecified fields default to zero.
   */
  cost?: Partial<ModelCost>;
  /**
   * Pi capabilities for the model. When present, **fully replaces** the
   * capabilities detected from the server (no merging).
   */
  capabilities?: ("text" | "image")[];
  /**
   * Output modalities of the model. When present, **fully replaces** the
   * modalities detected from the server's `architecture.output_modalities`
   * (no merging). Declare `"decisions"` here when the server can serve
   * decisions but does not report them.
   */
  outputModalities?: ("text" | "decisions")[];
  /**
   * Whether the model is a reasoning model. When absent, defaults to `true`.
   */
  reasoning?: boolean;
  /**
   * Override the model's context size (in tokens), replacing the value
   * autodetected from the server. When absent or `0`, falls back to
   * detection (then the fallback context size setting).
   */
  contextSize?: number;
  /**
   * Override the maximum number of tokens the model can generate. When
   * absent, falls back to the context size detected from the server.
   */
  maxTokens?: number;
  /**
   * OpenAI-compatible provider compatibility settings. Merged with any
   * provider-level compat when the model is registered with Pi.
   */
  compat?: Partial<OpenAICompletionsCompat>;
  /**
   * Sampling parameters always sent with requests to this model.
   */
  samplingParams?: SamplingParams;
  /**
   * Sampling parameters keyed by thinking level; merged with
   * `samplingParams` when a level is selected.
   */
  samplingParamsByThinkingLevel?: SamplingParamsByThinkingLevel;
}

/**
 * A description of a server in the "llamaSettings" key
 */
export interface LlamaServer {
  /**
   * The URL of the llama.cpp server. Must be the bare origin — the
   * OpenAI-compatible API is assumed under `/v1` (see {@link ENDPOINT_PREFIX}).
   */
  url: string;
  /**
   * Custom provider ID for this server.
   */
  id?: string;
  /**
   * Custom display name for this server.
   */
  name?: string;
  /**
   * Extra HTTP headers sent with every request to this server, e.g. for
   * authentication with a reverse proxy or access gateway. Values accept
   * the same formats as the `key` of a credential entry: a literal,
   * `$VAR` / `${VAR}`, or `!command`. `$VAR` resolves against the `env`
   * stored with this server's credential first, then `process.env` — keep
   * secrets there rather than writing them in the settings file.
   * Headers whose value can't be resolved are omitted.
   *
   * These take precedence over the headers the extension sets itself,
   * including `Authorization`.
   */
  headers?: Record<string, string>;
  /**
   * Per-model overrides for this server. Keys are **prefix filters** —
   * a model ID matches if it starts with the key. When multiple patterns
   * match, the **longest (most specific) match wins**.
   *
   * All fields of an override are optional — absent fields fall back to
   * detection (`capabilities`) or defaults (`reasoning: true`, zero costs).
   *
   * Example:
   * ```json
   * {
   *   "llama": { "cost": { "input": 0.01, "output": 0.02 } },
   *   "llama-3": { "reasoning": false },
   *   "llama-3-8b": {
   *     "name": "Llama 3 8B",
   *     "cost": { "input": 0.2, "output": 0.6, "cacheRead": 0.01 },
   *     "capabilities": ["text", "image"]
   *   }
   * }
   * }
   * ```
   *
   * For model `"llama-3-8b"`:
   * - `"llama"` matches → cost `{ input: 0.01, output: 0.02 }`
   * - `"llama-3"` matches → reasoning `false`
   * - `"llama-3-8b"` matches → cost + capabilities fully replaced
   * - **Winner**: `"llama-3-8b"` (longest match)
   */
  overrides?: Record<string, ModelOverride>;
  /**
   * Which models from this server to expose to Pi, mirroring pi's
   * `defaultTools` semantics but with the server's reported model list as
   * the implicit default (and without `+name` — a model can't be added if
   * the server doesn't report it):
   *
   * | Setting | Base | Result |
   * |---|---|---|
   * | absent | reported | all reported models |
   * | `[]` | — | zero models (provider registered, empty) |
   * | `["m1", "m2"]` | plain entries | only `m1`, `m2` (allowlist replaces reported) |
   * | `["-m1"]` | reported | reported minus `m1` (blocklist) |
   * | `["m1", "-m2"]` | plain entries | `["m1"]` (`-m2` no-op — plain entries replace the reported list) |
   *
   * Matching is by exact model ID at initialize time. Entries that match
   * nothing are dropped with a warning; a malformed array (a `+name` or
   * non-string entry) is ignored wholesale — all reported models kept —
   * also with a warning.
   */
  models?: string[];
}

/**
 * The main configuration interface for this extension
 *
 * E.g.:
 *
 * {
 *   "servers": [{
 *     "id": "server-a",
 *     "name": "Server A",
 *     "url": "http://localhost:9931"
 *   }],
 *   "reactToModelSelect": true
 *   "autoloadOnMessage": false
 *   "sortBy": "asc"
 * }
}
 */
export interface LlamaSettings {
  /**
   * List of servers to connect to.
   * @default []
   */
  servers?: LlamaServer[];
  /**
   * Whether to react to model selection events by loading the model.
   * @default true
   */
  reactToModelSelect?: boolean;
  /**
   * Whether to auto-load models when a message is sent.
   * @default true
   */
  autoloadOnMessage?: boolean;
  /**
   * Time (ms) between status checks during load/unload.
   * @default 500
   */
  pollingInterval?: number;
  /**
   * Maximum time (ms) to wait for model loading before giving up.
   * @default 60000
   */
  pollingTimeout?: number;
  /**
   * Timeout (ms) for server verification and SSE support probe.
   * @default 1000
   */
  serverTimeout?: number;
  /**
   * How to sort models in the /models command.
   * @default "asc"
   */
  sortBy?: SortBy;
  /**
   * Whether to use SSE for model loading.
   * @default true
   */
  enableSSE?: boolean;
  /**
   * Whether to show the `[Server: <url>]` suffix in the /models model list.
   * When `false`, only model names are shown without server annotations.
   * @default true
   */
  showServerUrls?: boolean;
  /**
   * Whether to show the server type, e.g. `(router)`, after the URL in the
   * `[Server: <url>]` suffix of the /models model list (requires
   * `showServerUrls`).
   * @default false
   */
  showServerModes?: boolean;
  /**
   * Fallback context size (in tokens) used when the server doesn't report
   * one (`meta.n_ctx` missing or unreachable). Applied after the per-model
   * `contextSize` override and server detection.
   * @default 128000
   */
  fallbackContextSize?: number;
}
