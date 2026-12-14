import type { LlamaSettings } from "../../interfaces/settings";
import { SettingsItem, type ValidationResult } from "../base";
import { CTX_PRESETS } from "../options";

/**
 * Fallback context size for models whose context the server doesn't report.
 * Applied after per-model overrides and server detection.
 */
export class FallbackContextSizeSettingsItem extends SettingsItem<number> {
  readonly id = "fallbackContextSize";
  readonly label = "Fallback context";
  readonly description =
    "Context used when the server doesn't report one (next scan)";
  readonly values = CTX_PRESETS.map(String);

  static get defaultValue(): number {
    return 128000;
  }

  format(config: LlamaSettings): string {
    const value =
      config[this.id] ?? FallbackContextSizeSettingsItem.defaultValue;
    return String(value);
  }

  /**
   * Validates and stores a context size. Accepts any non-negative integer;
   * `0` is valid and used as-is.
   *
   * @param _config — The current settings (unused; single scalar field).
   * @param value — The user-provided value.
   * @returns A partial config on success, or the validation errors.
   */
  setConfig(_config: LlamaSettings, value: string): ValidationResult {
    const parsed = Number(value.trim());
    if (value.trim() === "" || !Number.isInteger(parsed) || parsed < 0) {
      return {
        valid: false,
        errors: [`Invalid context size: "${value}"`],
      };
    }
    return {
      valid: true,
      config: { fallbackContextSize: parsed },
    };
  }
}
