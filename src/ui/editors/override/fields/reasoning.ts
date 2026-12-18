import { FIELDS } from "../../../strings";
import { BooleanField } from "../../fields/booleanField";

/** The override's `reasoning` flag (finite: true/false, default true). */
export class ReasoningField extends BooleanField {
  constructor() {
    super("reasoning", FIELDS.reasoning);
  }
}
