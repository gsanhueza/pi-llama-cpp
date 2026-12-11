import type { ModelOverride } from "../../../../interfaces/settings";
import { FIELDS } from "../../../strings";
import { OverrideEntry } from "../entry";
import type { InputValidator } from "./base";
import { StringField } from "../../fields/stringField";

/**
 * The override's `name`: a free-text display name replacing the
 * alias-based name reported by the server.
 */
export class NameField extends StringField {
  readonly id = "name";
  readonly field = FIELDS.modelName;

  displayValue(entry: OverrideEntry): string {
    return entry.override.name ?? "—";
  }

  /** Empty input removes the key (falls back to detection). */
  readonly validate: InputValidator = (raw) => {
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
  };

  apply(override: ModelOverride, value: string): void {
    const trimmed = value.trim();
    if (trimmed.length > 0) override.name = trimmed;
    else delete override.name;
  }

  /** Removes the `name` key. */
  override remove(override: ModelOverride): boolean {
    const had = override.name !== undefined;
    delete override.name;
    return had;
  }

  /** Appears in the summary only when set. */
  override summaryPart(override: ModelOverride): string | null {
    return override.name === undefined ? null : `name: ${override.name}`;
  }
}
