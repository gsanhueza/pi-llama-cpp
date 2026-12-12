import { getSettingsListTheme } from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";
import { SettingsList } from "@earendil-works/pi-tui";
import { truncateToWidth } from "@earendil-works/pi-tui";
import type { BaseViewOptions } from "../../views/listOptions";
import { HINTS } from "../../strings";
import { ModelsFilterController } from "../../controllers/modelsFilterController";
import { View } from "../../views/view";

/**
 * The models-filter entries of a single server, as a list view with
 * add/delete — the per-server editor for `llamaSettings.servers[].models`.
 *
 * Composes a {@link ModelsFilterController} that manages dialogs,
 * selectedIndex, and persistence. Structurally a stripped
 * `OverrideEntryView`: entries are plain strings, so there are no field
 * submenus and no `r` reset — just `(a)` add and `(d)` delete.
 */
export class ModelsFilterView extends View {
  private readonly controller: ModelsFilterController;
  isFocused = false;

  constructor(
    options: BaseViewOptions,
    /** Index into `options.servers` of the server being edited. */
    serverIndex: number,
    private readonly done: () => void,
  ) {
    super();
    this.controller = new ModelsFilterController(this, options, serverIndex);
    this.list = this.buildSettingsListSync();
  }

  // -- ViewHandle -----------------------------------------------------------

  get tui(): TUI {
    return this.controller.tui;
  }

  onClose(): void {
    this.done();
  }

  async buildSettingsList(): Promise<SettingsList> {
    return this.buildSettingsListSync();
  }

  private buildSettingsListSync(): SettingsList {
    const entries = this.entries();
    const items = entries.map((entry, i) => ({
      id: `model-${i}`,
      label: entry,
      description: HINTS.modelsEntryRow,
      currentValue: "",
    }));

    return new SettingsList(
      items,
      Math.min(Math.max(items.length, 1) + 2, 15),
      getSettingsListTheme(),
      () => {},
      () => {
        // Esc at the top level closes this entry list, back to the server
        // field list.
        this.done();
      },
    );
  }

  setList(list: SettingsList): void {
    super.setList(list);
  }

  /** Returns the row id for the given index. */
  getRowId(index: number): string {
    return `model-${index}`;
  }

  /** Returns the row label (the entry string) for the given index. */
  getRowLabel(index: number): string {
    return this.entries()[index] ?? "";
  }

  // -- Component ------------------------------------------------------------

  override handleInput(data: string): void {
    // Delegate to active dialog first (add-entry input dialog, delete
    // confirmation).
    const dialog = this.controller.getActiveDialog();
    if (dialog) {
      dialog.handleInput(data);
      return;
    }
    if (this.controller.delegateInput(data)) return;
    super.handleInput(data);
  }

  /** Delegates to the active dialog if open, otherwise renders the list. */
  override render(width: number): readonly string[] {
    const dialog = this.controller.getActiveDialog();
    if (dialog) {
      return dialog.render(width);
    }
    // Copy: super may return the submenu's cached render output (pi-tui >= 1.6.0).
    const lines = [...super.render(width)];
    if (this.controller.getModels().length === 0) {
      const hint = truncateToWidth(
        getSettingsListTheme().hint(HINTS.emptyModelEntries),
        width,
      );
      const last = lines[lines.length - 1];
      if (last && last.includes("Esc to cancel")) {
        lines[lines.length - 1] = hint;
      } else {
        lines.push(hint);
      }
    }
    return lines;
  }

  // -- Focusable -------------------------------------------------------------

  get focused(): boolean {
    return this.isFocused;
  }

  set focused(value: boolean) {
    this.isFocused = value;
    this.controller.setFocus(value);
  }

  // -- helpers ---------------------------------------------------------------

  /** The models entries of the edited server (empty when unset). */
  private entries(): string[] {
    return this.controller.getModels();
  }
}
