import { BooleanSettingsItem } from "./booleanSettingsItem";

export class ShowServerUrlsSettingsItem extends BooleanSettingsItem {
  static get defaultValue(): boolean {
    return true;
  }

  constructor() {
    super(
      "showServerUrls",
      "Show server URLs",
      "Show [Server: <url>] in /models (next open)",
      ShowServerUrlsSettingsItem.defaultValue,
    );
  }
}
