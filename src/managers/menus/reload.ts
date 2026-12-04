import type {
  ExtensionAPI,
  ExtensionCommandContext,
} from "@earendil-works/pi-coding-agent";
import {
  reloadingAllModels,
  reloadedAllModels,
  noModelsToReload,
} from "../../ui/notifyMessages";
import type { ServerManager } from "../server";
import type { EventManager } from "../events";
import { BaseMenu } from "./base";
import { Status } from "../../enums/status";
import { supportsModelLifecycle } from "../../utils/lifecycle";

/**
 * Reloads all loaded/sleeping models (unload → load).
 *
 * No TUI guard — the notifications work in any mode.
 */
export class ReloadMenu extends BaseMenu {
  protected label = "reload";

  constructor(
    private readonly serverManager: ServerManager,
    private readonly eventManager: EventManager,
  ) {
    super();
  }

  async show(ctx: ExtensionCommandContext, pi: ExtensionAPI): Promise<void> {
    // Ensure we have the correct models first
    await this.serverManager.update(pi);

    ctx.ui.notify(reloadingAllModels(), "info");
    const models = await this.serverManager.getAllModels();

    // Filter to only loaded or sleeping models of servers that can actually
    // unload them: single/legacy servers load their model at startup and
    // their `unloadModel` is a no-op, so reloading them would report success
    // without doing anything.
    const reloadable = (
      await Promise.all(
        models.map(async (m) => ({
          model: m,
          status: await m.getStatus(),
        })),
      )
    )
      .filter(
        ({ model, status }) =>
          (status === Status.LOADED || status === Status.SLEEPING) &&
          supportsModelLifecycle(model.server.mode),
      )
      .map(({ model }) => model);

    if (reloadable.length === 0) {
      ctx.ui.notify(noModelsToReload(), "info");
      return;
    }

    // Pre-populate the batch inflight set so the session switch guard
    // blocks until every model finishes (even before the first load starts).
    reloadable.forEach((m) => this.eventManager.inflightTracker.add(m));

    // Fire-and-forget: reload all (unload + load via EventManager)
    Promise.allSettled(
      reloadable.map((m) => this.eventManager.reloadModel(m, ctx, pi)),
    ).then(() => {
      ctx.ui.notify(reloadedAllModels(), "info");
      this.serverManager.update(pi);
    });
  }
}
