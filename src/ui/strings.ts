import { LLAMA_SERVER_URL } from "../constants";

/**
 * Shared user-facing wording for the UI editors. Centralizing these keeps
 * every concept named consistently across row labels, dialog titles,
 * prompts, descriptions and hints — e.g. `Pattern` always carries the
 * `'startsWith'` matching note, so the field is never ambiguous.
 */

/** Definition of one editable field, as shown to the user. */
export interface Field {
  /** Term for the field, used as `SettingItem` label and composed into
   * dialog titles (`Edit ${field.label}`). */
  label: string;
  /** Parenthetical appended to the field's dialog prompt. */
  note?: string;
  /** Row description in the containing `SettingsList`. */
  description: string;
  /** Example value shown dim as `e.g., <placeholder>` in input dialogs. */
  placeholder?: string;
}

/** Every editable field, as shown to the user. The single source of
 * truth for a field's label, row description, dialog prompt and
 * placeholder.
 */
export const FIELDS = {
  pattern: {
    label: "Pattern",
    note: "(using 'startsWith')",
    description: "Model id prefix (longest match wins - uses 'startsWith')",
    placeholder: "qwen-3",
  },
  serverUrl: {
    label: "Server URL",
    description: "Server URL (http://host or http://host:port)",
    placeholder: LLAMA_SERVER_URL,
  },
  providerId: {
    label: "Provider ID",
    note: "(empty uses auto-detected)",
    description: "Provider ID (empty uses auto-detected)",
    placeholder: "llama-local",
  },
  displayName: {
    label: "Display name",
    description: "Custom display name",
    placeholder: "Local workstation",
  },
  modelName: {
    label: "Model name",
    description: "Override display name (empty = detected)",
    placeholder: "Llama 3 8B",
  },
  models: {
    label: "Models filter",
    note: "(empty = all models)",
    description:
      "Which models Pi sees (plain name = allowlist, -name = exclude)",
    placeholder: "llama-3-8b or -llama",
  },
  inputCost: {
    label: "Input cost",
    note: "(per 1M tokens)",
    description: "Token cost per 1M input tokens",
    placeholder: "0.15",
  },
  outputCost: {
    label: "Output cost",
    note: "(per 1M tokens)",
    description: "Token cost per 1M output tokens",
    placeholder: "0.6",
  },
  cacheReadCost: {
    label: "Cache read cost",
    note: "(per 1M tokens)",
    description: "Token cost per 1M cached tokens (read)",
    placeholder: "0.01",
  },
  cacheWriteCost: {
    label: "Cache write cost",
    note: "(per 1M tokens)",
    description: "Token cost per 1M cached tokens (write)",
    placeholder: "0.02",
  },
  capabilities: {
    label: "Capabilities",
    description: "Model capabilities (replaces detected)",
  },
  reasoning: {
    label: "Reasoning",
    description: "Is this a reasoning model? (true = default)",
  },
  contextSize: {
    label: "Context size",
    note: "(0 = autodetect)",
    description: "Override detected context size (0 = autodetect)",
    placeholder: "32768",
  },
  maxTokens: {
    label: "Max tokens",
    note: "(0 = autodetect)",
    description: "Override max generation tokens (0 = autodetect)",
    placeholder: "4096",
  },
  samplingParams: {
    label: "Sampling params",
    description: "Temperature, top_k, top_p, min_p, penalties, seed",
  },
  samplingParamsTemperature: {
    label: "Temperature",
    description: "Sampling temperature",
    placeholder: "—",
  },
  samplingParamsTopK: {
    label: "Top-k",
    description: "Top-k sampling",
    placeholder: "—",
  },
  samplingParamsTopP: {
    label: "Top-p",
    description: "Top-p sampling",
    placeholder: "—",
  },
  samplingParamsMinP: {
    label: "Min-p",
    description: "Min-p sampling",
    placeholder: "—",
  },
  samplingParamsRepeatPenalty: {
    label: "Repeat penalty",
    description: "Repeat penalty",
    placeholder: "—",
  },
  samplingParamsPresencePenalty: {
    label: "Presence penalty",
    description: "Presence penalty",
    placeholder: "—",
  },
  samplingParamsFrequencyPenalty: {
    label: "Frequency penalty",
    description: "Frequency penalty",
    placeholder: "—",
  },
  samplingParamsSeed: {
    label: "Seed",
    description: "Random seed for reproducible sampling (-1 = random)",
    placeholder: "—",
  },
} as const satisfies Record<string, Field>;

/** Dialog prompt for a field: the `label` plus its parenthetical `note`
 * (or an overriding note, e.g. the add-server wizard's "(optional)"). */
export class FieldMessages {
  static of(field: Field, note = field.note): string {
    return note ? `${field.label} ${note}` : field.label;
  }
}

/**
 * Dialog titles. `edit` composes the shared `Edit <term>` title so the
 * phrasing stays uniform across all field submenus; `addServerStep`
 * formats the add-server wizard's step counter.
 */
export const TITLES = {
  edit: (term: string) => `Edit ${term}`,
  addServerStep: (step: 1 | 2 | 3) => `Add server · ${step}/3`,
  addModel: "Add model entry",
  deleteModel: "Delete model entry",
  addOverride: "Add override",
  deleteServer: "Delete server",
  deleteOverride: "Delete override",
} as const;

/** Keybinding hint lines shared by the editors' lists */
export const HINTS = {
  /** Row description for an editable server in the `/models servers` list */
  serverRow:
    "Enter: edit URL/id/name/models · (a) add server · (d) delete · Esc: done",
  /** Row description for a models-filter entry in the per-server entry list */
  modelsEntryRow: "(a) add entry · (d) delete · Esc back",
  /** Hint line when the models-filter entry list is empty */
  emptyModelEntries: "  (a) add an entry (plain name or -name) · Esc back",
  /** Row description for an override entry in the per-server entry list */
  overrideEntryRow:
    "Enter: edit fields · (a) add override · (d) delete · Esc back",
  /** Hint line when the servers list is empty (no rows → no description) */
  emptyServers: "  (a) add server · Esc done",
  /** Hint line when the override entry list is empty */
  emptyOverrideEntries: "  (a) add override · Esc back",
  /** Hint line when the overrides list is empty (no servers) */
  emptyOverrides:
    "  Use '/models servers' to add a server and customize overrides · Esc done",
  /** Row description for a server in the overrides editor */
  overrideServerRow: "Enter: edit this server's override entries",
} as const;

/**
 * Counts a noun for a row summary: `pluralize(1, "entry", "entries")` →
 * `"1 entry"`, `pluralize(3, "entry", "entries")` → `"3 entries"`.
 *
 * @param n — Count; when 1 the singular form is used.
 * @param singular — Singular form of the noun.
 * @param plural — Plural form; defaults to `singular + "s"` when omitted.
 * @returns `${n} ${noun}` with the noun in the right form.
 */
export function pluralize(
  n: number,
  singular: string,
  plural?: string,
): string {
  return `${n} ${n === 1 ? singular : (plural ?? `${singular}s`)}`;
}
