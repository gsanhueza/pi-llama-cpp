import type { LlamaSettings } from "../../interfaces/settings";
import { SettingsItem, type ValidationResult } from "../base";

export class ShowServerModesSettingsItem extends SettingsItem<boolean> {
  readonly id = "showServerModes";
  readonly label = "Show server modes";
  readonly description = "Show the server type, e.g. (router), next to URLs";
  readonly values = ["on", "off"];

  static get defaultValue(): boolean {
    return false;
  }

  format(config: LlamaSettings): string {
    return (config[this.id] ?? ShowServerModesSettingsItem.defaultValue)
      ? "on"
      : "off";
  }

  setConfig(_config: LlamaSettings, value: string): ValidationResult {
    return {
      valid: true,
      config: { showServerModes: value === "on" },
    };
  }
}
