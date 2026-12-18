import { BooleanSettingsItem } from "./booleanSettingsItem";

export class ReactToModelSelectSettingsItem extends BooleanSettingsItem {
  static get defaultValue(): boolean {
    return true;
  }

  constructor() {
    super(
      "reactToModelSelect",
      "React to model selection",
      "Load the model when you pick it in Pi (immediate)",
      ReactToModelSelectSettingsItem.defaultValue,
    );
  }
}
