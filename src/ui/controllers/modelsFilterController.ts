import { DialogFactory } from "../dialog/factory";
import type { SettingsList, TUI } from "@earendil-works/pi-tui";
import type { LlamaServer } from "../../interfaces/settings";
import type { BaseViewOptions } from "../views/listOptions";
import { FIELDS, FieldMessages, TITLES } from "../strings";
import { LlamaServerBuilder } from "../editors/server/serverBuilder";
import { BaseListController } from "./baseListController";

/**
 * Interface for the view side of {@link ModelsFilterController}.
 *
 * The controller calls back into the view to build lists, manage dialogs,
 * and get row info. The view implements this interface.
 */
export interface ModelsFilterViewHandle {
  /** Build the SettingsList from the current data snapshot. */
  buildSettingsList(): Promise<SettingsList>;
  /** Swap the internal list (called after rebuild). */
  setList(list: SettingsList): void;
  /** Returns the row id for the given index. */
  getRowId(index: number): string;
  /** Returns the row label for the given index. */
  getRowLabel(index: number): string;
  /** Whether the view is currently focused. */
  readonly isFocused: boolean;
  /** TUI instance for re-renders. */
  readonly tui: TUI;
  /** Callback when the user closes the editor. */
  onClose(): void;
}

/**
 * Controller for the per-server models-filter entry list.
 *
 * Manages the add/delete dialog lifecycle, selectedIndex mirroring, and
 * persistence for `llamaSettings.servers[].models`. Each entry is one
 * verbatim string (plain name = allowlist, `-name` = blocklist) — there
 * are no field submenus inside an entry.
 */
export class ModelsFilterController extends BaseListController {
  constructor(
    protected readonly view: ModelsFilterViewHandle,
    options: BaseViewOptions,
    /** Index into `options.servers` of the server being edited. */
    private readonly serverIndex: number,
  ) {
    super(
      view,
      options,
      new DialogFactory(options.theme, options.tui),
      options.settings,
    );
  }

  get tui(): TUI {
    return this.options.tui;
  }

  // -- public API (called by ModelsFilterView) ------------------------------

  /**
   * Handles input delegation. Returns true if handled (add/delete/cancel).
   */
  delegateInput(data: string): boolean {
    if (super.delegateInput(data)) return true;
    if (data === "a") {
      this.beginAdd();
      return true;
    }
    if (data === "d") {
      this.beginConfirm();
      return true;
    }
    return false;
  }

  /**
   * Appends a validated entry to the server's models filter, persists,
   * and rebuilds.
   * @param entry — The validated entry (plain name or `-name`).
   */
  async saveAdd(entry: string): Promise<void> {
    const next = this.withServer((server) =>
      LlamaServerBuilder.from(server).addModel(entry).build(),
    );
    if (!next) return;
    const ok = await this.persistSnapshot(next);
    if (!ok) return;
    void this.rebuildList((this.server()?.models?.length ?? 1) - 1);
  }

  /**
   * Deletes the selected entry, persists, and rebuilds.
   */
  async deleteSelected(): Promise<void> {
    const next = this.withServer((server) =>
      LlamaServerBuilder.from(server).removeModelAt(this.selectedIndex).build(),
    );
    if (!next) return;
    const ok = await this.persistSnapshot(next);
    if (!ok) return;
    void this.rebuildList(this.selectedIndex);
  }

  // -- private: dialog helpers ---------------------------------------------

  /**
   * Opens the add-entry dialog. Validation is bound to the live server
   * snapshot: rejects empty input, `+name` entries, and duplicates.
   * `-name` and names the server doesn't currently report pass — exact
   * matching is scan-time and stage-1 warnings report unmatched entries.
   */
  private beginAdd(): void {
    this.openInputDialog(
      TITLES.addModel,
      // Note override: the field's "(empty = all models)" note describes
      // clearing the filter, not what to type here.
      FieldMessages.of(FIELDS.models, "(plain name or -name to exclude)"),
      FIELDS.models.placeholder,
      (raw) => {
        const entry = raw.trim();
        if (entry.length === 0 || entry.startsWith("+")) return null;
        if (this.server()?.models?.includes(entry)) return null;
        return entry;
      },
      (value) => void this.saveAdd(value),
    );
  }

  /**
   * Opens a confirmation dialog for deleting the selected entry.
   * Calls {@link deleteSelected} on confirm.
   */
  private beginConfirm(): void {
    const name = this.view.getRowLabel(this.selectedIndex);
    if (!name) return;
    this.openConfirmDialog(
      TITLES.deleteModel,
      name,
      () => void this.deleteSelected(),
    );
  }

  // -- helpers -------------------------------------------------------------

  /**
   * The models entries of the edited server, in list order (empty when
   * the key is unset).
   */
  getModels(): string[] {
    return this.server()?.models ?? [];
  }

  /** The server currently being edited, or `undefined` if out of range. */
  private server(): LlamaServer | undefined {
    return this.options.servers[this.serverIndex];
  }

  /**
   * Maps the edited server immutably, returning the next snapshot.
   * @returns The next server array, or `undefined` if out of range.
   */
  private withServer(
    fn: (server: LlamaServer) => LlamaServer,
  ): LlamaServer[] | undefined {
    const server = this.server();
    if (!server) return undefined;
    return this.options.servers.map((s, i) =>
      i === this.serverIndex ? fn(s) : s,
    );
  }

  /** Returns the number of entries in the current snapshot. */
  protected getCount(): number {
    return this.server()?.models?.length ?? 0;
  }
}
