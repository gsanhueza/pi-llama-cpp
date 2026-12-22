import { Mode } from "../enums/mode";
import type {
  ServerOptions,
  ServerSettingsResolver,
} from "../interfaces/server";
import { ApiClient } from "../api/client";
import { ServerIds } from "../utils/serverIds";
import { ServerStatus } from "../enums/serverStatus";
import { LegacyServer } from "../servers/legacyServer";
import { LlamaSwapServer } from "../servers/llamaSwapServer";
import { RouterServer } from "../servers/routerServer";
import { Probe } from "./probe";
import { Server } from "./server";
import { GenericServer } from "./genericServer";
import { SingleServer } from "./singleServer";
import { detectMode } from "../utils/detectMode";

/**
 * Result of creating a server, including its readiness status.
 */
interface ServerCreationResult {
  /** The created server, or `null` if the server is unreachable or timed out. */
  server: Server | null;
  /** The status of the server creation. */
  status: ServerStatus;
}

/**
 * Creates mode-aware {@link Server} instances with optional timeout and
 * health checking.
 *
 * When a timeout is provided, the factory probes `/health` and `/v1/models`
 * (auth) before mode detection. If both pass, the server is created and
 * returned with `READY` status. Otherwise `null` + the appropriate status
 * is returned.
 *
 * Without a timeout the factory waits indefinitely for mode detection and
 * returns the server with `READY` status (the caller decides whether to
 * register it).
 */
export class ServerFactory {
  /**
   * Creates a mode-aware server instance with optional health checking.
   *
   * Probes `/health` and `/v1/models` (auth) when a timeout is provided.
   * Detects the server mode from `/props` and `/v1/models`, then
   * instantiates the appropriate subclass.
   *
   * @param resolver — Settings resolver for API keys and polling config.
   * @param options — Server configuration (baseUrl, customId, etc.).
   * @param timeout — Optional timeout in ms for health/auth probes.
   * @param fetchFn — Optional custom fetch implementation.
   * @returns The creation result with server and status.
   */
  async create(
    resolver: ServerSettingsResolver,
    options: ServerOptions,
    timeout?: number,
    fetchFn?: typeof globalThis.fetch,
  ): Promise<ServerCreationResult> {
    const apiClient = new ApiClient({
      baseUrl: options.baseUrl,
      // Same rule as Server.apiKey — see ServerIds.resolveKey. Without the
      // fallback, an ID change with the credential stored under the old
      // URL-based ID leaves every HTTP call sending the placeholder.
      getApiKey: () =>
        ServerIds.resolveKey(
          (id) => resolver.resolveApiKey(id),
          options.baseUrl,
          options.customId,
        ),
      getPollingInterval: () => resolver.resolvePollingInterval(),
      fetchFn,
      getHeaders: () =>
        resolver.resolveHeaders(
          ServerIds.resolve(options.baseUrl, options.customId),
          options.headers,
        ),
    });

    // Health + auth + props, with one shared auth policy (Probe.probe):
    // a 401 on either probe rejects the server outright.
    const { status, models, props } = await Probe.probe(apiClient, timeout);
    if (status !== ServerStatus.READY) {
      return { server: null, status };
    }

    // Malformed /v1/models body (e.g. proxy answering 200 while the backend
    // is down): no data array means no mode detection — reachable but broken.
    const modelsData = models?.data;
    if (!Array.isArray(modelsData)) {
      return { server: null, status: ServerStatus.UNREACHABLE };
    }

    // Mode detection — a rejected props fetch (e.g. HTML from an SPA
    // catch-all, or a 404 on servers without /props) means props is
    // undefined → GENERIC.
    const mode = detectMode(props, modelsData);

    const Ctor =
      {
        [Mode.ROUTER]: RouterServer,
        [Mode.LEGACY]: LegacyServer,
        [Mode.SINGLE]: SingleServer,
        [Mode.LLAMASWAP]: LlamaSwapServer,
        [Mode.GENERIC]: GenericServer,
      }[mode] ?? GenericServer;

    return {
      server: new Ctor(resolver, options, apiClient),
      status: ServerStatus.READY,
    };
  }
}
