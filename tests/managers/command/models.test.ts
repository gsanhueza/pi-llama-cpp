import { beforeEach, describe, expect, it, vi } from "vitest";
import { Action } from "../../../src/enums/action";
import { Mode } from "../../../src/enums/mode";
import { Status } from "../../../src/enums/status";
import { ModelsMenu } from "../../../src/managers/menus/models";
import { EventManager } from "../../../src/managers/events";
import { Model } from "../../../src/models/model";
import type { ServerManager } from "../../../src/managers/server";
import type { SettingsService } from "../../../src/settings/settings";
import { makeSettingsStub } from "../../mocks/settings";
import { createMockPi } from "../../mocks/context";

let mockServerManager: ServerManager;
let mockSettings: SettingsService;
let mockEventManager: EventManager;
let menu: ModelsMenu;

beforeEach(() => {
  mockServerManager = {
    getAllModels: vi.fn(),
    getServer: vi.fn(),
    servers: [],
    update: vi.fn(),
    getWarnings: vi.fn().mockReturnValue([]),
    getErrors: vi.fn().mockReturnValue([]),
  } as unknown as ServerManager;
  mockSettings = makeSettingsStub();
  mockEventManager = {
    loadWithFeedback: vi.fn(),
    unloadModel: vi.fn(),
    reloadModel: vi.fn(),
  } as unknown as EventManager;
  menu = new ModelsMenu(mockServerManager, mockSettings, mockEventManager);
});

describe("ModelsMenu.show - Switch action", () => {
  it("should throw when piModel is not found", async () => {
    const mockModel = {
      name: "test-model",
      id: "test-model-id",
      serverId: "test-provider",
      serverUrl: "http://127.0.0.1:9931",
      server: { mode: Mode.ROUTER },
      getStatus: vi.fn().mockResolvedValue(Status.LOADED),
      getInfo: vi.fn().mockResolvedValue("test info"),
      getLabel: vi.fn().mockResolvedValue("test-model"),
      unload: vi.fn().mockResolvedValue(undefined),
    } as unknown as Model;
    const mockPi = createMockPi();
    const mockCtx = {
      ui: {
        notify: vi.fn(),
        select: vi.fn(),
      },
      modelRegistry: {
        find: vi.fn().mockReturnValue(null),
      },
    } as never;

    // Stub the private methods to bypass the select flow
    const selectModelSpy = vi
      .spyOn(menu as any, "selectModel")
      .mockResolvedValue(mockModel);
    const selectActionSpy = vi
      .spyOn(menu as any, "selectAction")
      .mockResolvedValue(Action.SWITCH);

    vi.spyOn(mockServerManager, "getAllModels").mockResolvedValue([mockModel]);

    await expect(menu.show(mockCtx, mockPi)).rejects.toThrow(
      "Cannot find model test-model in pi registry",
    );

    expect(selectModelSpy).toHaveBeenCalled();
    expect(selectActionSpy).toHaveBeenCalled();
  });
});

describe("ModelsMenu.show - Load action", () => {
  it("should call loadWithFeedback for LOAD action", async () => {
    const mockModel = {
      name: "test-model",
      id: "test-model-id",
      serverId: "test-provider",
      serverUrl: "http://127.0.0.1:9931",
      server: { mode: Mode.ROUTER },
      getStatus: vi.fn().mockResolvedValue(Status.UNLOADED),
      getInfo: vi.fn().mockResolvedValue("test info"),
      getLabel: vi.fn().mockResolvedValue("test-model"),
      unload: vi.fn().mockResolvedValue(undefined),
    } as unknown as Model;
    const mockPi = createMockPi();
    const mockCtx = {
      ui: {
        notify: vi.fn(),
        select: vi.fn(),
      },
      modelRegistry: {
        find: vi.fn().mockReturnValue({ id: "pi-model-id" }),
      },
    } as never;

    const selectModelSpy = vi
      .spyOn(menu as any, "selectModel")
      .mockResolvedValue(mockModel);
    const selectActionSpy = vi
      .spyOn(menu as any, "selectAction")
      .mockResolvedValue(Action.LOAD);

    vi.spyOn(mockServerManager, "getAllModels").mockResolvedValue([mockModel]);

    await menu.show(mockCtx, mockPi);

    expect(selectModelSpy).toHaveBeenCalled();
    expect(selectActionSpy).toHaveBeenCalled();
    expect(mockEventManager.loadWithFeedback).toHaveBeenCalledWith(
      mockModel,
      expect.any(Object),
      mockPi,
    );
  });

  it("should call loadWithFeedback for RETRY action", async () => {
    const mockModel = {
      name: "retry-model",
      id: "retry-model-id",
      serverId: "test-provider",
      serverUrl: "http://127.0.0.1:9931",
      server: { mode: Mode.ROUTER },
      getStatus: vi.fn().mockResolvedValue(Status.FAILED),
      getInfo: vi.fn().mockResolvedValue("test info"),
      getLabel: vi.fn().mockResolvedValue("retry-model"),
      unload: vi.fn().mockResolvedValue(undefined),
    } as unknown as Model;
    const mockPi = createMockPi();
    const mockCtx = {
      ui: {
        notify: vi.fn(),
        select: vi.fn(),
      },
      modelRegistry: {
        find: vi.fn().mockReturnValue({ id: "pi-model-id" }),
      },
    } as never;

    const selectModelSpy = vi
      .spyOn(menu as any, "selectModel")
      .mockResolvedValue(mockModel);
    const selectActionSpy = vi
      .spyOn(menu as any, "selectAction")
      .mockResolvedValue(Action.RETRY);

    vi.spyOn(mockServerManager, "getAllModels").mockResolvedValue([mockModel]);

    await menu.show(mockCtx, mockPi);

    expect(selectModelSpy).toHaveBeenCalled();
    expect(selectActionSpy).toHaveBeenCalled();
    expect(mockEventManager.loadWithFeedback).toHaveBeenCalledWith(
      mockModel,
      expect.any(Object),
      mockPi,
    );
  });
});

describe("ModelsMenu.show - Unload action", () => {
  it("should call unloadModel for UNLOAD action", async () => {
    const mockModel = {
      name: "test-model",
      id: "test-model-id",
      serverId: "test-provider",
      serverUrl: "http://127.0.0.1:9931",
      server: { mode: Mode.ROUTER },
      getStatus: vi.fn().mockResolvedValue(Status.LOADED),
      getInfo: vi.fn().mockResolvedValue("test info"),
      getLabel: vi.fn().mockResolvedValue("test-model"),
      unload: vi.fn().mockResolvedValue(undefined),
    } as unknown as Model;
    const mockPi = createMockPi();
    const mockCtx = {
      ui: {
        notify: vi.fn(),
        select: vi.fn(),
      },
      modelRegistry: {
        find: vi.fn().mockReturnValue({ id: "pi-model-id" }),
      },
    } as never;

    const selectModelSpy = vi
      .spyOn(menu as any, "selectModel")
      .mockResolvedValue(mockModel);
    const selectActionSpy = vi
      .spyOn(menu as any, "selectAction")
      .mockResolvedValue(Action.UNLOAD);

    vi.spyOn(mockServerManager, "getAllModels").mockResolvedValue([mockModel]);

    await menu.show(mockCtx, mockPi);

    expect(selectModelSpy).toHaveBeenCalled();
    expect(selectActionSpy).toHaveBeenCalled();
    expect(mockEventManager.unloadModel).toHaveBeenCalledWith(
      mockModel,
      expect.any(Object),
      mockPi,
    );
  });
});

describe("ModelsMenu.show - Reload action", () => {
  it("should call reloadModel for RELOAD action", async () => {
    const mockModel = {
      name: "test-model",
      id: "test-model-id",
      serverId: "test-provider",
      serverUrl: "http://127.0.0.1:9931",
      server: { mode: Mode.ROUTER },
      getStatus: vi.fn().mockResolvedValue(Status.LOADED),
      getInfo: vi.fn().mockResolvedValue("test info"),
      getLabel: vi.fn().mockResolvedValue("test-model"),
      unload: vi.fn().mockResolvedValue(undefined),
    } as unknown as Model;
    const mockPi = createMockPi();
    const mockCtx = {
      ui: {
        notify: vi.fn(),
        select: vi.fn(),
      },
      modelRegistry: {
        find: vi.fn().mockReturnValue({ id: "pi-model-id" }),
      },
    } as never;

    const selectModelSpy = vi
      .spyOn(menu as any, "selectModel")
      .mockResolvedValue(mockModel);
    const selectActionSpy = vi
      .spyOn(menu as any, "selectAction")
      .mockResolvedValue(Action.RELOAD);

    vi.spyOn(mockServerManager, "getAllModels").mockResolvedValue([mockModel]);

    await menu.show(mockCtx, mockPi);

    expect(selectModelSpy).toHaveBeenCalled();
    expect(selectActionSpy).toHaveBeenCalled();
    expect(mockEventManager.reloadModel).toHaveBeenCalledWith(
      mockModel,
      expect.any(Object),
      mockPi,
    );
  });
});

describe("ModelsMenu.show - Cancel action", () => {
  it("should return early for CANCEL action", async () => {
    const mockModel = {
      name: "test-model",
      id: "test-model-id",
      serverId: "test-provider",
      serverUrl: "http://127.0.0.1:9931",
      server: { mode: Mode.ROUTER },
      getStatus: vi.fn().mockResolvedValue(Status.LOADED),
      getInfo: vi.fn().mockResolvedValue("test info"),
      getLabel: vi.fn().mockResolvedValue("test-model"),
      unload: vi.fn().mockResolvedValue(undefined),
    } as unknown as Model;
    const mockPi = createMockPi();
    const mockCtx = {
      ui: {
        notify: vi.fn(),
        select: vi.fn(),
      },
      modelRegistry: {
        find: vi.fn().mockReturnValue({ id: "pi-model-id" }),
      },
    } as never;

    const selectModelSpy = vi
      .spyOn(menu as any, "selectModel")
      .mockResolvedValue(mockModel);
    const selectActionSpy = vi
      .spyOn(menu as any, "selectAction")
      .mockResolvedValue(Action.CANCEL);

    vi.spyOn(mockServerManager, "getAllModels").mockResolvedValue([mockModel]);

    await menu.show(mockCtx, mockPi);

    expect(selectModelSpy).toHaveBeenCalled();
    expect(selectActionSpy).toHaveBeenCalled();
    expect(mockEventManager.loadWithFeedback).not.toHaveBeenCalled();
  });
});

describe("ModelsMenu.selectModel - twin model rows", () => {
  /** Two models with the same name and id-derived distinct ids. */
  const twin = (id: string, status: Status, serverUrl: string) =>
    ({
      name: "twin-model",
      id,
      serverUrl,
      server: { mode: Mode.ROUTER },
      getStatus: vi.fn().mockResolvedValue(status),
      getLabel: vi.fn().mockImplementation(async () => {
        const icons: Partial<Record<Status, string>> = {
          [Status.LOADED]: "🟢",
          [Status.UNLOADED]: "⚪",
        };
        return `${icons[status]} twin-model`;
      }),
    }) as unknown as Model;

  const selectTwin = async (models: Model[], pick: number) => {
    let captured: string[] = [];
    const mockCtx = {
      ui: {
        notify: vi.fn(),
        select: vi.fn((_title: string, options: string[]) => {
          captured = options;
          return options[pick];
        }),
      },
    } as never;
    vi.spyOn(mockServerManager, "getAllModels").mockResolvedValue(models);
    vi.spyOn(menu as any, "selectAction").mockResolvedValue(Action.CANCEL);

    await menu.show(mockCtx, createMockPi());
    return captured;
  };

  it("suffixes both twins with their ids and selects the right one", async () => {
    const loaded = twin("twin-id-q4", Status.LOADED, "http://s:1");
    const unloaded = twin("twin-id-q8", Status.UNLOADED, "http://s:1");

    const choices = await selectTwin([loaded, unloaded], 1);

    // Both twins carry their id (row-final suffix) regardless of status.
    expect(choices[0]).toMatch(/🟢 twin-model.*\(twin-id-q4\)$/);
    expect(choices[1]).toMatch(/⚪ twin-model.*\(twin-id-q8\)$/);
  });

  it("does not suffix same-name models on different servers", async () => {
    const a = twin("twin-id-a", Status.LOADED, "http://s:1");
    const b = twin("twin-id-b", Status.LOADED, "http://s:2");

    const choices = await selectTwin([a, b], 0);

    expect(choices.every((c) => !c.includes("twin-id"))).toBe(true);
  });
});

describe("ModelsMenu.getActionsForModel", () => {
  const makeModel = (mode: Mode, status: Status) =>
    ({
      name: "test-model",
      id: "test-model-id",
      serverId: "test-provider",
      serverUrl: "http://127.0.0.1:9931",
      server: { mode },
      getStatus: vi.fn().mockResolvedValue(status),
      getLabel: vi.fn().mockResolvedValue("test-model"),
    }) as unknown as Model;

  const getActions = (mode: Mode, status: Status) =>
    (menu as any).getActionsForModel(makeModel(mode, status));

  it.each([Mode.SINGLE, Mode.LEGACY])(
    "should not offer Unload or Reload for %s servers",
    async (mode) => {
      for (const status of [Status.LOADED, Status.SLEEPING]) {
        const actions = await getActions(mode, status);

        expect(actions).not.toContain(Action.UNLOAD);
        expect(actions).not.toContain(Action.RELOAD);
        expect(actions).toContain(Action.SWITCH);
      }
    },
  );

  it.each([Mode.ROUTER, Mode.LLAMASWAP])(
    "should offer Unload and Reload for %s servers",
    async (mode) => {
      for (const status of [Status.LOADED, Status.SLEEPING]) {
        const actions = await getActions(mode, status);

        expect(actions).toEqual(
          expect.arrayContaining([Action.SWITCH, Action.UNLOAD, Action.RELOAD]),
        );
      }
    },
  );
});
