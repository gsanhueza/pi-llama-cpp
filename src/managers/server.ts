import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import type {
  ExtensionAPI,
  ProviderModelConfig,
} from "@earendil-works/pi-coding-agent";
import { API_TYPE, PROVIDER_NAME } from "../constants";
import { ServerStatus } from "../enums/serverStatus";
import type { ServerOptions } from "../interfaces/server";
import type { SortBy } from "../interfaces/sortBy";
import { Model } from "../models/model";
import {
  authRequiredMessage,
  duplicateUrlWarning,
  duplicateIdWarning,
  timeoutMessage,
  providerUnreachable,
} from "../ui/notifyMessages";
import { ServerFactory } from "../servers/serverFactory";
import type { SettingsService } from "../settings/settings";
import { Server } from "../servers/server";
import { ServerIds } from "../utils/serverIds";

/** Model-list comparator: negative if a sorts first, positive if b does. */
type ModelComparator = (a: Model, b: Model) => number;

export class ServerManager {
  constructor(
    private readonly settings: SettingsService,
    private readonly serverFactory: ServerFactory,
  ) {}
  private errors: string[] = [];
  private warnings: string[] = [];
  private readonly serverList: Server[] = [];

  /**
   * Live view of the server list. `update()` re-derives the list from
   * settings on every scan (in place), so `/models servers` edits apply
   * without a restart.
   */
  get servers(): readonly Server[] {
    return this.serverList;
  }

  /**
   * Verifies reachability of servers and registers the providers.
   * Passes the configured server timeout explicitly so a slow/unreachable
   * server can't hang startup (re-scans from `/models` intentionally run
   * without a timeout, per the timeout message in the README).
   *
   * @param pi The Pi extension API
   */
  async initialize(pi: ExtensionAPI) {
    // Register the providers with the configured server timeout
    const { serverTimeout } = await this.settings.resolveTimeouts();
    await this.update(pi, serverTimeout);
  }

  /**
   * Registers one provider per server in Pi with their model configurations
   * and the classifier implementation for decision models.
   * The manual awaiting per-server is deliberate (we want them in order)
   *
   * @param pi The Pi extension API
   * @param timeout (Optional) Timeout before assuming server has failed
   */
  async update(pi: ExtensionAPI, timeout?: number) {
    // Local collectors, swapped in at the end — overlapping scans must not
    // reset the shared arrays mid-scan.
    const errors: string[] = [];
    const warnings: string[] = [];

    // Snapshot the old list before replacing it — the unregister loop
    // below iterates `this.servers` (a getter over serverList), so we
    // need the pre-replacement values.
    const oldServers = [...this.servers];

    // Discover, initialize, and filter out failures
    const fresh = await this.initializeServers(pi, timeout, errors, warnings);

    // Surface warnings from strict URL parsing (dropped invalid entries).
    // Drained after the scan: the warnings are pushed during the scan, so
    // draining before it would surface the previous scan's warnings only.
    warnings.push(...this.settings.takeWarnings());

    // Register only initialized servers — one bad provider must not abort
    // the whole scan (later servers would silently never register)
    const registered: Server[] = [];
    for (const server of fresh) {
      try {
        await this.registerProvider(server, pi);
        registered.push(server);
      } catch {
        errors.push(providerUnreachable(server.baseUrl));
      }
    }

    this.errors = errors;
    this.warnings = warnings;

    // Swap the final list so the live `servers` view stays valid
    this.serverList.length = 0;
    this.serverList.push(...registered);

    // Unregister all old providers and disconnect their SSE managers.
    this.unregisterStaleProviders(pi, oldServers);
  }

  /**
   * Returns warnings collected during initialization.
   */
  getWarnings(): string[] {
    const warnings = [...this.warnings];
    this.warnings.length = 0;

    return warnings;
  }

  /**
   * Returns errors collected during initialization.
   */
  getErrors(): string[] {
    const errors = [...this.errors];
    this.errors.length = 0;

    return errors;
  }

  /**
   * Returns the server for a given model.
   *
   * @param model - The model to find the server for
   * @returns The server containing the model, or `undefined` when no
   * current server matches (e.g. removed while a model was loading)
   */
  getServer(model: Model): Server | undefined {
    return this.servers.find((s) => s.baseUrl === model.serverUrl);
  }

  /**
   * Initializes the server and registers the corresponding Pi provider.
   *
   * @param server The server
   * @param pi The Pi API
   */
  private async registerProvider(server: Server, pi: ExtensionAPI) {
    const [chat, decisions] = await Promise.all([
      Promise.all(
        server.models
          .filter((m) => !m.isDecisionOnly)
          .map((m) => m.toProviderConfig()),
      ),
      Promise.all(
        server.models
          .filter((m) => m.isDecisionModel)
          .map((m) => m.toClassifierConfig()),
      ),
    ]);
    const models: ProviderModelConfig[] = [...chat, ...decisions];

    // Pi only composes `provider.classify` when a registration carries a
    // classifiers map. pi-ai's api/* transports aren't importable from
    // extensions (earendil-works/pi#11452), so borrow the built-in
    // typesafe provider's classify via the aliased providers/all entry.
    const typesafe = builtinProviders().find(
      (provider) => provider.id === "typesafe",
    );
    const classify = typesafe?.classify;
    const classifiers = classify ? { "typesafe-system-one": { classify } } : {};

    pi.registerProvider(server.providerId, {
      name: server.providerName,
      baseUrl: server.apiBaseUrl,
      api: API_TYPE,
      apiKey: server.apiKey,
      headers: server.headers,
      models,
      classifiers,
    });
  }

  /**
   * Registers an empty provider for an unauthorized server so the user
   * can authenticate via `/login`. The next scan will pick up models
   * once the key is set.
   *
   * @param baseUrl The server base URL
   * @param options Server configuration (customId, customName)
   * @param pi The Pi extension API
   */
  private registerEmptyProvider(
    baseUrl: string,
    options: ServerOptions,
    pi: ExtensionAPI,
  ): void {
    const providerId = ServerIds.resolve(baseUrl, options.customId);

    pi.registerProvider(providerId, {
      name: options.customName
        ? `${PROVIDER_NAME} (${options.customName})`
        : `${PROVIDER_NAME} (${baseUrl})`,
      baseUrl: Server.joinEndpointPrefix(baseUrl),
      api: API_TYPE,
      apiKey: this.settings.resolveApiKey(providerId),
      models: [],
    });
  }

  /**
   * Discovers servers from settings, initializes them, and handles
   * not-ready statuses (TIMEOUT, UNREACHABLE, UNAUTHORIZED).
   * Returns only servers that initialized successfully.
   *
   * @param pi The Pi extension API
   * @param timeout Server timeout for factory creation
   * @returns Initialized server list
   */
  private async initializeServers(
    pi: ExtensionAPI,
    timeout?: number,
    errors: string[] = [],
    warnings: string[] = [],
  ): Promise<Server[]> {
    const fresh: Server[] = [];
    const seenIds = new Set<string>(); // dedupe repeated providerIds

    // Create all servers in parallel
    const serverOptions = await this.findServerOptions(warnings);
    const results = await Promise.all(
      serverOptions.map(async (opt) => ({
        options: opt,
        ...(await this.serverFactory.create(this.settings, opt, timeout)),
      })),
    );

    // Process results sequentially
    const candidates: Server[] = [];
    for (const { options, server, status } of results) {
      if (!server) {
        const { baseUrl } = options;

        if (status === ServerStatus.TIMEOUT) {
          warnings.push(timeoutMessage(baseUrl, timeout!));
        } else if (status === ServerStatus.UNREACHABLE) {
          errors.push(providerUnreachable(baseUrl));
        } else if (status === ServerStatus.UNAUTHORIZED) {
          // Register a provider with no models, so that it appears in `/login`.
          const providerId = ServerIds.resolve(baseUrl, options.customId);
          this.registerEmptyProvider(baseUrl, options, pi);

          // We don't add to errors here because the server is healthy.
          // We're just unauthorized to use it.
          seenIds.add(providerId);
          warnings.push(authRequiredMessage(baseUrl, providerId));
        }
        continue;
      }

      if (seenIds.has(server.providerId)) {
        // Duplicate URL-derived IDs are impossible (they embed the URL);
        // this can only come from a repeated custom `id` in settings.
        if (options.customId)
          warnings.push(duplicateIdWarning(options.customId));
        continue;
      }
      seenIds.add(server.providerId);
      candidates.push(server);
    }

    // Initialize candidates in parallel
    const initResults = await Promise.allSettled(
      candidates.map((server) => server.initialize()),
    );

    // Post-process initialization results
    for (let i = 0; i < initResults.length; i++) {
      if (initResults[i].status === "fulfilled") {
        const server = candidates[i];
        warnings.push(...server.takeWarnings());
        fresh.push(server);
      } else {
        errors.push(providerUnreachable(candidates[i].baseUrl));
      }
    }

    return fresh;
  }

  /**
   * Unregisters providers whose IDs disappeared and disconnects SSE managers
   * for ALL old servers (even ones whose IDs survived, since the Server
   * objects themselves are replaced by the scan).
   *
   * @param pi The Pi extension API
   * @param oldServers The previous server list snapshot
   */
  private unregisterStaleProviders(
    pi: ExtensionAPI,
    oldServers: readonly Server[],
  ): void {
    for (const old of oldServers) {
      // Only unregister the provider if its ID is gone — re-registering the
      // same provider while it's in use can cause "Unknown provider" errors
      // in pi's registry (a brief unregister/re-register window is not safe).
      if (!this.serverList.some((s) => s.providerId === old.providerId)) {
        pi.unregisterProvider(old.providerId);
      }
      // Always disconnect the SSE manager — the Server object is replaced
      // even if the provider ID survived the scan.
      old.sse?.disconnect();
    }
  }

  /**
   * Returns all non-duplicated server configurations
   *
   * @returns List of valid configurations
   */
  private async findServerOptions(
    warnings: string[],
  ): Promise<ServerOptions[]> {
    const seenUrls = new Set<string>(); // dedupe repeated URLs
    const response = [];

    for (const config of await this.settings.resolveServerConfigs()) {
      if (seenUrls.has(config.baseUrl)) {
        warnings.push(duplicateUrlWarning(config.baseUrl));
        continue;
      }

      seenUrls.add(config.baseUrl);
      response.push(config);
    }

    return response;
  }

  /**
   * Returns all models from all servers, sorted by the configured sort mode.
   * Servers maintain their order from `llamaSettings`; sorting only applies
   * to models within each server.
   *
   * @returns Flat array of all models across all servers
   */
  async getAllModels(): Promise<Model[]> {
    const sortBy = await this.settings.resolveSortBy();

    if (sortBy === "api") {
      return this.servers.flatMap((s) => s.models);
    }

    const sorter = ServerManager.SORTERS[sortBy];
    return this.servers.flatMap((s) => [...s.models].sort(sorter));
  }

  /**
   * Returns all models that can generate text, sorted like
   * {@link getAllModels}. Decision-only models are excluded, since
   * "switching" to a decision-only model makes no sense.
   *
   * @returns Flat array of chat-capable models across all servers
   */
  async getChatModels(): Promise<Model[]> {
    return (await this.getAllModels()).filter((m) => !m.isDecisionOnly);
  }

  private static sortByIdAsc(a: Model, b: Model): number {
    return a.id.localeCompare(b.id);
  }

  private static sortByIdDesc(a: Model, b: Model): number {
    return b.id.localeCompare(a.id);
  }

  /** Name ascending, with ID as tiebreaker. */
  private static sortByNameAsc(a: Model, b: Model): number {
    const cmp = a.name.localeCompare(b.name);
    return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
  }

  /** Name descending, with ID as tiebreaker. */
  private static sortByNameDesc(a: Model, b: Model): number {
    const cmp = b.name.localeCompare(a.name);
    return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
  }

  /**
   * Comparators for sorting models within each server.
   */
  private static readonly SORTERS: Record<
    Exclude<SortBy, "api">,
    ModelComparator
  > = {
    asc: ServerManager.sortByIdAsc,
    desc: ServerManager.sortByIdDesc,
    "asc-name": ServerManager.sortByNameAsc,
    "desc-name": ServerManager.sortByNameDesc,
  };
}
