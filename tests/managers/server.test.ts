import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { ServerOptions } from "../../src/interfaces/server";
import { ServerStatus } from "../../src/enums/serverStatus";
import { ServerManager } from "../../src/managers/server";
import { Server } from "../../src/servers/server";
import { createMockModel } from "../mocks/model";
import { createMockServer } from "../mocks/server";
import { createSeededServerFactory } from "../mocks/serverFactory";
import { makeSettingsStub } from "../mocks/settings";

// Injected settings stub — the single instance passed to ServerManager and
// to every `Server` it constructs (the manager injects it as the settings
// resolver). Tests re-stub members per case instead of module-mocking the
// singleton.
const settingsStub = makeSettingsStub();

const mockPi: ExtensionAPI = {
  registerProvider: vi.fn(),
  unregisterProvider: vi.fn(),
  registerCommand: vi.fn(),
  setModel: vi.fn(),
} as Partial<ExtensionAPI> as ExtensionAPI;

/** ServerOptions for a baseUrl — the shape `resolveServerConfigs` yields. */
const configOf = (
  baseUrl: string,
  extra: Partial<ServerOptions> = {},
): ServerOptions => ({ baseUrl, ...extra });

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ServerManager", () => {
  it("should register providers for all servers", async () => {
    const mockModel = createMockModel("test-model", {
      toProviderConfig: vi.fn().mockResolvedValue({ id: "test-model" }),
    });
    vi.mocked(settingsStub.resolveApiKey).mockImplementation((id) =>
      id.includes("9931") ? "key-1" : "key-2",
    );
    const manager = new ServerManager(
      settingsStub,
      createSeededServerFactory({
        "http://127.0.0.1:9931": [mockModel],
        "http://127.0.0.1:8081": [mockModel],
      }),
    );
    vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
      configOf("http://127.0.0.1:9931"),
      configOf("http://127.0.0.1:8081"),
    ]);
    await manager.update(mockPi);

    expect(mockPi.registerProvider).toHaveBeenCalledTimes(2);
    expect(mockPi.registerProvider).toHaveBeenCalledWith(
      "llama-server=http://127.0.0.1:9931",
      expect.objectContaining({
        name: "Llama.cpp (http://127.0.0.1:9931)",
        baseUrl: "http://127.0.0.1:9931/v1",
        api: "openai-completions",
        apiKey: "key-1",
        models: [{ id: "test-model" }],
      }),
    );
    expect(mockPi.registerProvider).toHaveBeenCalledWith(
      "llama-server=http://127.0.0.1:8081",
      expect.objectContaining({
        name: "Llama.cpp (http://127.0.0.1:8081)",
        baseUrl: "http://127.0.0.1:8081/v1",
        api: "openai-completions",
        apiKey: "key-2",
        models: [{ id: "test-model" }],
      }),
    );
  });

  it("should register the resolved custom headers with the provider", async () => {
    const mockModel = createMockModel("test-model", {
      toProviderConfig: vi.fn().mockResolvedValue({ id: "test-model" }),
    });
    const headers = { "CF-Access-Client-Id": "$CF_ID" };
    vi.mocked(settingsStub.resolveHeaders).mockReturnValue({
      "CF-Access-Client-Id": "resolved-id",
    });
    const manager = new ServerManager(
      settingsStub,
      createSeededServerFactory({ "http://127.0.0.1:9931": [mockModel] }),
    );
    vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
      configOf("http://127.0.0.1:9931", { headers }),
    ]);
    await manager.update(mockPi);

    expect(mockPi.registerProvider).toHaveBeenCalledWith(
      "llama-server=http://127.0.0.1:9931",
      expect.objectContaining({
        headers: { "CF-Access-Client-Id": "resolved-id" },
      }),
    );
  });

  it("registration and HTTP client resolve the same key after a custom-ID change", async () => {
    const mockModel = createMockModel("test-model", {
      toProviderConfig: vi.fn().mockResolvedValue({ id: "test-model" }),
    });
    // Credential migrated: stored under the old URL-based ID only.
    const urlId = "llama-server=http://127.0.0.1:9931";
    vi.mocked(settingsStub.resolveApiKey).mockImplementation((id) =>
      id === urlId ? "sk-legacy" : "sk-placeholder",
    );
    const manager = new ServerManager(
      settingsStub,
      createSeededServerFactory({ "http://127.0.0.1:9931": [mockModel] }),
    );
    vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
      configOf("http://127.0.0.1:9931", { customId: "renamed-id" }),
    ]);
    await manager.update(mockPi);

    const server = manager.servers[0];
    expect(server.apiKey).toBe("sk-legacy");
    expect(mockPi.registerProvider).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ apiKey: "sk-legacy" }),
    );
    // The HTTP client the factory built must see the same key.
    const client = (server as unknown as { apiClient: { getApiKey(): string } })
      .apiClient;
    expect(client.getApiKey()).toBe("sk-legacy");
  });

  it("should return all models from all servers", async () => {
    const manager = new ServerManager(
      settingsStub,
      createSeededServerFactory({
        "http://127.0.0.1:9931": [createMockModel("model-1")],
        "http://127.0.0.1:8081": [createMockModel("model-2")],
      }),
    );
    vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
      configOf("http://127.0.0.1:9931"),
      configOf("http://127.0.0.1:8081"),
    ]);
    await manager.update(mockPi);

    const allModels = await manager.getAllModels();

    expect(allModels).toHaveLength(2);
    expect(allModels.map((m) => m.id)).toEqual(["model-1", "model-2"]);
  });

  describe("decision model registration", () => {
    /** Adds decision flags to a mock model, defaulting to plain chat. */
    const withDecision = (
      name: string,
      flags: { isDecisionModel?: boolean; isDecisionOnly?: boolean } = {},
    ) =>
      createMockModel(name, {
        isDecisionModel: false,
        isDecisionOnly: false,
        ...flags,
        toProviderConfig: vi.fn().mockResolvedValue({ id: name, chat: true }),
        toClassifierConfig: vi
          .fn()
          .mockResolvedValue({ id: name, type: "classifier" }),
      });

    it("registers decision-only models as classifiers, not chat models", async () => {
      const manager = new ServerManager(
        settingsStub,
        createSeededServerFactory({
          "http://127.0.0.1:9931": [
            withDecision("decider", {
              isDecisionModel: true,
              isDecisionOnly: true,
            }),
          ],
        }),
      );
      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931"),
      ]);
      await manager.update(mockPi);

      expect(mockPi.registerProvider).toHaveBeenCalledWith(
        "llama-server=http://127.0.0.1:9931",
        expect.objectContaining({
          models: [{ id: "decider", type: "classifier" }],
          classifiers: {
            "typesafe-system-one": { classify: expect.any(Function) },
          },
        }),
      );
    });

    it("keeps a decision+text model in the chat list and adds a classifier", async () => {
      const manager = new ServerManager(
        settingsStub,
        createSeededServerFactory({
          "http://127.0.0.1:9931": [
            withDecision("hybrid", { isDecisionModel: true }),
          ],
        }),
      );
      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931"),
      ]);
      await manager.update(mockPi);

      expect(mockPi.registerProvider).toHaveBeenCalledWith(
        "llama-server=http://127.0.0.1:9931",
        expect.objectContaining({
          models: [
            { id: "hybrid", chat: true },
            { id: "hybrid", type: "classifier" },
          ],
        }),
      );
    });
  });

  describe("live server list (re-derived from settings)", () => {
    it("should register servers added after the first scan", async () => {
      const manager = new ServerManager(
        settingsStub,
        createSeededServerFactory({
          "http://127.0.0.1:9931": [
            createMockModel("model-1", {
              serverUrl: "http://127.0.0.1:9931",
            }),
          ],
          "http://127.0.0.1:8081": [
            createMockModel("model-2", {
              serverUrl: "http://127.0.0.1:8081",
            }),
          ],
        }),
      );
      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931"),
      ]);
      await manager.update(mockPi);
      expect(manager.servers).toHaveLength(1);

      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931"),
        configOf("http://127.0.0.1:8081"),
      ]);
      await manager.update(mockPi);

      expect(mockPi.registerProvider).toHaveBeenCalledWith(
        "llama-server=http://127.0.0.1:8081",
        expect.objectContaining({ baseUrl: "http://127.0.0.1:8081/v1" }),
      );
      expect(manager.servers).toHaveLength(2);
      const models = await manager.getAllModels();
      expect(models.map((m) => m.id)).toEqual(["model-1", "model-2"]);
    });

    it("should unregister and disconnect removed servers on the next scan", async () => {
      const disconnectKept = vi.fn();
      const disconnectRemoved = vi.fn();
      const manager = new ServerManager(
        settingsStub,
        createSeededServerFactory(
          {
            "http://127.0.0.1:9931": [
              createMockModel("model-1", {
                serverUrl: "http://127.0.0.1:9931",
              }),
            ],
            "http://127.0.0.1:8081": [
              createMockModel("model-2", {
                serverUrl: "http://127.0.0.1:8081",
              }),
            ],
          },
          {
            "http://127.0.0.1:9931": disconnectKept,
            "http://127.0.0.1:8081": disconnectRemoved,
          },
        ),
      );
      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931"),
        configOf("http://127.0.0.1:8081"),
      ]);
      await manager.update(mockPi);
      expect(manager.servers).toHaveLength(2);

      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931"),
      ]);
      await manager.update(mockPi);

      // Only the removed server's provider is unregistered — the kept one
      // stays registered (re-registering the same provider mid-use can cause
      // "Unknown provider" errors in pi's registry).
      // Both SSE managers are disconnected because the Server objects are replaced.
      expect(mockPi.unregisterProvider).toHaveBeenCalledTimes(1);
      expect(mockPi.unregisterProvider).toHaveBeenCalledWith(
        "llama-server=http://127.0.0.1:8081",
      );
      expect(disconnectRemoved).toHaveBeenCalledTimes(1);
      expect(disconnectKept).toHaveBeenCalledTimes(1);
      expect((await manager.getAllModels()).map((m) => m.id)).toEqual([
        "model-1",
      ]);
    });

    it("should unregister the old provider when a server URL changes", async () => {
      const manager = new ServerManager(
        settingsStub,
        createSeededServerFactory({
          "http://127.0.0.1:9931": [
            createMockModel("model-1", { serverUrl: "http://127.0.0.1:9931" }),
          ],
          "http://127.0.0.1:9090": [
            createMockModel("model-1", { serverUrl: "http://127.0.0.1:9090" }),
          ],
        }),
      );
      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931"),
      ]);
      await manager.update(mockPi);

      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9090"),
      ]);
      await manager.update(mockPi);

      expect(mockPi.unregisterProvider).toHaveBeenCalledWith(
        "llama-server=http://127.0.0.1:9931",
      );
      expect(mockPi.registerProvider).toHaveBeenCalledWith(
        "llama-server=http://127.0.0.1:9090",
        expect.objectContaining({ baseUrl: "http://127.0.0.1:9090/v1" }),
      );
      expect(manager.servers[0]?.providerId).toBe(
        "llama-server=http://127.0.0.1:9090",
      );
    });

    it("should re-register same-id servers without unregistering (name edit)", async () => {
      const manager = new ServerManager(
        settingsStub,
        createSeededServerFactory({}),
      );
      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931", {
          customId: "my-custom-id",
          customName: "A",
        }),
      ]);
      await manager.update(mockPi);

      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931", {
          customId: "my-custom-id",
          customName: "B",
        }),
      ]);
      await manager.update(mockPi);

      // Provider is NOT unregistered when the ID survived the scan —
      // re-registering the same provider while in use can cause
      // "Unknown provider" errors in pi's registry.
      expect(mockPi.unregisterProvider).not.toHaveBeenCalled();
      expect(vi.mocked(mockPi.registerProvider).mock.calls.at(-1)).toEqual([
        "my-custom-id",
        expect.objectContaining({ name: "Llama.cpp (B)" }),
      ]);
      expect(manager.servers[0]?.providerId).toBe("my-custom-id");
    });

    it("should collapse duplicate URLs into a single server", async () => {
      const manager = new ServerManager(
        settingsStub,
        createSeededServerFactory({
          "http://127.0.0.1:9931": [
            createMockModel("model-1", { serverUrl: "http://127.0.0.1:9931" }),
          ],
        }),
      );
      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931"),
        configOf("http://127.0.0.1:9931"),
      ]);
      await manager.update(mockPi);

      expect(manager.servers).toHaveLength(1);
      expect(mockPi.registerProvider).toHaveBeenCalledTimes(1);
      expect(await manager.getAllModels()).toHaveLength(1);
    });

    it("should return undefined from getServer for a removed server's model", async () => {
      const manager = new ServerManager(
        settingsStub,
        createSeededServerFactory({
          "http://127.0.0.1:9931": [
            createMockModel("model-1", { serverUrl: "http://127.0.0.1:9931" }),
          ],
        }),
      );
      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931"),
      ]);
      await manager.update(mockPi);

      const live = (await manager.getAllModels())[0];
      expect(manager.getServer(live)).toBe(manager.servers[0]);

      const orphan = createMockModel("orphan", { serverUrl: "http://gone:1" });
      expect(manager.getServer(orphan)).toBeUndefined();
    });
  });

  describe("timeout → skip → retry via /models", () => {
    it("should skip a TIMEOUT server on init, then register it on /models", async () => {
      const server1 = createMockServer({
        options: { baseUrl: "http://127.0.0.1:9931" },
      });
      const server2 = createMockServer({
        options: { baseUrl: "http://127.0.0.1:8081" },
      });

      // Factory: with timeout → null+TIMEOUT for server1; without → server+READY
      const manager = new ServerManager(settingsStub, {
        create: async (_resolver, options, timeout?) => {
          if (options.baseUrl === "http://127.0.0.1:9931") {
            if (timeout !== undefined) {
              return { server: null, status: ServerStatus.TIMEOUT };
            }
            return { server: server1, status: ServerStatus.READY };
          }
          return { server: server2, status: ServerStatus.READY };
        },
      });

      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931"),
        configOf("http://127.0.0.1:8081"),
      ]);

      // Phase 1: initialize with timeout → server1 is skipped
      await manager.update(mockPi, 100);

      expect(mockPi.registerProvider).toHaveBeenCalledTimes(1);
      expect(mockPi.registerProvider).toHaveBeenCalledWith(
        "llama-server=http://127.0.0.1:8081",
        expect.objectContaining({ baseUrl: "http://127.0.0.1:8081/v1" }),
      );
      expect(manager.getWarnings()).toHaveLength(1);

      // Phase 2: /models without timeout → both register
      vi.mocked(mockPi.registerProvider).mockClear();

      await manager.update(mockPi);

      expect(mockPi.registerProvider).toHaveBeenCalledTimes(2);
      expect(mockPi.registerProvider).toHaveBeenCalledWith(
        "llama-server=http://127.0.0.1:9931",
        expect.objectContaining({ baseUrl: "http://127.0.0.1:9931/v1" }),
      );
    });

    it("should skip an UNREACHABLE server on init, then register it on /models", async () => {
      const server1 = createMockServer({
        options: { baseUrl: "http://127.0.0.1:9931" },
      });
      const server2 = createMockServer({
        options: { baseUrl: "http://127.0.0.1:8081" },
      });

      // Factory: with timeout → null+UNREACHABLE for server1; without → server+READY
      const manager = new ServerManager(settingsStub, {
        create: async (_resolver, options, timeout?) => {
          if (options.baseUrl === "http://127.0.0.1:9931") {
            if (timeout !== undefined) {
              return { server: null, status: ServerStatus.UNREACHABLE };
            }
            return { server: server1, status: ServerStatus.READY };
          }
          return { server: server2, status: ServerStatus.READY };
        },
      });

      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931"),
        configOf("http://127.0.0.1:8081"),
      ]);

      // Phase 1: with timeout → server1 is UNREACHABLE, skipped
      await manager.update(mockPi, 100);

      expect(mockPi.registerProvider).toHaveBeenCalledTimes(1);
      expect(mockPi.registerProvider).toHaveBeenCalledWith(
        "llama-server=http://127.0.0.1:8081",
        expect.objectContaining({ baseUrl: "http://127.0.0.1:8081/v1" }),
      );
      expect(manager.getErrors()).toContain(
        "[pi-llama-cpp]\nServer at 'http://127.0.0.1:9931' is unreachable.",
      );
      expect(manager.getWarnings()).toHaveLength(0);

      // Phase 2: /models without timeout → both register
      vi.mocked(mockPi.registerProvider).mockClear();

      await manager.update(mockPi);

      expect(mockPi.registerProvider).toHaveBeenCalledTimes(2);
      expect(mockPi.registerProvider).toHaveBeenCalledWith(
        "llama-server=http://127.0.0.1:9931",
        expect.objectContaining({ baseUrl: "http://127.0.0.1:9931/v1" }),
      );
    });
  });

  describe("registerProvider error handling", () => {
    it("should add the URL to errors when initialize throws a non-auth error", async () => {
      const server = createMockServer({
        options: { baseUrl: "http://127.0.0.1:9931" },
      });
      // Simulate a non-auth error during initialization
      vi.spyOn(server, "initialize").mockRejectedValue(
        new Error("Network error"),
      );

      const manager = new ServerManager(settingsStub, {
        create: async () => {
          return { server, status: ServerStatus.READY };
        },
      });
      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931"),
      ]);

      await manager.update(mockPi);

      expect(mockPi.registerProvider).not.toHaveBeenCalled();
      expect(manager.getErrors()).toContain(
        "[pi-llama-cpp]\nServer at 'http://127.0.0.1:9931' is unreachable.",
      );
    });

    it("should remove a server from the list when registerProvider throws", async () => {
      const server = createMockServer({
        options: { baseUrl: "http://127.0.0.1:9931" },
      });
      // registerProvider calls server.initialize which we'll make throw
      vi.spyOn(server, "initialize").mockRejectedValue(
        new Error("Registration failed"),
      );

      const manager = new ServerManager(settingsStub, {
        create: async () => {
          return { server, status: ServerStatus.READY };
        },
      });
      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931"),
      ]);

      await manager.update(mockPi);

      expect(manager.servers).toHaveLength(0);
      expect(manager.getErrors()).toContain(
        "[pi-llama-cpp]\nServer at 'http://127.0.0.1:9931' is unreachable.",
      );
    });

    it("should still register later servers when one provider registration throws", async () => {
      const badModel = createMockModel("bad-model", {
        toProviderConfig: vi.fn().mockRejectedValue(new Error("boom")),
      });
      const goodModel = createMockModel("good-model", {
        toProviderConfig: vi.fn().mockResolvedValue({ id: "good-model" }),
      });
      const manager = new ServerManager(
        settingsStub,
        createSeededServerFactory({
          "http://127.0.0.1:9931": [badModel],
          "http://127.0.0.1:8081": [goodModel],
        }),
      );
      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931"),
        configOf("http://127.0.0.1:8081"),
      ]);

      await manager.update(mockPi);

      // The good server registered; the bad one was dropped with an error
      expect(manager.servers.map((s) => s.baseUrl)).toEqual([
        "http://127.0.0.1:8081",
      ]);
      expect(mockPi.registerProvider).toHaveBeenCalledTimes(1);
      expect(mockPi.registerProvider).toHaveBeenCalledWith(
        "llama-server=http://127.0.0.1:8081",
        expect.anything(),
      );
      expect(manager.getErrors()).toContain(
        "[pi-llama-cpp]\nServer at 'http://127.0.0.1:9931' is unreachable.",
      );
    });
  });

  describe("invalid-URL warnings", () => {
    it("surfaces settings warnings on the first scan", async () => {
      const manager = new ServerManager(settingsStub, {
        create: async () => ({
          server: null,
          status: ServerStatus.UNREACHABLE,
        }),
      });
      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([]);
      // Warnings pushed by URL parsing during resolveServerConfigs
      vi.mocked(settingsStub.takeWarnings).mockReturnValueOnce([
        "[pi-llama-cpp]\nIgnoring invalid server URL 'nope' (needs http(s)://)",
      ]);

      await manager.update(mockPi);

      expect(manager.getWarnings()).toEqual([
        "[pi-llama-cpp]\nIgnoring invalid server URL 'nope' (needs http(s)://)",
      ]);
    });
  });

  describe("duplicate custom id warning", () => {
    it("should warn and skip the later server when two share a custom id", async () => {
      const mockModel = createMockModel("test-model", {
        toProviderConfig: vi.fn().mockResolvedValue({ id: "test-model" }),
      });
      const manager = new ServerManager(
        settingsStub,
        createSeededServerFactory({
          "http://127.0.0.1:9931": [mockModel],
          "http://127.0.0.1:8081": [mockModel],
        }),
      );
      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931", { customId: "local" }),
        configOf("http://127.0.0.1:8081", { customId: "local" }),
      ]);

      await manager.update(mockPi);

      expect(manager.getWarnings()).toContain(
        "[pi-llama-cpp]\nDuplicate server id 'local' — skipping the later entry",
      );
      // Still deduped: only the first server is registered.
      expect(mockPi.registerProvider).toHaveBeenCalledTimes(1);
      expect(mockPi.registerProvider).toHaveBeenCalledWith(
        "local",
        expect.objectContaining({ baseUrl: "http://127.0.0.1:9931/v1" }),
      );
    });
  });

  describe("UNAUTHORIZED status", () => {
    it("should register an empty-provider and add a warning", async () => {
      const manager = new ServerManager(settingsStub, {
        create: async () => ({
          server: null,
          status: ServerStatus.UNAUTHORIZED,
        }),
      });
      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931"),
      ]);

      await manager.update(mockPi);

      expect(manager.getErrors()).not.toContain(
        "Server at 'http://127.0.0.1:9931' is unreachable.",
      );
      expect(mockPi.registerProvider).toHaveBeenCalledWith(
        "llama-server=http://127.0.0.1:9931",
        expect.objectContaining({
          name: "Llama.cpp (http://127.0.0.1:9931)",
          baseUrl: "http://127.0.0.1:9931/v1",
          models: [],
        }),
      );
      const warnings = manager.getWarnings();
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain("http://127.0.0.1:9931");
    });

    it("should use customId when set", async () => {
      const manager = new ServerManager(settingsStub, {
        create: async () => ({
          server: null,
          status: ServerStatus.UNAUTHORIZED,
        }),
      });
      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931", {
          customId: "my-server",
          customName: "Test",
        }),
      ]);

      await manager.update(mockPi);

      expect(mockPi.registerProvider).toHaveBeenCalledWith(
        "my-server",
        expect.objectContaining({
          name: "Llama.cpp (Test)",
          baseUrl: "http://127.0.0.1:9931/v1",
          models: [],
        }),
      );
    });
  });

  describe("sortBy", () => {
    const sortBy = () => vi.mocked(settingsStub.resolveSortBy);

    it("should return models in API order when sortBy is 'api'", async () => {
      sortBy().mockResolvedValue("api");

      const mockModelA = createMockModel("model-a");
      const mockModelZ = createMockModel("model-z");
      const manager = new ServerManager(
        settingsStub,
        createSeededServerFactory({
          "http://127.0.0.1:9931": [mockModelA, mockModelZ],
        }),
      );
      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931"),
      ]);
      await manager.update(mockPi);

      const allModels = await manager.getAllModels();

      expect(allModels).toHaveLength(2);
      expect(allModels[0]?.id).toBe("model-a");
      expect(allModels[1]?.id).toBe("model-z");
    });

    it("should sort models by ID ascending when sortBy is 'asc'", async () => {
      sortBy().mockResolvedValue("asc");

      const manager = new ServerManager(
        settingsStub,
        createSeededServerFactory({
          "http://127.0.0.1:9931": [
            createMockModel("model-z"),
            createMockModel("model-a"),
          ],
        }),
      );
      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931"),
      ]);
      await manager.update(mockPi);

      const allModels = await manager.getAllModels();

      expect(allModels).toHaveLength(2);
      expect(allModels[0]?.id).toBe("model-a");
      expect(allModels[1]?.id).toBe("model-z");
    });

    it("should sort models by ID descending when sortBy is 'desc'", async () => {
      sortBy().mockResolvedValue("desc");

      const manager = new ServerManager(
        settingsStub,
        createSeededServerFactory({
          "http://127.0.0.1:9931": [
            createMockModel("model-a"),
            createMockModel("model-z"),
          ],
        }),
      );
      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931"),
      ]);
      await manager.update(mockPi);

      const allModels = await manager.getAllModels();

      expect(allModels).toHaveLength(2);
      expect(allModels[0]?.id).toBe("model-z");
      expect(allModels[1]?.id).toBe("model-a");
    });

    it("should sort models by name ascending when sortBy is 'asc-name'", async () => {
      sortBy().mockResolvedValue("asc-name");

      const manager = new ServerManager(
        settingsStub,
        createSeededServerFactory({
          "http://127.0.0.1:9931": [
            createMockModel("zebra", { id: "model-b" }),
            createMockModel("alpha", { id: "model-a" }),
          ],
        }),
      );
      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931"),
      ]);
      await manager.update(mockPi);

      const allModels = await manager.getAllModels();

      expect(allModels).toHaveLength(2);
      expect(allModels[0]?.id).toBe("model-a");
      expect(allModels[1]?.id).toBe("model-b");
    });

    it("should sort models by name descending when sortBy is 'desc-name'", async () => {
      sortBy().mockResolvedValue("desc-name");

      const manager = new ServerManager(
        settingsStub,
        createSeededServerFactory({
          "http://127.0.0.1:9931": [
            createMockModel("alpha", { id: "model-a" }),
            createMockModel("zebra", { id: "model-b" }),
          ],
        }),
      );
      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931"),
      ]);
      await manager.update(mockPi);

      const allModels = await manager.getAllModels();

      expect(allModels).toHaveLength(2);
      expect(allModels[0]?.id).toBe("model-b");
      expect(allModels[1]?.id).toBe("model-a");
    });

    it("should use ID as tiebreaker when names are equal (asc-name)", async () => {
      sortBy().mockResolvedValue("asc-name");

      const manager = new ServerManager(
        settingsStub,
        createSeededServerFactory({
          "http://127.0.0.1:9931": [
            createMockModel("same-name", { id: "model-z" }),
            createMockModel("same-name", { id: "model-a" }),
          ],
        }),
      );
      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931"),
      ]);
      await manager.update(mockPi);

      const allModels = await manager.getAllModels();

      expect(allModels).toHaveLength(2);
      expect(allModels[0]?.id).toBe("model-a");
      expect(allModels[1]?.id).toBe("model-z");
    });

    it("should use ID as tiebreaker when names are equal (desc-name)", async () => {
      sortBy().mockResolvedValue("desc-name");

      const manager = new ServerManager(
        settingsStub,
        createSeededServerFactory({
          "http://127.0.0.1:9931": [
            createMockModel("same-name", { id: "model-a" }),
            createMockModel("same-name", { id: "model-z" }),
          ],
        }),
      );
      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931"),
      ]);
      await manager.update(mockPi);

      const allModels = await manager.getAllModels();

      expect(allModels).toHaveLength(2);
      // Names are equal, tiebreaker is ascending by ID
      expect(allModels[0]?.id).toBe("model-a");
      expect(allModels[1]?.id).toBe("model-z");
    });
  });
});

describe("initialize", () => {
  it("should call update with the resolved server timeout", async () => {
    vi.mocked(settingsStub.resolveTimeouts).mockResolvedValue({
      pollingInterval: 10,
      pollingTimeout: 5000,
      serverTimeout: 3000,
    });
    vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([]);

    const manager = new ServerManager(
      settingsStub,
      createSeededServerFactory({}),
    );
    await manager.initialize(mockPi);

    expect(mockPi.registerProvider).not.toHaveBeenCalled();
    // update was called with the server timeout
    expect(settingsStub.resolveTimeouts).toHaveBeenCalled();
  });

  describe("unregisterStaleProviders", () => {
    it("should disconnect SSE managers for ALL old servers, including ones that survived the scan", async () => {
      const disconnect1 = vi.fn();
      const disconnect2 = vi.fn();

      const server1 = createMockServer({
        options: { baseUrl: "http://127.0.0.1:9931" },
        sse: { disconnect: disconnect1 },
      });
      const server2 = createMockServer({
        options: { baseUrl: "http://127.0.0.1:8081" },
        sse: { disconnect: disconnect2 },
      });

      const manager = new ServerManager(
        settingsStub,
        createSeededServerFactory({
          "http://127.0.0.1:9931": [],
          "http://127.0.0.1:8081": [],
        }),
      );

      // Pre-populate the server list so update() has old servers to tear down
      (manager["serverList"] as Server[]).push(server1, server2);

      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931"),
        configOf("http://127.0.0.1:8081"),
      ]);

      await manager.update(mockPi);

      // Both old servers' SSE managers should be disconnected —
      // even though their provider IDs survived the scan,
      // the Server objects themselves were replaced.
      expect(disconnect1).toHaveBeenCalled();
      expect(disconnect2).toHaveBeenCalled();
    });

    it("should unregister providers for servers that disappeared", async () => {
      const server1 = createMockServer({
        options: { baseUrl: "http://127.0.0.1:9931" },
      });

      const manager = new ServerManager(
        settingsStub,
        createSeededServerFactory({
          "http://127.0.0.1:9931": [],
        }),
      );

      // Pre-populate with a server that will disappear
      (manager["serverList"] as Server[]).push(server1);

      // Config now only has a different server
      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:8081"),
      ]);

      await manager.update(mockPi);

      // The old server's provider should be unregistered (ID disappeared)
      expect(mockPi.unregisterProvider).toHaveBeenCalledWith(
        server1.providerId,
      );
    });

    it("should NOT unregister providers whose IDs survived the scan", async () => {
      const server1 = createMockServer({
        options: { baseUrl: "http://127.0.0.1:9931" },
      });

      const manager = new ServerManager(
        settingsStub,
        createSeededServerFactory({
          "http://127.0.0.1:9931": [],
        }),
      );

      // Pre-populate with a server
      (manager["serverList"] as Server[]).push(server1);

      // Config still has the same server — ID survived
      vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
        configOf("http://127.0.0.1:9931"),
      ]);

      await manager.update(mockPi);

      // Provider should NOT be unregistered when the ID survived
      expect(mockPi.unregisterProvider).not.toHaveBeenCalled();
    });
  });
});
