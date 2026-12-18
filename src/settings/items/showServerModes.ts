import { BooleanSettingsItem } from "./booleanSettingsItem";

export class ShowServerModesSettingsItem extends BooleanSettingsItem {
  static get defaultValue(): boolean {
    return false;
  }

  constructor() {
    super(
      "showServerModes",
      "Show server modes",
      "Show the server type, e.g. (router), next to URLs",
      ShowServerModesSettingsItem.defaultValue,
    );
  }
}
