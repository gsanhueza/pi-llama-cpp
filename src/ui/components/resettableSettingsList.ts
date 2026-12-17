import type { TUI } from "@earendil-works/pi-tui";
import {
  SettingsList,
  truncateToWidth,
  type SettingItem,
  type SettingsListTheme,
} from "@earendil-works/pi-tui";

/**
 * SettingsList with an `r` shortcut ("return to default" for the selected
 * row).
 *
 * What a reset means (drop an override key, restore a built-in default, …)
 * is decided by the `onReset` callback. The base class ignores
 * unrecognized keys and delegates all input to the active submenu when one
 * is open, so the shortcut only triggers on the main list: nested lists
 * (which handle their own keys) and text inputs (which need the letters)
 * are never affected.
 */
export class ResettableSettingsList extends SettingsList {
  /** Saved for re-rendering the advertised hint line in `render`. */
  private readonly hintTheme: SettingsListTheme;
  /** TUI instance for post-action re-renders. */
  private readonly tui: TUI;

  /**
   * Creates the list.
   *
   * @param items The settings items to display.
   * @param maxVisible Maximum visible items.
   * @param theme The settings list theme.
   * @param onChange Callback when a setting changes.
   * @param onCancel Callback when the user cancels/closes the list.
   * @param onReset Callback when a setting is reset via `r`.
   * @param tui The TUI instance for re-renders.
   */
  constructor(
    items: SettingItem[],
    maxVisible: number,
    theme: SettingsListTheme,
    onChange: (id: string, newValue: string) => void,
    onCancel: () => void,
    onReset: (id: string) => void,
    tui: TUI,
  ) {
    super(items, maxVisible, theme, onChange, onCancel);
    this.hintTheme = theme;
    this.tui = tui;
    this.onReset = onReset;
  }

  /** The reset callback (stored for the handleInput override). */
  private onReset: (id: string) => void;

  /**
   * Handles input, intercepting `r` (reset) when no submenu is open.
   *
   * @param data The input data string.
   */
  override handleInput(data: string): void {
    if (this.hasOpenSubmenu()) {
      super.handleInput(data);
      return;
    }

    if (data === "r") {
      const item = this.getSelectedItem();
      if (item) {
        this.onReset(item.id);
        this.tui.requestRender();
        return;
      }
    }
    super.handleInput(data);
  }

  /**
   * Renders the list with an added hint advertising the active shortcuts.
   *
   * @param width The available terminal width.
   * @returns An array of rendered text lines.
   */
  override render(width: number): string[] {
    // Copy: super may return the submenu's cached render output (pi-tui >= 1.6.0).
    const lines = [...super.render(width)];
    const last = lines[lines.length - 1];
    if (last === undefined) return lines;

    // Empty list: the subclass views render their own empty-list hints
    if (this.internals.items.length === 0) {
      return lines;
    }

    // Advertise the shortcuts in the standard hint line (the base class
    // renders it last whenever the list is non-empty)
    if (last.includes("Esc to cancel")) {
      const parts = ["Enter/Space to change"];
      parts.push("r reset to default", "Esc to cancel");
      lines[lines.length - 1] = truncateToWidth(
        this.hintTheme.hint(`  ${parts.join(" · ")}`),
        width,
      );
    }
    return lines;
  }

  /**
   * `items`/`filteredItems`/`selectedIndex`/`submenuComponent`/
   * `submenuItemIndex` are private in the base class (with no public
   * accessor); bracket access keeps this subclass compilable against them.
   */
  private get internals(): {
    items: SettingItem[];
    filteredItems: SettingItem[];
    selectedIndex: number;
    submenuComponent: unknown;
    submenuItemIndex: number | null;
  } {
    return this as unknown as {
      items: SettingItem[];
      filteredItems: SettingItem[];
      selectedIndex: number;
      submenuComponent: unknown;
      submenuItemIndex: number | null;
    };
  }

  /**
   * Checks whether a nested submenu component is currently open.
   *
   * @returns True if a submenu is active.
   */
  private hasOpenSubmenu(): boolean {
    return this.internals.submenuComponent != null;
  }

  /**
   * Retrieves the currently selected (highlighted) SettingItem.
   *
   * @returns The selected SettingItem, or undefined if no item is selected.
   */
  private getSelectedItem(): SettingItem | undefined {
    return this["getDisplayItems"]()[this.internals.selectedIndex];
  }
}
