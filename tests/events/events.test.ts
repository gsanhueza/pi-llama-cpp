import type {
  ExtensionAPI,
  ExtensionContext,
  ProviderStreamEvent,
} from "@earendil-works/pi-coding-agent";
import type { ModelSelectEvent } from "../../src/interfaces/events";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { THINKING_BUDGETS } from "../../src/constants";
import { defaultBaseUrl } from "../constants";
import { ServerStatus } from "../../src/enums/serverStatus";
import { Status } from "../../src/enums/status";
import { EventManager } from "../../src/managers/events";
import { Model } from "../../src/models/model";
import { ServerManager } from "../../src/managers/server";
import { InflightTracker } from "../../src/managers/inflightTracker";
import { CompletionTracker } from "../../src/managers/completionTracker";
import type { Server } from "../../src/servers/server";
import { createMockModel } from "../mocks/model";
import { createMockPi } from "../mocks/context";
import { createMockServer, createTestServer } from "../mocks/server";
import { makeResolverStub, makeSettingsStub } from "../mocks/settings";

/**
 * Injected settings stub (EventManager and — in the live-list test — the
 * real ServerManager). Recreated in `beforeEach` so per-case overrides
 * (budgets, autoload, …) cannot leak between tests.
 */
let settingsStub = makeSettingsStub();
let mockPi = createMockPi();
/** Fresh per test — injected into EventManager, so no singleton reset. */
let inflightTracker = new InflightTracker();
let completionTracker = new CompletionTracker();

/**
 * Builds an EventManager on a ServerManager stub exposing `servers` and
 * `getServer`. (The real ServerManager is exercised in the live-list test
 * below.)
 */
const createStubServerManager = (servers: Server[]): ServerManager =>
  ({
    servers,
    getServer: (model: Model) =>
      servers.find((s) => s.models.some((m) => m.id === model.id)),
    update: vi.fn(async () => {}),
  }) as Partial<ServerManager> as ServerManager;

const createEventManager = (...servers: Server[]) =>
  new EventManager(
    createStubServerManager(servers),
    settingsStub,
    inflightTracker,
    completionTracker,
  );

beforeEach(() => {
  vi.restoreAllMocks();
  inflightTracker = new InflightTracker();
  settingsStub = makeSettingsStub();
  mockPi = createMockPi();
});

const createPayload = (modelId: string) => ({
  model: modelId,
  messages: [{ role: "user", content: "hello" }],
});

const createNonLlamaPayload = () => ({
  model: "gpt-4",
  messages: [{ role: "user", content: "hello" }],
});

/** Build a typed BeforeProviderRequestEvent. */
const createBeforeProviderRequestEvent = (
  payload: Record<string, unknown>,
) => ({
  type: "before_provider_request" as const,
  payload,
});

/** Build a typed ModelSelectEvent. */
const createModelSelectEvent = (
  providerId: string,
  modelId: string,
): ModelSelectEvent =>
  ({
    type: "model_select",
    model: { provider: providerId, id: modelId },
    previousModel: undefined,
    source: "set",
  }) as Partial<ModelSelectEvent> as ModelSelectEvent;

const createMockCtx = (thinkingLevel?: ThinkingLevel): ExtensionContext =>
  ({
    thinkingLevel,
    hasUI: true,
    ui: {
      notify: vi.fn(),
      setStatus: vi.fn(),
      confirm: vi.fn().mockResolvedValue(false),
    },
  }) as unknown as ExtensionContext;

describe("EventManager.onBeforeProviderRequest", () => {
  describe("normal usage — each thinking level", () => {
    it.each([
      {
        level: "off",
        expected: { chat_template_kwargs: { enable_thinking: false } },
      },
      { level: "minimal", expected: { thinking_budget_tokens: 1024 } },
      { level: "low", expected: { thinking_budget_tokens: 2048 } },
      { level: "medium", expected: { thinking_budget_tokens: 8192 } },
      { level: "high", expected: { thinking_budget_tokens: 16384 } },
      { level: "xhigh", expected: { thinking_budget_tokens: 32768 } },
      { level: "max", expected: {} },
    ])(
      'level "$level" should return $expected',
      async ({ level, expected }) => {
        vi.mocked(settingsStub.resolveThinkingLevel).mockReturnValue(
          level as ModelThinkingLevel,
        );

        const server = createMockServer({
          models: ["model-a"].map((id) => createMockModel(id)),
        });
        const eventManager = createEventManager(server);

        const ctx = createMockCtx(level as ThinkingLevel);
        const result = (await eventManager.onBeforeProviderRequest(
          createBeforeProviderRequestEvent(createPayload("model-a")),
          ctx,
          mockPi,
        )) as Record<string, unknown>;

        expect(result.model).toBe("model-a");
        expect(result).toMatchObject(expected);

        // reasoning_effort is always present (except for "off")
        if (level !== "off") {
          expect(result.reasoning_effort).toBe(level);
        }
      },
    );

    it("should not send reasoning_control or reasoning_effort for non-reasoning models", async () => {
      vi.mocked(settingsStub.resolveThinkingLevel).mockReturnValue("high");

      const server = createMockServer({
        models: ["model-a"].map((id) =>
          createMockModel(id, { reasoning: false }),
        ),
      });
      const eventManager = createEventManager(server);

      const ctx = createMockCtx("high");
      const result = (await eventManager.onBeforeProviderRequest(
        createBeforeProviderRequestEvent(createPayload("model-a")),
        ctx,
        mockPi,
      )) as Record<string, unknown>;

      expect(result.reasoning_control).toBeUndefined();
      expect(result.reasoning_effort).toBeUndefined();
    });

    it("should preserve original payload fields alongside new ones", async () => {
      vi.mocked(settingsStub.resolveThinkingLevel).mockReturnValue("low");

      const server = createMockServer({
        models: ["model-b"].map((id) => createMockModel(id)),
      });
      const eventManager = createEventManager(server);

      const ctx = createMockCtx("low");
      const result = (await eventManager.onBeforeProviderRequest(
        createBeforeProviderRequestEvent({
          model: "model-b",
          messages: [{ role: "user", content: "test" }],
          temperature: 0.7,
        }),
        ctx,
        mockPi,
      )) as Record<string, unknown>;

      expect(result.messages).toEqual([{ role: "user", content: "test" }]);
      expect(result.temperature).toBe(0.7);
      expect(result.thinking_budget_tokens).toBe(THINKING_BUDGETS.low);
    });

    it("should clamp the requested level to the model's supported levels", async () => {
      vi.mocked(settingsStub.resolveThinkingLevel).mockReturnValue("medium");

      const server = createMockServer({
        models: ["model-a"].map((id) =>
          createMockModel(id, {
            clampThinkingLevel: vi
              .fn()
              .mockResolvedValue("high" as ModelThinkingLevel),
          }),
        ),
      });
      const eventManager = createEventManager(server);

      const ctx = createMockCtx("medium");
      const result = (await eventManager.onBeforeProviderRequest(
        createBeforeProviderRequestEvent(createPayload("model-a")),
        ctx,
        mockPi,
      )) as Record<string, unknown>;

      expect(result.reasoning_effort).toBe("high");
      expect(result.thinking_budget_tokens).toBe(THINKING_BUDGETS.high);
    });
  });

  describe("clamped level notification", () => {
    /** Clamps medium→high and low→xhigh; other levels pass through. */
    const clampMap: Partial<Record<ModelThinkingLevel, ModelThinkingLevel>> = {
      medium: "high",
      low: "xhigh",
    };

    const createClampingServer = () =>
      createMockServer({
        models: ["model-a"].map((id) =>
          createMockModel(id, {
            clampThinkingLevel: vi.fn(
              async (level: ModelThinkingLevel) => clampMap[level] ?? level,
            ),
          }),
        ),
      });

    const callWithLevel = async (
      eventManager: EventManager,
      level: ThinkingLevel,
    ) => {
      const ctx = createMockCtx(level);
      await eventManager.onBeforeProviderRequest(
        createBeforeProviderRequestEvent(createPayload("model-a")),
        ctx,
        mockPi,
      );
      return ctx;
    };

    it("notifies once per model + level pair", async () => {
      const eventManager = createEventManager(createClampingServer());

      const first = await callWithLevel(eventManager, "medium");
      expect(vi.mocked(first.ui.notify)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(first.ui.notify)).toHaveBeenCalledWith(
        expect.stringContaining(`"medium" is not supported by 'model-a'`),
        "info",
      );

      // Same pair again — deduped.
      const second = await callWithLevel(eventManager, "medium");
      expect(vi.mocked(second.ui.notify)).not.toHaveBeenCalled();

      // Different pair — notifies again.
      const third = await callWithLevel(eventManager, "low");
      expect(vi.mocked(third.ui.notify)).toHaveBeenCalledTimes(1);
    });

    it("does not notify when the requested level is supported", async () => {
      const eventManager = createEventManager(createClampingServer());

      const ctx = await callWithLevel(eventManager, "high");
      expect(vi.mocked(ctx.ui.notify)).not.toHaveBeenCalled();
    });
  });

  describe("non-llama.cpp models", () => {
    it("should return the payload unchanged for unknown models", async () => {
      const server = createMockServer({
        models: ["model-a"].map((id) => createMockModel(id)),
      });
      const eventManager = createEventManager(server);

      const ctx = createMockCtx();
      const result = await eventManager.onBeforeProviderRequest(
        createBeforeProviderRequestEvent(createNonLlamaPayload()),
        ctx,
        mockPi,
      );

      expect(result).toEqual(createNonLlamaPayload());
    });
  });

  describe("missing model in payload", () => {
    it("should return the payload unchanged when model is absent", async () => {
      const server = createMockServer({
        models: ["model-a"].map((id) => createMockModel(id)),
      });
      const eventManager = createEventManager(server);

      const ctx = createMockCtx();
      const result = await eventManager.onBeforeProviderRequest(
        createBeforeProviderRequestEvent({ messages: [] }),
        ctx,
        mockPi,
      );

      expect(result).toEqual({ messages: [] });
    });
  });

  describe("user-defined budget overrides", () => {
    it("should use user-defined budgets instead of defaults", async () => {
      vi.mocked(settingsStub.resolveThinkingLevel).mockReturnValue("low");
      vi.mocked(settingsStub.resolveThinkingBudgets).mockReturnValue({
        ...THINKING_BUDGETS,
        low: 4096,
      });

      const server = createMockServer({
        models: ["model-a"].map((id) => createMockModel(id)),
      });
      const eventManager = createEventManager(server);

      const ctx = createMockCtx("low");
      const result = (await eventManager.onBeforeProviderRequest(
        createBeforeProviderRequestEvent(createPayload("model-a")),
        ctx,
        mockPi,
      )) as Record<string, unknown>;

      expect(result.thinking_budget_tokens).toBe(4096);
    });

    it("should merge user budgets with defaults (partial override)", async () => {
      vi.mocked(settingsStub.resolveThinkingLevel).mockReturnValue("medium");
      vi.mocked(settingsStub.resolveThinkingBudgets).mockReturnValue({
        ...THINKING_BUDGETS,
        low: 4096,
      });

      const server = createMockServer({
        models: ["model-a"].map((id) => createMockModel(id)),
      });
      const eventManager = createEventManager(server);

      const ctx = createMockCtx("medium");
      const result = (await eventManager.onBeforeProviderRequest(
        createBeforeProviderRequestEvent(createPayload("model-a")),
        ctx,
        mockPi,
      )) as Record<string, unknown>;

      // medium uses default since user only overrode low
      expect(result.thinking_budget_tokens).toBe(THINKING_BUDGETS.medium);
    });
  });

  // ─── Edge cases ─────────────────────────────────────────────────────

  describe("edge cases", () => {
    it("should ignore invalid keys in user budgets (they are silently dropped)", async () => {
      vi.mocked(settingsStub.resolveThinkingLevel).mockReturnValue("medium");
      vi.mocked(settingsStub.resolveThinkingBudgets).mockReturnValue({
        ...THINKING_BUDGETS,
        foo: 999,
        bar: 123,
      } as Record<string, number>);

      const server = createMockServer({
        models: ["model-a"].map((id) => createMockModel(id)),
      });
      const eventManager = createEventManager(server);

      const ctx = createMockCtx("medium");
      const result = (await eventManager.onBeforeProviderRequest(
        createBeforeProviderRequestEvent(createPayload("model-a")),
        ctx,
        mockPi,
      )) as Record<string, unknown>;

      // Should fall back to default since "medium" is not in user budgets
      expect(result.thinking_budget_tokens).toBe(THINKING_BUDGETS.medium);
    });

    it("should not allow overriding 'off' — thinking stays disabled", async () => {
      vi.mocked(settingsStub.resolveThinkingLevel).mockReturnValue("off");
      vi.mocked(settingsStub.resolveThinkingBudgets).mockReturnValue({
        ...THINKING_BUDGETS,
        off: 99999,
      });

      const server = createMockServer({
        models: ["model-a"].map((id) => createMockModel(id)),
      });
      const eventManager = createEventManager(server);

      const ctx = createMockCtx("off");
      const result = (await eventManager.onBeforeProviderRequest(
        createBeforeProviderRequestEvent(createPayload("model-a")),
        ctx,
        mockPi,
      )) as Record<string, unknown>;

      expect(result).toMatchObject({
        chat_template_kwargs: { enable_thinking: false },
      });
      expect(result).not.toHaveProperty("thinking_budget_tokens");
    });

    it("should not inject budget for 'max' — unlimited reasoning", async () => {
      vi.mocked(settingsStub.resolveThinkingLevel).mockReturnValue("max");
      vi.mocked(settingsStub.resolveThinkingBudgets).mockReturnValue({
        ...THINKING_BUDGETS,
        max: -1,
      });

      const server = createMockServer({
        models: ["model-a"].map((id) => createMockModel(id)),
      });
      const eventManager = createEventManager(server);

      const ctx = createMockCtx("max");
      const result = (await eventManager.onBeforeProviderRequest(
        createBeforeProviderRequestEvent(createPayload("model-a")),
        ctx,
        mockPi,
      )) as Record<string, unknown>;

      expect(result).toEqual({
        ...createPayload("model-a"),
        reasoning_control: true,
        thinking_budget_tokens: -1,
        reasoning_effort: "max",
      });
    });

    it("should handle empty user budgets gracefully", async () => {
      vi.mocked(settingsStub.resolveThinkingLevel).mockReturnValue("high");
      // No user overrides — the resolver returns the default budget table
      vi.mocked(settingsStub.resolveThinkingBudgets).mockReturnValue({
        ...THINKING_BUDGETS,
      });

      const server = createMockServer({
        models: ["model-a"].map((id) => createMockModel(id)),
      });
      const eventManager = createEventManager(server);

      const ctx = createMockCtx("high");
      const result = (await eventManager.onBeforeProviderRequest(
        createBeforeProviderRequestEvent(createPayload("model-a")),
        ctx,
        mockPi,
      )) as Record<string, unknown>;

      expect(result.thinking_budget_tokens).toBe(THINKING_BUDGETS.high);
    });
  });
});

describe("EventManager.onModelSelect", () => {
  beforeEach(() => {
    vi.mocked(settingsStub.resolveReactToModelSelect).mockResolvedValue(true);
  });

  it("should load the model when reactToModelSelect is true", async () => {
    const server = createMockServer({
      models: ["model-a"].map((id) => createMockModel(id)),
    });
    const eventManager = createEventManager(server);
    const ctx = createMockCtx();

    const event = createModelSelectEvent(server.providerId, "model-a");

    await eventManager.onModelSelect(event, ctx, mockPi);

    // Fire-and-forget: the feedback loop starts asynchronously
    await vi.waitFor(() =>
      expect(ctx.ui.notify).toHaveBeenCalledWith(
        "Loading model-a... (0s elapsed)",
        "info",
      ),
    );
  });

  it("should return early when reactToModelSelect is false", async () => {
    vi.mocked(settingsStub.resolveReactToModelSelect).mockResolvedValue(false);

    const server = createMockServer({
      models: ["model-a"].map((id) => createMockModel(id)),
    });
    const eventManager = createEventManager(server);
    const ctx = createMockCtx();

    const event = createModelSelectEvent(server.providerId, "model-a");

    await eventManager.onModelSelect(event, ctx, mockPi);

    expect(ctx.ui.notify).not.toHaveBeenCalled();
  });

  it("should return early when the model is not found in the server", async () => {
    const server = createMockServer({
      models: ["model-a"].map((id) => createMockModel(id)),
    });
    const eventManager = createEventManager(server);
    const ctx = createMockCtx();

    const event = createModelSelectEvent(server.providerId, "model-z");

    await eventManager.onModelSelect(event, ctx, mockPi);

    expect(ctx.ui.notify).not.toHaveBeenCalled();
  });

  it("should not block on the load (fire-and-forget)", async () => {
    // A load that never finishes: onModelSelect must still resolve
    const server = createMockServer({
      models: [
        createMockModel("model-a", {
          load: vi.fn().mockReturnValue(new Promise(() => {})),
        }),
      ],
    });
    const eventManager = createEventManager(server);
    const ctx = createMockCtx();

    const event = createModelSelectEvent(server.providerId, "model-a");

    await eventManager.onModelSelect(event, ctx, mockPi);

    // The feedback loop started even though the load is still pending;
    // onModelSelect itself already resolved (fire-and-forget)
    await vi.waitFor(() =>
      expect(ctx.ui.notify).toHaveBeenCalledWith(
        "Loading model-a... (0s elapsed)",
        "info",
      ),
    );
  });
});

describe("EventManager.autoLoadIfNeeded (via onBeforeProviderRequest)", () => {
  it("should load the model when autoloadOnMessage is true and model is UNLOADED", async () => {
    vi.mocked(settingsStub.resolveAutoloadOnMessage).mockResolvedValue(true);

    const server = createTestServer(defaultBaseUrl(), [
      createMockModel("model-a", {
        getStatus: vi.fn().mockResolvedValue(Status.UNLOADED),
        load: vi.fn().mockResolvedValue(undefined),
      }),
    ]);
    const eventManager = createEventManager(server);
    const ctx = createMockCtx();

    await eventManager.onBeforeProviderRequest(
      createBeforeProviderRequestEvent(createPayload("model-a")),
      ctx,
      mockPi,
    );

    expect(server.models[0].load).toHaveBeenCalled();
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      "Loading model-a... (0s elapsed)",
      "info",
    );
  });

  it("should auto-load the copy on the request's provider, not the first ID match", async () => {
    vi.mocked(settingsStub.resolveAutoloadOnMessage).mockResolvedValue(true);

    // Same model ID on two servers — the request targets provider-b.
    const serverA = createTestServer("http://server-a:8080", [
      createMockModel("model-a", {
        serverId: "provider-a",
        getStatus: vi.fn().mockResolvedValue(Status.UNLOADED),
        load: vi.fn().mockResolvedValue(undefined),
      }),
    ]);
    const serverB = createTestServer("http://server-b:8080", [
      createMockModel("model-a", {
        serverId: "provider-b",
        getStatus: vi.fn().mockResolvedValue(Status.UNLOADED),
        load: vi.fn().mockResolvedValue(undefined),
      }),
    ]);
    const eventManager = createEventManager(serverA, serverB);
    const ctx = {
      ...createMockCtx(),
      model: { provider: "provider-b" },
    } as unknown as ExtensionContext;

    await eventManager.onBeforeProviderRequest(
      createBeforeProviderRequestEvent(createPayload("model-a")),
      ctx,
      mockPi,
    );

    expect(serverB.models[0].load).toHaveBeenCalled();
    expect(serverA.models[0].load).not.toHaveBeenCalled();
  });

  it("should not load the model when autoloadOnMessage is false", async () => {
    vi.mocked(settingsStub.resolveAutoloadOnMessage).mockResolvedValue(false);

    const server = createTestServer(defaultBaseUrl(), [
      createMockModel("model-a", {
        getStatus: vi.fn().mockResolvedValue(Status.UNLOADED),
        load: vi.fn().mockResolvedValue(undefined),
      }),
    ]);
    const eventManager = createEventManager(server);
    const ctx = createMockCtx();

    await eventManager.onBeforeProviderRequest(
      createBeforeProviderRequestEvent(createPayload("model-a")),
      ctx,
      mockPi,
    );

    expect(server.models[0].load).not.toHaveBeenCalled();
  });

  it("should not load the model when model is already LOADED", async () => {
    vi.mocked(settingsStub.resolveAutoloadOnMessage).mockResolvedValue(true);

    const server = createTestServer(defaultBaseUrl(), [
      createMockModel("model-a", {
        getStatus: vi.fn().mockResolvedValue(Status.LOADED),
        load: vi.fn().mockResolvedValue(undefined),
      }),
    ]);
    const eventManager = createEventManager(server);
    const ctx = createMockCtx();

    await eventManager.onBeforeProviderRequest(
      createBeforeProviderRequestEvent(createPayload("model-a")),
      ctx,
      mockPi,
    );

    expect(server.models[0].load).not.toHaveBeenCalled();
  });

  it("should not load the model when model is SLEEPING", async () => {
    vi.mocked(settingsStub.resolveAutoloadOnMessage).mockResolvedValue(true);

    const server = createTestServer(defaultBaseUrl(), [
      createMockModel("model-a", {
        getStatus: vi.fn().mockResolvedValue(Status.SLEEPING),
        load: vi.fn().mockResolvedValue(undefined),
      }),
    ]);
    const eventManager = createEventManager(server);
    const ctx = createMockCtx();

    await eventManager.onBeforeProviderRequest(
      createBeforeProviderRequestEvent(createPayload("model-a")),
      ctx,
      mockPi,
    );

    expect(server.models[0].load).not.toHaveBeenCalled();
  });
});

describe("EventManager.loadWithFeedback with SSE", () => {
  it("should subscribe to SSE progress when the server supports it", async () => {
    vi.mocked(settingsStub.resolveAutoloadOnMessage).mockResolvedValue(true);
    vi.mocked(settingsStub.resolveEnableSSE).mockResolvedValue(true);

    const server = createTestServer(defaultBaseUrl(), [
      createMockModel("model-a", {
        getStatus: vi.fn().mockResolvedValue(Status.UNLOADED),
        load: vi.fn().mockResolvedValue(undefined),
      }),
    ]);
    // Make probeSSE return true so the SSE path is taken
    vi.spyOn(server.sse!, "probeSSE").mockResolvedValue(true);

    const eventManager = createEventManager(server);
    const ctx = createMockCtx();

    await eventManager.onBeforeProviderRequest(
      createBeforeProviderRequestEvent(createPayload("model-a")),
      ctx,
      mockPi,
    );

    // loadWithFeedback fires immediately with the loading notification
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      "Loading model-a... (0s elapsed)",
      "info",
    );
  });
});

describe("EventManager.loadWithFeedback", () => {
  it("should call pi.setModel when the model is found in the registry", async () => {
    vi.mocked(settingsStub.resolveAutoloadOnMessage).mockResolvedValue(true);

    const server = createTestServer(defaultBaseUrl(), [
      createMockModel("model-a", {
        getStatus: vi.fn().mockResolvedValue(Status.UNLOADED),
        load: vi.fn().mockResolvedValue(undefined),
      }),
    ]);
    const eventManager = createEventManager(server);

    // Build a context with a modelRegistry that finds the model
    const findModel = { id: "pi-model-id" };
    const ctx = {
      ui: { notify: vi.fn(), setStatus: vi.fn() },
      modelRegistry: { find: vi.fn().mockReturnValue(findModel) },
    } as unknown as ExtensionContext;

    await eventManager.loadWithFeedback(server.models[0], ctx, mockPi);

    expect(ctx.modelRegistry.find).toHaveBeenCalledWith(
      server.models[0].serverId,
      "model-a",
    );
    expect(mockPi.setModel).toHaveBeenCalledWith(findModel);
  });
});

describe("EventManager.onSessionBeforeSwitch", () => {
  it("should ask the user to confirm when a session changes during an in-flight load", async () => {
    const server = createTestServer(defaultBaseUrl(), [
      createMockModel("model-a", {
        load: vi.fn().mockResolvedValue(undefined),
      }),
    ]);
    const eventManager = createEventManager(server);

    // Simulate an inflight model
    inflightTracker.add(server.models[0]);

    const ctx = createMockCtx();
    await eventManager.onSessionBeforeSwitch(ctx);

    expect(ctx.ui.confirm).toHaveBeenCalledWith(
      expect.stringContaining("[pi-llama-cpp]"),
      "Switch anyway?",
    );
    expect(ctx.ui.confirm).toHaveBeenCalledWith(
      expect.stringContaining("Session change detected"),
      "Switch anyway?",
    );
  });

  it("should cancel the switch when the user declines", async () => {
    const server = createTestServer(defaultBaseUrl(), [
      createMockModel("model-a"),
    ]);
    const eventManager = createEventManager(server);
    inflightTracker.add(server.models[0]);

    const ctx = createMockCtx(); // confirm resolves false by default

    expect(await eventManager.onSessionBeforeSwitch(ctx)).toEqual({
      cancel: true,
    });
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("Switch cancelled"),
      "warning",
    );
  });

  it("should proceed and stop load feedback when the user confirms", async () => {
    vi.useFakeTimers();
    try {
      const server = createTestServer(defaultBaseUrl(), [
        createMockModel("model-a"),
      ]);
      const eventManager = createEventManager(server);
      inflightTracker.add(server.models[0]);

      const ctx = createMockCtx();
      vi.mocked(ctx.ui.confirm).mockResolvedValue(true);

      expect(await eventManager.onSessionBeforeSwitch(ctx)).toBeUndefined();
      expect(ctx.ui.notify).not.toHaveBeenCalled();

      // Feedback from an in-flight load must be silenced by the switch:
      // start a load after a previous one registered cleanups, stop it via
      // the switch path, and check the heartbeat is dead.
      const slowServer = createTestServer(defaultBaseUrl(), [
        createMockModel("model-b", {
          load: vi.fn().mockImplementation(() => new Promise(() => {})),
        }),
      ]);
      void eventManager.loadWithFeedback(slowServer.models[0], ctx, mockPi);
      await vi.advanceTimersByTimeAsync(10);
      await eventManager.onSessionBeforeSwitch(ctx);
      const notify = ctx.ui.notify as ReturnType<typeof vi.fn>;
      const callsAfterSwitch = notify.mock.calls.length;
      await vi.advanceTimersByTimeAsync(60000);
      expect(notify.mock.calls.length).toBe(callsAfterSwitch);
    } finally {
      vi.useRealTimers();
    }
  });

  it("should not block headless runs (no UI)", async () => {
    const server = createTestServer(defaultBaseUrl(), [
      createMockModel("model-a"),
    ]);
    const eventManager = createEventManager(server);
    inflightTracker.add(server.models[0]);

    const ctx = createMockCtx();
    (ctx as { hasUI: boolean }).hasUI = false;

    expect(await eventManager.onSessionBeforeSwitch(ctx)).toBeUndefined();
    expect(ctx.ui.confirm).not.toHaveBeenCalled();
  });

  it("should do nothing when there is no inflight model", async () => {
    const server = createTestServer(defaultBaseUrl(), [
      createMockModel("model-a"),
    ]);
    const eventManager = createEventManager(server);
    const ctx = createMockCtx();

    await eventManager.onSessionBeforeSwitch(ctx);

    expect(ctx.ui.confirm).not.toHaveBeenCalled();
  });

  it("should keep guarding while other batch models are still loading", async () => {
    // Mirrors /models reload: both models pre-added, loads run concurrently.
    vi.mocked(settingsStub.resolveEnableSSE).mockResolvedValue(false);
    const done = createMockModel("model-done", {
      load: vi.fn().mockResolvedValue(undefined),
    });
    const pending = createMockModel("model-pending", {
      load: vi.fn().mockImplementation(() => new Promise(() => {})),
    });
    const server = createTestServer(defaultBaseUrl(), [done, pending]);
    const eventManager = createEventManager(server);
    inflightTracker.add(done);
    inflightTracker.add(pending);

    const ctx = createMockCtx();
    await eventManager.loadWithFeedback(done, ctx, mockPi);
    void eventManager.loadWithFeedback(pending, ctx, mockPi);

    // The finished load must not clear the pending one from the set.
    expect(inflightTracker.inflightModels.has(pending)).toBe(true);
    expect((await eventManager.onSessionBeforeSwitch(ctx))?.cancel).toBe(true);
    expect(ctx.ui.confirm).toHaveBeenCalledWith(
      expect.stringContaining("model-pending"),
      "Switch anyway?",
    );
  });
});

describe("EventManager with a live ServerManager", () => {
  it("should observe servers added after construction", async () => {
    // Models are seeded into manager-built Servers via the server factory,
    // mirroring what a real `Server.initialize()` fetch would produce.
    vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
      { baseUrl: "http://127.0.0.1:9931" },
    ]);
    const serverManager = new ServerManager(settingsStub, {
      create: async (_resolver, options) => {
        const server = createMockServer({
          options: { baseUrl: options.baseUrl },
          models:
            options.baseUrl === "http://127.0.0.1:8081"
              ? [createMockModel("model-b", { serverUrl: options.baseUrl })]
              : [createMockModel("model-a", { serverUrl: options.baseUrl })],
        });
        return { server, status: ServerStatus.READY };
      },
    });
    const mockPi: ExtensionAPI = {
      registerProvider: vi.fn(),
      unregisterProvider: vi.fn(),
    } as Partial<ExtensionAPI> as ExtensionAPI;
    await serverManager.update(mockPi);

    const eventManager = new EventManager(
      serverManager,
      settingsStub,
      inflightTracker,
      completionTracker,
    );

    // Second scan adds the 8081 server — no manager re-construction
    vi.mocked(settingsStub.resolveServerConfigs).mockResolvedValue([
      { baseUrl: "http://127.0.0.1:9931" },
      { baseUrl: "http://127.0.0.1:8081" },
    ]);
    await serverManager.update(mockPi);

    // onBeforeProviderRequest sees the new server's models
    const ctx = createMockCtx("medium");
    const result = (await eventManager.onBeforeProviderRequest(
      createBeforeProviderRequestEvent(createPayload("model-b")),
      ctx,
      mockPi,
    )) as Record<string, unknown>;
    expect(result.thinking_budget_tokens).toBe(THINKING_BUDGETS.medium);

    // onModelSelect sees the new server's models too
    vi.mocked(settingsStub.resolveReactToModelSelect).mockResolvedValue(true);
    const selectCtx = createMockCtx();
    await eventManager.onModelSelect(
      createModelSelectEvent("llama-server=http://127.0.0.1:8081", "model-b"),
      selectCtx,
      mockPi,
    );
    await vi.waitFor(() =>
      expect(selectCtx.ui.notify).toHaveBeenCalledWith(
        "Loading model-b... (0s elapsed)",
        "info",
      ),
    );
  });
});

describe("loadWithFeedback SSE progress with stage", () => {
  it("should include the stage in the progress notification", async () => {
    vi.mocked(settingsStub.resolveAutoloadOnMessage).mockResolvedValue(true);
    vi.mocked(settingsStub.resolveEnableSSE).mockResolvedValue(true);

    const server = createTestServer(defaultBaseUrl(), [
      createMockModel("model-b", {
        getStatus: vi.fn().mockResolvedValue(Status.UNLOADED),
        load: vi.fn().mockResolvedValue(undefined),
      }),
    ]);
    vi.spyOn(server.sse!, "probeSSE").mockResolvedValue(true);
    vi.spyOn(server.sse!, "subscribeToProgress").mockImplementation(
      (_modelId, callback) => {
        callback(50, "text_model");
        return () => {};
      },
    );

    const eventManager = createEventManager(server);
    const ctx = createMockCtx();

    await eventManager.onBeforeProviderRequest(
      createBeforeProviderRequestEvent(createPayload("model-b")),
      ctx,
      mockPi,
    );

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      "Loading model-b... [50% (text_model)]",
      "info",
    );
  });

  it("should stop the heartbeat after the first progress event", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(settingsStub.resolveAutoloadOnMessage).mockResolvedValue(true);
      vi.mocked(settingsStub.resolveEnableSSE).mockResolvedValue(true);
      vi.mocked(settingsStub.resolvePollingInterval).mockResolvedValue(500);

      const server = createTestServer(defaultBaseUrl(), [
        createMockModel("model-b", {
          getStatus: vi.fn().mockResolvedValue(Status.UNLOADED),
          // Delayed so the heartbeat ticks while the load is in flight
          load: vi
            .fn()
            .mockImplementation(() => new Promise((r) => setTimeout(r, 3000))),
        }),
      ]);
      vi.spyOn(server.sse!, "probeSSE").mockResolvedValue(true);
      let progressCallback:
        | ((percentage: number, stage: string) => void)
        | null = null;
      vi.spyOn(server.sse!, "subscribeToProgress").mockImplementation(
        (_modelId, callback) => {
          progressCallback = callback;
          return () => {};
        },
      );

      const eventManager = createEventManager(server);
      const ctx = createMockCtx();

      const run = eventManager.onBeforeProviderRequest(
        createBeforeProviderRequestEvent(createPayload("model-b")),
        ctx,
        mockPi,
      );

      // Load takes 3000ms; heartbeat ticks during it
      await vi.advanceTimersByTimeAsync(1000);
      expect(ctx.ui.notify).toHaveBeenCalledWith(
        "Loading model-b... (1s elapsed)",
        "info",
      );

      // Fire one progress event mid-load, then advance again: the heartbeat
      // must be dead — percentages take over, no elapsed-time messages.
      const callsBeforeProgress = (ctx.ui.notify as ReturnType<typeof vi.fn>)
        .mock.calls.length;
      progressCallback!(50, "text_model");
      await vi.advanceTimersByTimeAsync(2000);
      const notify = ctx.ui.notify as ReturnType<typeof vi.fn>;
      expect(notify).toHaveBeenCalledWith(
        "Loading model-b... [50% (text_model)]",
        "info",
      );
      expect(
        notify.mock.calls
          .slice(callsBeforeProgress)
          .some((args) => String(args[0]).includes("elapsed")),
      ).toBe(false);

      await run;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("loadWithFeedback model failure", () => {
  it("should not show error when load() succeeds even if status is FAILED", async () => {
    vi.mocked(settingsStub.resolveAutoloadOnMessage).mockResolvedValue(true);
    vi.mocked(settingsStub.resolveEnableSSE).mockResolvedValue(false);

    const server = createTestServer(defaultBaseUrl(), [
      createMockModel("model-c", {
        getStatus: vi
          .fn()
          .mockResolvedValueOnce(Status.UNLOADED)
          .mockResolvedValueOnce(Status.FAILED),
        load: vi.fn().mockResolvedValue(undefined),
      }),
    ]);

    const eventManager = createEventManager(server);
    const ctx = createMockCtx();

    await eventManager.onBeforeProviderRequest(
      createBeforeProviderRequestEvent(createPayload("model-c")),
      ctx,
      mockPi,
    );

    // load() succeeded, so no error notification — the redundant status
    // check was removed to avoid false failures after a successful load.
    expect(ctx.ui.notify).toHaveBeenCalledWith("Model model-c ready", "info");
  });
});

describe("loadWithFeedback session shutdown mid-load", () => {
  const setupSlowLoad = async () => {
    vi.mocked(settingsStub.resolveAutoloadOnMessage).mockResolvedValue(true);
    vi.mocked(settingsStub.resolveEnableSSE).mockResolvedValue(false);

    const server = createTestServer(defaultBaseUrl(), [
      createMockModel("model-a", {
        getStatus: vi.fn().mockResolvedValue(Status.UNLOADED),
        // Load never resolves within the test — shutdown happens first
        load: vi.fn().mockImplementation(() => new Promise(() => {})),
      }),
    ]);
    const eventManager = createEventManager(server);
    const ctx = createMockCtx();

    // Start the load (do not await: it never finishes)
    void eventManager.onBeforeProviderRequest(
      createBeforeProviderRequestEvent(createPayload("model-a")),
      ctx,
      mockPi,
    );

    return { eventManager, ctx };
  };

  it("should stop the heartbeat after session shutdown", async () => {
    vi.useFakeTimers();
    try {
      const { eventManager, ctx } = await setupSlowLoad();

      await vi.advanceTimersByTimeAsync(50);
      expect(ctx.ui.notify).toHaveBeenCalledWith(
        "Loading model-a... (0s elapsed)",
        "info",
      );

      // Simulate a session switch with the load still in flight
      eventManager.onSessionShutdown();
      await vi.advanceTimersByTimeAsync(60000);

      // No heartbeat tick after shutdown: a stale-ctx notify here would
      // crash the real process (uncaught error in a timer callback).
      expect(ctx.ui.notify).not.toHaveBeenCalledWith(
        "Loading model-a... (1s elapsed)",
        "info",
      );
      expect(ctx.ui.notify).not.toHaveBeenCalledWith(
        expect.stringMatching(/([2-9]|[1-6][0-9])s elapsed/),
        "info",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("should not notify or rescan when the load settles after shutdown", async () => {
    let releaseLoad: (() => void) | null = null;
    vi.mocked(settingsStub.resolveAutoloadOnMessage).mockResolvedValue(true);
    vi.mocked(settingsStub.resolveEnableSSE).mockResolvedValue(false);

    const server = createTestServer(defaultBaseUrl(), [
      createMockModel("model-a", {
        getStatus: vi.fn().mockResolvedValue(Status.UNLOADED),
        load: vi
          .fn()
          .mockImplementation(
            () => new Promise<void>((r) => (releaseLoad = r)),
          ),
      }),
    ]);
    const eventManager = createEventManager(server);
    const ctx = createMockCtx();

    const run = eventManager.onBeforeProviderRequest(
      createBeforeProviderRequestEvent(createPayload("model-a")),
      ctx,
      mockPi,
    );

    // Let the load actually start before shutting down
    await vi.waitFor(() => expect(releaseLoad).not.toBeNull());
    eventManager.onSessionShutdown();
    releaseLoad!();
    await run;

    // Post-load continuation (ready notice, setModel, rescan, status clear)
    // must be skipped: every one of those would touch the stale ctx/pi.
    expect(ctx.ui.notify).not.toHaveBeenCalledWith(
      "Model model-a ready",
      "info",
    );
    expect(mockPi.setModel).not.toHaveBeenCalled();
  });
});

describe("EventManager.reloadModel stale ctx", () => {
  it("should not crash when ctx goes stale after the unload starts", async () => {
    const server = createTestServer(defaultBaseUrl(), [
      createMockModel("model-a", {
        unload: vi.fn().mockResolvedValue(undefined),
      }),
    ]);
    let stale = false;
    const ctx = {
      get ui() {
        if (stale) throw new Error("This extension ctx is stale");
        return { notify: vi.fn() };
      },
    } as unknown as ExtensionContext;
    const serverManager = {
      servers: [server],
      getServer: (model: Model) =>
        server.models.some((m) => m.id === model.id) ? server : undefined,
      update: vi.fn(async () => {}),
    } as Partial<ServerManager> as ServerManager;
    const eventManager = new EventManager(
      serverManager,
      settingsStub,
      inflightTracker,
      completionTracker,
    );

    const run = eventManager.reloadModel(server.models[0], ctx, mockPi);
    stale = true;

    // The stale post-unload notify is swallowed; the load then runs on a
    // stale ctx too — with SSE disabled its notifies throw and are caught.
    vi.mocked(settingsStub.resolveEnableSSE).mockResolvedValue(false);
    await expect(run).resolves.toBeUndefined();
  });
});

describe("EventManager.unloadModel", () => {
  it("should notify on unload success and re-scan providers", async () => {
    const server = createTestServer(defaultBaseUrl(), [
      createMockModel("model-a", {
        unload: vi.fn().mockResolvedValue(undefined),
      }),
    ]);
    const eventManager = createEventManager(server);
    const ctx = createMockCtx();

    await eventManager.unloadModel(server.models[0], ctx, mockPi);

    expect(ctx.ui.notify).toHaveBeenCalledWith("Unloading model-a...", "info");
    expect(ctx.ui.notify).toHaveBeenCalledWith("Unloaded model-a", "info");
  });

  it("should notify on error and still re-scan providers", async () => {
    const server = createTestServer(defaultBaseUrl(), [
      createMockModel("model-a", {
        unload: vi.fn().mockRejectedValue(new Error("unload failed")),
      }),
    ]);
    const eventManager = createEventManager(server);
    const ctx = createMockCtx();

    await eventManager.unloadModel(server.models[0], ctx, mockPi);

    expect(ctx.ui.notify).toHaveBeenCalledWith("Unloading model-a...", "info");
    expect(ctx.ui.notify).toHaveBeenCalledWith("unload failed", "error");
  });

  it("should not crash when ctx goes stale after the unload starts", async () => {
    // Simulates a session switch mid-unload: pi invalidates the old ctx and
    // every later ctx.* getter throws (runner.assertActive).
    const server = createTestServer(defaultBaseUrl(), [
      createMockModel("model-a", {
        unload: vi.fn().mockResolvedValue(undefined),
      }),
    ]);
    let stale = false;
    const ctx = {
      get ui() {
        if (stale) throw new Error("This extension ctx is stale");
        return { notify: vi.fn() };
      },
    } as unknown as ExtensionContext;
    const serverManager = {
      servers: [server],
      getServer: (model: Model) =>
        server.models.some((m) => m.id === model.id) ? server : undefined,
      update: vi.fn(async () => {
        // Provider re-registration throws on the stale runner too.
        if (stale) throw new Error("This extension ctx is stale");
      }),
    } as Partial<ServerManager> as ServerManager;
    const eventManager = new EventManager(
      serverManager,
      settingsStub,
      inflightTracker,
      completionTracker,
    );

    // First notify happens before the unload starts (ctx still live);
    // the switch lands while unload is in flight.
    const run = eventManager.unloadModel(server.models[0], ctx, mockPi);
    stale = true;

    // Must not reject with the stale error.
    await expect(run).resolves.toBeUndefined();
  });
});

describe("EventManager.reloadMultiple", () => {
  const createBatchCtx = () =>
    ({
      ui: { notify: vi.fn(), setStatus: vi.fn() },
      modelRegistry: { find: vi.fn().mockReturnValue(undefined) },
    }) as unknown as ExtensionContext;

  const createLoadableModel = (id: string, loadDelay = 0) =>
    createMockModel(id, {
      getStatus: vi.fn().mockResolvedValue(Status.UNLOADED),
      load: vi.fn(async () => {
        if (loadDelay) await new Promise((r) => setTimeout(r, loadDelay));
      }),
    });

  it("should re-scan providers exactly once, after all loads settle", async () => {
    const fast = createLoadableModel("model-fast");
    const slow = createLoadableModel("model-slow", 50);
    const server = createTestServer(defaultBaseUrl(), [fast, slow]);
    const eventManager = createEventManager(server);
    const updateSpy = vi
      .spyOn(eventManager["serverManager"], "update")
      .mockResolvedValue(undefined);

    const ctx = createBatchCtx();
    await eventManager.reloadMultiple([fast, slow], ctx, mockPi);

    // Exactly one scan — the per-load scans are skipped in batch mode —
    // and the tracker is drained (every load settled).
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(eventManager.inflightTracker.inflightModels.size).toBe(0);
  });

  it("should still re-scan once when a load rejects", async () => {
    const failing = createLoadableModel("model-fail");
    vi.spyOn(failing, "load").mockRejectedValue(new Error("load failed"));
    const ok = createLoadableModel("model-ok");
    const server = createTestServer(defaultBaseUrl(), [failing, ok]);
    const eventManager = createEventManager(server);
    const updateSpy = vi
      .spyOn(eventManager["serverManager"], "update")
      .mockResolvedValue(undefined);

    await eventManager.reloadMultiple([failing, ok], createBatchCtx(), mockPi);

    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(eventManager.inflightTracker.inflightModels.size).toBe(0);
  });

  it("should notify when the post-reload re-scan rejects on a live ctx", async () => {
    const model = createLoadableModel("model-a");
    const server = createTestServer(defaultBaseUrl(), [model]);
    const eventManager = createEventManager(server);
    vi.spyOn(eventManager["serverManager"], "update").mockRejectedValueOnce(
      new Error("scan exploded"),
    );

    const ctx = createBatchCtx();
    await eventManager.reloadMultiple([model], ctx, mockPi);

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("scan exploded"),
      "error",
    );
  });

  it("should not crash when the re-scan rejects on a stale ctx", async () => {
    const model = createLoadableModel("model-a");
    const server = createTestServer(defaultBaseUrl(), [model]);
    const eventManager = createEventManager(server);
    vi.spyOn(eventManager["serverManager"], "update").mockRejectedValueOnce(
      new Error("scan exploded"),
    );

    const ctx = createBatchCtx();
    vi.spyOn(ctx.ui, "notify").mockImplementation(() => {
      throw new Error("stale ctx");
    });

    await expect(
      eventManager.reloadMultiple([model], ctx, mockPi),
    ).resolves.toBeUndefined();
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("scan exploded"),
      "error",
    );
  });
});

describe("EventManager.loadWithFeedback default path", () => {
  it("should still re-scan providers per load when not in batch mode", async () => {
    const model = createMockModel("model-a", {
      getStatus: vi.fn().mockResolvedValue(Status.UNLOADED),
      load: vi.fn().mockResolvedValue(undefined),
    });
    const server = createTestServer(defaultBaseUrl(), [model]);
    const eventManager = createEventManager(server);
    const updateSpy = vi
      .spyOn(eventManager["serverManager"], "update")
      .mockResolvedValue(undefined);

    await eventManager.loadWithFeedback(model, createMockCtx(), mockPi);

    expect(updateSpy).toHaveBeenCalledTimes(1);
  });
});

describe("EventManager.onProviderStreamEvent", () => {
  it("should track the completion with the server's resolved headers", () => {
    const server = createMockServer({
      options: { baseUrl: "http://gateway:9931" },
      resolver: makeResolverStub({
        resolveHeaders: vi.fn(() => ({ "X-Access-Token": "tok" })),
      }),
    });
    const eventManager = createEventManager(server);

    eventManager.onProviderStreamEvent({
      provider: server.providerId,
      model: "model-a",
      data: { id: "comp-1" },
    } as ProviderStreamEvent);

    expect(completionTracker.completion).toEqual({
      modelId: "model-a",
      serverUrl: "http://gateway:9931",
      completionId: "comp-1",
      providerId: server.providerId,
      headers: { "X-Access-Token": "tok" },
    });
  });
});
