import { BooleanSettingsItem } from "./booleanSettingsItem";

export class EnableSSESettingsItem extends BooleanSettingsItem {
  static get defaultValue(): boolean {
    return true;
  }

  constructor() {
    super(
      "enableSSE",
      "Enable SSE",
      "Use SSE to track model loading progress (next open)",
      EnableSSESettingsItem.defaultValue,
    );
  }
}
