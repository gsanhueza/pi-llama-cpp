import type { ModelOverride } from "../../../../interfaces/settings";
import { FIELDS } from "../../../strings";
import { OverrideEntry } from "../entry";
import type { InputValidator } from "./base";
import { EnumField } from "../../fields/enumField";

/** The override's `outputModalities` list (finite: fixed label options). */
export class OutputModalitiesField extends EnumField {
  readonly id = "outputModalities";
  readonly field = FIELDS.outputModalities;
  override readonly options = ["text", "text | decisions", "decisions"];

  displayValue(entry: OverrideEntry): string {
    return entry.override.outputModalities?.join(" | ") ?? "text";
  }

  readonly validate: InputValidator = (raw) =>
    this.options?.includes(raw) ? raw : null;

  apply(override: ModelOverride, value: string): void {
    override.outputModalities =
      value === "text | decisions"
        ? ["text", "decisions"]
        : value === "decisions"
          ? ["decisions"]
          : value === "text"
            ? ["text"]
            : undefined;
  }

  /** Removes the `outputModalities` key. */
  override remove(override: ModelOverride): boolean {
    const had = override.outputModalities !== undefined;
    delete override.outputModalities;
    return had;
  }

  /** Appears in the summary only when non-empty. */
  override summaryPart(override: ModelOverride): string | null {
    return override.outputModalities?.length
      ? `modalities: ${override.outputModalities.join(",")}`
      : null;
  }
}
