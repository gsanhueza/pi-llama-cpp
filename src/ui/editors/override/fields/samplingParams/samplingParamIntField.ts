import type { Field } from "../../../../strings";
import type { OverrideEntry } from "../../entry";
import { IntField } from "../../../fields/intField";

/**
 * Integer sampling leaf (`top_k`, `seed`): extends `IntField` (validated
 * whole-number input, numeric apply/remove/summaryPart) with the same
 * `—`-when-unset display as {@link SamplingParamField} — unset ≠ `0`
 * for sampling params, unlike `contextSize`/`maxTokens` where `0` is
 * meaningful.
 */
export class SamplingParamIntField extends IntField {
  readonly id: string;
  override readonly field: Field;

  constructor(id: string, property: string, field: Field) {
    super("samplingParams", property, field);
    this.id = id;
    this.field = field;
  }

  override displayValue(entry: OverrideEntry): string {
    const value = entry.override.samplingParams?.[this.property];
    return value !== undefined && value !== null ? String(value) : "\u2014";
  }
}
