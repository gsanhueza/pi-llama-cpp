import type { LlamaSettings } from "../../interfaces/settings";
import { SettingsItem, type ValidationResult } from "../base";

/**
 * Shared implementation for boolean on/off settings items.
 *
 * Subclasses only supply identity data (`id`, `label`, `description`,
 * default value); the on/off format/parse logic lives here once.
 */
export abstract class BooleanSettingsItem extends SettingsItem {
  readonly values = ["on", "off"];

  constructor(
    readonly id: keyof LlamaSettings & string,
    readonly label: string,
    readonly description: string,
    private readonly defaultValue: boolean,
  ) {
    super();
  }

  /**
   * Formats the current value from config into a display string.
   *
   * @param config - The llama settings read from disk.
   * @returns "on" or "off", falling back to the item's default.
   */
  format(config: LlamaSettings): string {
    return (config[this.id] ?? this.defaultValue) ? "on" : "off";
  }

  /**
   * Validates and writes a new value.
   *
   * @param _config - Unused; booleans always accept "on"/"off".
   * @param value - The committed value, "on" or "off".
   * @returns A partial config with the parsed boolean.
   */
  setConfig(_config: LlamaSettings, value: string): ValidationResult {
    return {
      valid: true,
      config: { [this.id]: value === "on" } as Partial<LlamaSettings>,
    };
  }
}
