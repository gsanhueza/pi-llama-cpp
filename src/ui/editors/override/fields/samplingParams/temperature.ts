import { FIELDS } from "../../../../strings";
import { FloatField } from "../../../fields/floatField";
import { OverrideEntry } from "../../entry";

/** Temperature field: float, range [0, ∞), default 1.0. */
export class TemperatureField extends FloatField {
  readonly id = "samplingParams.temperature";
  readonly field = FIELDS.samplingParamsTemperature;

  constructor() {
    super("samplingParams", "temperature", FIELDS.samplingParamsTemperature);
  }

  override displayValue(entry: OverrideEntry): string {
    const value = entry.override.samplingParams?.temperature;
    return value !== undefined && value !== null ? String(value) : "\u2014";
  }
}
