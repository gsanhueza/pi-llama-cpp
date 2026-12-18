import type { Field } from "../../../../strings";
import type { OverrideEntry } from "../../entry";
import { FloatField } from "../../../fields/floatField";

/**
 * One float leaf of the override's `samplingParams` object: extends
 * {@link FloatField} for the numeric `apply` / `remove` / `summaryPart`
 * plumbing, overriding `displayValue` to show `—` when unset (unset ≠
 * `0` for sampling params).
 */
export class SamplingParamField extends FloatField {
  readonly id: string;
  override readonly field: Field;

  constructor(
    id: string,
    override readonly property: string,
    field: Field,
  ) {
    super("samplingParams", property, field);
    this.id = id;
    this.field = field;
  }

  override displayValue(entry: OverrideEntry): string {
    const value = entry.override.samplingParams?.[this.property];
    return value !== undefined && value !== null ? String(value) : "\u2014";
  }
}
