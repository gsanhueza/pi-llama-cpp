import type {
  ExtensionAPI,
  ExtensionCommandContext,
} from "@earendil-works/pi-coding-agent";
import {
  unloadingAllModels,
  unloadedAllModels,
  unloadedAllModelsExcept,
} from "../../ui/notifyMessages";
import type { ServerManager } from "../server";
import { BaseMenu } from "./base";

/**
 * Unloads all models and re-scans providers.
 *
 * No TUI guard — the notifications work in any mode.
 */
export class UnloadMenu extends BaseMenu {
  protected label = "unload";

  constructor(private readonly serverManager: ServerManager) {
    super();
  }

  async show(ctx: ExtensionCommandContext, pi: ExtensionAPI): Promise<void> {
    // Ensure we have the correct models first
    await this.serverManager.update(pi);

    ctx.ui.notify(unloadingAllModels(), "info");
    const models = await this.serverManager.getAllModels();

    // Fire-and-forget: don't await so the TUI stays responsive. The
    // continuation can settle after a session switch made ctx stale — a
    // stale touch (notify or provider re-registration) crashes the process,
    // so swallow the error instead.
    Promise.allSettled(models.map((model) => model.unload())).then(
      (results) => {
        try {
          const failed = results.filter((r) => r.status === "rejected").length;
          ctx.ui.notify(
            failed > 0 ? unloadedAllModelsExcept(failed) : unloadedAllModels(),
            failed > 0 ? "warning" : "info",
          );
          this.serverManager.update(pi);
        } catch {
          /* stale ctx */
        }
      },
    );
  }
}
