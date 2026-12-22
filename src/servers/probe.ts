import { ApiClient, ApiError, RequestPolicy } from "../api/client";
import { ENDPOINT_PREFIX } from "../constants";
import { ServerStatus } from "../enums/serverStatus";
import { ModelsEndpoint } from "../interfaces/endpoints/models";
import type { PropsEndpoint } from "../interfaces/endpoints/props";
import type { ProbeResult } from "../interfaces/server";

/**
 * Stateless HTTP probing: health, auth and props classification, shared by
 * callers without a `Server` instance (factory, editor UIs). No instance
 * state — pure statics over the injected {@link ApiClient}.
 */
export class Probe {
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
        status: Probe.isTimeout(err)
          ? ServerStatus.TIMEOUT
          : ServerStatus.UNREACHABLE,
      };
    }
  }

  /**
   * Stateless health check for callers without a `Server` instance (editor
   * UIs probing draft URLs). Delegates to {@link Probe.probe} and drops the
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
    return (await Probe.probe(client, timeout)).status;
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
