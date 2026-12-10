import type {
  ExtensionAPI,
  ExtensionCommandContext,
} from "@earendil-works/pi-coding-agent";
import { modelReady } from "../../ui/notifyMessages";
import { Action } from "../../enums/action";
import { Status } from "../../enums/status";
import { Model } from "../../models/model";
import { supportsModelLifecycle } from "../../utils/lifecycle";
import { EventManager } from "../events";
import type { ServerManager } from "../server";
import type { SettingsService } from "../../settings/settings";

/**
 * Interactive model selection/action flow for the `/models` command.
 *
 * Owns the select-model → select-action loop and the per-status action
 * tables, plus the non-blocking model load pipeline (progress events,
 * inflight tracking, success/failure handling).
 *
 * Split out of `CommandManager`: command routing stays there;
 * this class is the self-contained interactive concern.
 * `ServerManager` is injected so load/refresh paths can reach the
 * server registry without coupling the menu to command routing.
 */
export class ModelsMenu {
  constructor(
    private readonly serverManager: ServerManager,
    private readonly settings: SettingsService,
    private readonly eventManager: EventManager,
  ) {}

  /**
   * Runs the interactive model selection menu.
   */
  async show(ctx: ExtensionCommandContext, pi: ExtensionAPI): Promise<void> {
    // Ensure we have the correct models first
    await this.serverManager.update(pi);

    // Show alerts
    for (const error of this.serverManager.getErrors())
      ctx.ui.notify(error, "error");

    for (const warning of this.serverManager.getWarnings())
      ctx.ui.notify(warning, "warning");

    // Process the execution
    const event = await this.selectionLoop(
      ctx,
      await this.serverManager.getAllModels(),
    );

    if (!event) return;
    const { action, model } = event;

    // Action: Cancel
    if (!action || action === Action.CANCEL) return;

    // Action: Info
    if (action === Action.INFO) {
      const info = await model.getInfo();
      ctx.ui.notify(info, "info");
      return;
    }

    // Action: Unload
    if (action === Action.UNLOAD) {
      this.eventManager.unloadModel(model, ctx, pi);
      return;
    }

    // Action: Reload
    if (action === Action.RELOAD) {
      this.eventManager.reloadModel(model, ctx, pi);
      return;
    }

    // Action: Switch
    if (action === Action.SWITCH) {
      const status = await model.getStatus();

      // A model that is already loading when switching can now add feedback
      if (status === Status.LOADING)
        return this.eventManager.loadWithFeedback(model, ctx, pi);

      const { serverId } = model;
      const piModel = ctx.modelRegistry.find(serverId, model.id);
      if (!piModel)
        throw new Error(`Cannot find model ${model.name} in pi registry`);

      await pi.setModel(piModel);
      ctx.ui.notify(modelReady(model.name), "info");
      return;
    }

    // Actions: Load / Load & Switch / Retry
    const loadActions = [Action.LOAD, Action.LOAD_AND_SWITCH, Action.RETRY];
    if (loadActions.includes(action)) {
      // Load the model without blocking the UI (intentionally not awaiting it)
      this.eventManager.loadWithFeedback(model, ctx, pi);
    }
  }

  /**
   * Handles the menu for model selection.
   * Loops: select model → select action → handle action.
   *
   * Escape on actions menu goes back to model selection.
   * Escape on model selection exits.
   *
   * @returns The selected action and model
   */
  private async selectionLoop(
    ctx: ExtensionCommandContext,
    models: Model[],
  ): Promise<{ action: Action; model: Model } | null> {
    while (true) {
      // Select the model
      const model = await this.selectModel(ctx, models);
      if (!model) return null;

      // Select the action
      const actions = await this.getActionsForModel(model);
      const action = await this.selectAction(ctx, model, actions);
      if (action === null) {
        // Escape key pressed => back to model selection
        continue;
      }

      // Return the selected action and model
      return { action, model };
    }
  }

  /**
   * Select a model from the list. Returns null if user cancels.
   *
   * @returns The model selected by the user
   */
  private async selectModel(
    ctx: ExtensionCommandContext,
    models: Model[],
  ): Promise<Model | null> {
    const showServerUrls = await this.settings.resolveShowServerUrls();
    const showServerModes = await this.settings.resolveShowServerModes();

    const labels = await Promise.all(
      models.map(async (model) => ({
        label: (await model.getLabel()).trim(),
        serverUrl: model.serverUrl,
        mode: model.server.mode,
      })),
    );

    // Count grapheme clusters (not UTF-16 code units) so emoji padding aligns visually
    const graphemeLength = (str: string) =>
      [...new Intl.Segmenter().segment(str)].length;

    // Decorate the label so the spacing makes it seem more like a table
    const maxLength = Math.max(
      ...labels.map(({ label }) => graphemeLength(label)),
    );
    const choices = labels.map(({ label, serverUrl, mode }) => {
      const extraPadding = 2;
      const padLen = maxLength - graphemeLength(label) + extraPadding;
      const modeSuffix = showServerModes ? ` (${mode})` : "";
      const serverSuffix = showServerUrls
        ? ` [Server: ${serverUrl}${modeSuffix}]`
        : "";
      return `${label}${" ".repeat(padLen)}${serverSuffix}`;
    });

    const choice = await ctx.ui.select("Available models:", choices);
    if (!choice) return null;
    const idx = choices.indexOf(choice);

    return models[idx];
  }

  /**
   * Get available actions for a model based on its mode and status.
   *
   * Single and legacy servers load their model at process startup and their
   * `unloadModel` is a no-op, so neither Unload nor Reload (unload → load) is
   * offered for them — only lifecycle-free actions remain.
   *
   * @returns A mapping of actions for each status
   */
  private async getActionsForModel(model: Model): Promise<Array<Action>> {
    const base = [Action.INFO, Action.CANCEL];
    const supportsLifecycle = supportsModelLifecycle(model.server.mode);

    const actions: Record<Status, Array<Action>> = {
      [Status.LOADED]: supportsLifecycle
        ? [Action.SWITCH, Action.UNLOAD, Action.RELOAD, ...base]
        : [Action.SWITCH, ...base],
      [Status.LOADING]: [Action.SWITCH, ...base],
      [Status.FAILED]: [Action.RETRY, ...base],
      [Status.SLEEPING]: supportsLifecycle
        ? [Action.SWITCH, Action.UNLOAD, Action.RELOAD, ...base]
        : [Action.SWITCH, ...base],
      [Status.UNLOADED]: [Action.LOAD_AND_SWITCH, Action.LOAD, ...base],
      [Status.UNMANAGED]: [Action.SWITCH, ...base],
    };

    const status = await model.getStatus();
    return actions[status];
  }

  /**
   * Selects an action for a model.
   *
   * @returns The selected action
   */
  private async selectAction(
    ctx: ExtensionCommandContext,
    model: Model,
    actions: Array<Action>,
  ): Promise<Action | null> {
    const labels = actions.map((a) => String(a));
    const choice = await ctx.ui.select(`${model.name}`, labels);
    if (!choice) return null;

    const idx = labels.indexOf(choice);
    return actions[idx];
  }
}
