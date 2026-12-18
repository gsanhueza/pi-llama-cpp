import { FIELDS } from "../../../../strings";
import type { Field } from "../../../../strings";
import type { OverrideField } from "../base";
import { SamplingParamField } from "./samplingParamField";
import { SamplingParamIntField } from "./samplingParamIntField";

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
      ? new SamplingParamIntField(`samplingParams.${property}`, property, field)
      : new SamplingParamField(`samplingParams.${property}`, property, field),
);
