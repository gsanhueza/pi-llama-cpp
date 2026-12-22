import { Mode } from "../enums/mode";
import type { DataProperty } from "../interfaces/endpoints/models";
import type {
  LlamaSwapPropsError,
  PropsEndpoint,
} from "../interfaces/endpoints/props";

/**
 * Detects the mode of a llama.cpp server from already-fetched endpoint
 * data — no second /v1/models round-trip.
 *
 * Detection order:
 * - `/props` with a `src: "llama-swap"` discriminator → LLAMASWAP
 * - `/props` with `role: "router"` → ROUTER
 * - `/props` with a llama.cpp shape (`build_info`, or the pre-`build_info`
 *   legacy shape carrying `model_path`) → LEGACY (`max_model_len`
 *   on the first model) or SINGLE
 * - Anything else — `/props` fetch failed (e.g. HTML from an SPA catch-all)
 *   or an unrecognized shape → GENERIC
 *
 * @param serverProps Server properties fetched from `/props?autoload=false`,
 *   or `undefined` when the fetch failed
 * @param data Models endpoint data (from the same fetch round)
 * @returns The detected mode
 */
export function detectMode(
  serverProps: PropsEndpoint | LlamaSwapPropsError | undefined,
  data: DataProperty[],
): Mode {
  if (serverProps && "src" in serverProps && serverProps.src === "llama-swap")
    return Mode.LLAMASWAP;
  if (serverProps && "role" in serverProps && serverProps.role === "router")
    return Mode.ROUTER;
  if (
    serverProps &&
    ("build_info" in serverProps || "model_path" in serverProps)
  ) {
    if (data.length > 0 && "max_model_len" in data[0]) return Mode.LEGACY;
    return Mode.SINGLE;
  }
  return Mode.GENERIC;
}
