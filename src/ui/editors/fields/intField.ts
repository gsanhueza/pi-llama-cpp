import type { ModelOverride } from "../../../interfaces/settings";
import { InputField } from "./inputField";
import { Field } from "../../strings";
import { OverrideEntry } from "../override/entry";
import type { InputValidator } from "../override/fields/base";

/**
 * Generic integer input field for any `ModelOverride` property.
 *
 * When `target` is null, writes to the top-level override object.
 * When set, writes to `override[target][property]`.
 *
 * `validate` accepts only whole numbers (trimmed, blank → null); the
 * default pass-through would let garbage into `apply`, which then
 * silently deletes the key instead of surfacing the invalid input.
 */
export class IntField extends InputField {
  readonly id: string;
  override readonly field: Field;

  /** Accepts only whole numbers; blank → null (no-op). */
  readonly validate: InputValidator = (raw) => {
    const trimmed = raw.trim();
    if (trimmed === "") return null;
    const n = Number(trimmed);
    return Number.isInteger(n) ? trimmed : null;
  };

  constructor(
    readonly target: string | null,
    readonly property: string,
    field: Field,
  ) {
    super();
    this.id = property;
    this.field = field;
  }

  displayValue(entry: OverrideEntry): string {
    const obj = this.target
      ? entry.override[this.target as keyof ModelOverride]
      : entry.override;
    const val = obj?.[this.property as never as keyof {}];
    return val === undefined || val === null ? "\u2014" : String(val);
  }

  /** Applies the committed value. */
  override apply(override: ModelOverride, value: string): void {
    const n = Number(value);
    if (isFinite(n)) {
      const target = this.target
        ? (override[this.target as keyof ModelOverride] as
            | Record<string, number>
            | undefined)
        : (override as Record<string, number>);
      if (target) {
        target[this.property] = n;
      } else {
        override[this.target as keyof ModelOverride] = {
          [this.property]: n,
        } as never;
      }
    } else {
      const target = this.target
        ? (override[this.target as keyof ModelOverride] as
            | Record<string, number>
            | undefined)
        : (override as Record<string, number>);
      if (target) {
        delete target[this.property];
      } else {
        delete (override as Record<string, number>)[this.property];
      }
    }
  }

  /** Removes the field's key. */
  override remove(override: ModelOverride): boolean {
    const target = this.target
      ? (override[this.target as keyof ModelOverride] as
          | Record<string, number>
          | undefined)
      : (override as Record<string, number>);
    const had = target?.[this.property] !== undefined;
    if (target) {
      delete target[this.property];
    } else {
      delete (override as Record<string, number>)[this.property];
    }
    return had;
  }

  /** Appears in the summary only when set. */
  override summaryPart(override: ModelOverride): string | null {
    const obj = this.target
      ? (override[this.target as keyof ModelOverride] as
          | Record<string, number>
          | undefined)
      : (override as Record<string, number>);
    const value = obj?.[this.property as never as keyof {}];
    return value === undefined ? null : `${this.property}: ${value}`;
  }
}
