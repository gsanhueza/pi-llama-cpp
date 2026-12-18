import { FIELDS } from "../../../../strings";
import type { Field } from "../../../../strings";
import type { OverrideField } from "../base";
import { FloatField } from "../../../fields/floatField";
import { IntField } from "../../../fields/intField";

/** Sampling param leaf specs: [key, FIELDS entry, is integer] */
const SAMPLING_PARAM_SPECS: [string, Field, boolean?][] = [
  ["temperature", FIELDS.samplingParamsTemperature],
  ["top_k", FIELDS.samplingParamsTopK, true],
  ["top_p", FIELDS.samplingParamsTopP],
  ["min_p", FIELDS.samplingParamsMinP],
  ["repeat_penalty", FIELDS.samplingParamsRepeatPenalty],
  ["presence_penalty", FIELDS.samplingParamsPresencePenalty],
  ["frequency_penalty", FIELDS.samplingParamsFrequencyPenalty],
  ["seed", FIELDS.samplingParamsSeed, true],
];

/** All sampling param fields, in a logical grouping order. */
export const SAMPLING_PARAM_FIELDS: OverrideField[] = SAMPLING_PARAM_SPECS.map(
  ([property, field, isInt]) =>
    isInt
      ? new IntField("samplingParams", property, field)
      : new FloatField("samplingParams", property, field),
);
