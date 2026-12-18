import { BooleanSettingsItem } from "./booleanSettingsItem";

export class AutoloadOnMessageSettingsItem extends BooleanSettingsItem {
  static get defaultValue(): boolean {
    return true;
  }

  constructor() {
    super(
      "autoloadOnMessage",
      "Autoload on message",
      "Auto-load the selected model when you send a message (immediate)",
      AutoloadOnMessageSettingsItem.defaultValue,
    );
  }
}
