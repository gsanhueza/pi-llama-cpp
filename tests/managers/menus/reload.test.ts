import { describe, expect, it, vi, beforeEach } from "vitest";
import { ReloadMenu } from "../../../src/managers/menus/reload";
import { ServerManager } from "../../../src/managers/server";
import { EventManager } from "../../../src/managers/events";
import { InflightTracker } from "../../../src/managers/inflightTracker";
import { CompletionTracker } from "../../../src/managers/completionTracker";
import { makeSettingsStub } from "../../mocks/settings";
import { createMockCtx, createMockPi } from "../../mocks/context";
import { createMockServer } from "../../mocks/server";
import { createMockModel } from "../../mocks/model";
import { Mode } from "../../../src/enums/mode";
import { Status } from "../../../src/enums/status";

describe("ReloadMenu", () => {
  let ctx = createMockCtx(() => null);
  let pi = createMockPi();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  const createManager = (models: ReturnType<typeof createMockModel>[]) => {
    const server = createMockServer({ models });
    const manager = new ServerManager(makeSettingsStub(), {
      create: async () => ({ server, status: { ready: true } as any }),
    });
    const eventManager = new EventManager(
      manager,
      makeSettingsStub(),
      new InflightTracker(),
      new CompletionTracker(),
    );
    return { manager, eventManager, server };
  };

  it("notifies when no models are reloadable", async () => {
    const { manager, eventManager } = createManager([
      createMockModel("model-x", {
        getStatus: vi.fn().mockResolvedValue(Status.UNLOADED),
      }),
    ]);

    const updateSpy = vi.spyOn(manager, "update").mockResolvedValue(undefined);

    const menu = new ReloadMenu(manager, eventManager);
    await menu.show(ctx, pi);

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("No loaded or sleeping models"),
      "info",
    );
    expect(updateSpy).toHaveBeenCalled();
  });

  it("notifies when some models are reloadable", async () => {
    const { manager, eventManager } = createManager([
      createMockModel("model-a", {
        getStatus: vi.fn().mockResolvedValue(Status.LOADED),
      }),
    ]);

    const updateSpy = vi.spyOn(manager, "update").mockResolvedValue(undefined);

    const menu = new ReloadMenu(manager, eventManager);
    await menu.show(ctx, pi);

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("Reloading"),
      "info",
    );
    expect(updateSpy).toHaveBeenCalled();
  });

  it("clears the inflight tracker when a batch reload's unload fails", async () => {
    const failing = createMockModel("model-fail", {
      getStatus: vi.fn().mockResolvedValue(Status.LOADED),
      unload: vi.fn().mockRejectedValue(new Error("unload failed")),
    });
    const { manager, eventManager } = createManager([failing]);

    vi.spyOn(manager, "update").mockResolvedValue(undefined);
    vi.spyOn(manager, "getAllModels").mockResolvedValue([failing as any]);
    const menu = new ReloadMenu(manager, eventManager);
    await menu.show(ctx, pi);

    // Flush the fire-and-forget batch
    await vi.waitFor(() => {
      expect(ctx.ui.notify).toHaveBeenCalledWith(
        expect.stringContaining("unload failed"),
        "error",
      );
    });
    expect(eventManager.inflightTracker.inflightModels.size).toBe(0);
  });

  it.each([Mode.SINGLE, Mode.LEGACY])(
    "skips loaded models on %s servers",
    async (mode) => {
      const { manager, eventManager } = createManager([
        createMockModel("model-a", {
          getStatus: vi.fn().mockResolvedValue(Status.LOADED),
          server: { mode } as any,
        }),
      ]);

      vi.spyOn(manager, "update").mockResolvedValue(undefined);
      const reloadSpy = vi.spyOn(eventManager, "reloadModel");

      const menu = new ReloadMenu(manager, eventManager);
      await menu.show(ctx, pi);

      expect(ctx.ui.notify).toHaveBeenCalledWith(
        expect.stringContaining("No loaded or sleeping models"),
        "info",
      );
      expect(reloadSpy).not.toHaveBeenCalled();
    },
  );
});
