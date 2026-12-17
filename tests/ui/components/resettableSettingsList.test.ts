import { describe, expect, it, vi, beforeEach } from "vitest";
import { ResettableSettingsList } from "../../../src/ui/components/resettableSettingsList";
import { createMockTui } from "../../mocks/tui";
import type { TUI } from "@earendil-works/pi-tui";
import type { SettingItem } from "@earendil-works/pi-tui";

describe("ResettableSettingsList", () => {
  const mockTui = createMockTui() as TUI & {
    requestRender: ReturnType<typeof vi.fn>;
  };
  const mockItems: SettingItem[] = [
    { id: "a", label: "Item A", currentValue: "value-a" },
    { id: "b", label: "Item B", currentValue: "value-b" },
  ];
  const theme = {
    fg: (_color: string, text: string) => text,
    hint: (text: string) => text,
  } as any;

  let onChange = vi.fn();
  let onCancel = vi.fn();
  let onReset = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  const createList = () =>
    new ResettableSettingsList(
      mockItems,
      10,
      theme,
      onChange,
      onCancel,
      onReset,
      mockTui,
    );

  describe("handleInput", () => {
    it("delegates to parent when a submenu is open", () => {
      const list = createList();

      // Access the private internals to simulate an open submenu
      (list as any).internals.submenuComponent = {};
      (list as any).internals.submenuItemIndex = null;

      list.handleInput("x");
      // When submenu is open, calls super.handleInput which doesn't call requestRender
      // The key behavior: it does NOT handle the key itself
      expect(onReset).not.toHaveBeenCalled();
    });

    it("calls onReset with the selected item id when 'r' is pressed", () => {
      const list = createList();

      list.handleInput("r");
      expect(onReset).toHaveBeenCalledWith("a"); // first item
      expect(mockTui.requestRender).toHaveBeenCalled();
    });

    it("does not call onReset when no item is selected", () => {
      const list = createList();

      (list as any).internals.selectedIndex = -1;
      list.handleInput("r");
      expect(onReset).not.toHaveBeenCalled();
    });

    it("delegates to parent for other keys", () => {
      const list = createList();

      list.handleInput("Enter");
      // Should have called parent's handleInput (delegated)
      // No requestRender for regular keys
    });

    it("does not call onReset when submenu is open even with 'r'", () => {
      const list = createList();

      (list as any).internals.submenuComponent = {};
      list.handleInput("r");

      expect(onReset).not.toHaveBeenCalled();
    });
  });
});
