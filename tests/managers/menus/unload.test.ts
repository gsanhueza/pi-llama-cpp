import { describe, expect, it, vi, beforeEach } from "vitest";
import { UnloadMenu } from "../../../src/managers/menus/unload";
import { ServerManager } from "../../../src/managers/server";
import { makeSettingsStub } from "../../mocks/settings";
import { createMockCtx, createMockPi } from "../../mocks/context";
import { createMockServer } from "../../mocks/server";
import { createMockModel } from "../../mocks/model";
import { Status } from "../../../src/enums/status";

describe("UnloadMenu", () => {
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
    return manager;
  };

  it("notifies success when every unload settles", async () => {
    const models = [
      createMockModel("model-a", {
        getStatus: vi.fn().mockResolvedValue(Status.LOADED),
      }),
      createMockModel("model-b", {
        getStatus: vi.fn().mockResolvedValue(Status.LOADED),
      }),
    ];
    const manager = createManager(models);

    vi.spyOn(manager, "update").mockResolvedValue(undefined);
    vi.spyOn(manager, "getAllModels").mockResolvedValue(models as any);

    const menu = new UnloadMenu(manager);
    await menu.show(ctx, pi);

    // Flush the fire-and-forget batch
    await vi.waitFor(() => {
      expect(ctx.ui.notify).toHaveBeenCalledWith(
        expect.stringContaining("Unloaded all"),
        "info",
      );
    });
  });

  it("notifies a warning count when some unloads are rejected", async () => {
    const models = [
      createMockModel("model-ok", {
        getStatus: vi.fn().mockResolvedValue(Status.LOADED),
      }),
      createMockModel("model-fail", {
        getStatus: vi.fn().mockResolvedValue(Status.LOADED),
        unload: vi.fn().mockRejectedValue(new Error("model is not running")),
      }),
    ];
    const manager = createManager(models);

    vi.spyOn(manager, "update").mockResolvedValue(undefined);
    vi.spyOn(manager, "getAllModels").mockResolvedValue(models as any);

    const menu = new UnloadMenu(manager);
    await menu.show(ctx, pi);

    await vi.waitFor(() => {
      expect(ctx.ui.notify).toHaveBeenCalledWith(
        expect.stringContaining("except 1"),
        "warning",
      );
    });
    expect(ctx.ui.notify).not.toHaveBeenCalledWith(
      expect.stringContaining("Unloaded all"),
      "info",
    );
  });
});
