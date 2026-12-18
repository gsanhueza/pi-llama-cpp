import { describe, expect, it } from "vitest";
import type { FloatField } from "../../../src/ui/editors/fields/floatField";
import { SAMPLING_PARAM_FIELDS } from "../../../src/ui/editors/override/fields/samplingParams";
import { SamplingParamsGroupField } from "../../../src/ui/editors/override/fields/samplingParams/group";
import { OverrideEntry } from "../../../src/ui/editors/override/entry";

// ─── Temperature leaf (FloatField) ─────────────────────────────────────
// ─── Temperature edge cases (already covered generically in
// ─── samplingParamsFields.test.ts — only unique branches here) ──────────────

describe("FloatField (temperature) edge cases", () => {
  const field = SAMPLING_PARAM_FIELDS.find(
    (f) => f.id === "temperature",
  )! as FloatField;

  it("displayValue returns — when the stored value is null", () => {
    const entry = new OverrideEntry("gpt-*", {
      samplingParams: { temperature: null as unknown as number },
    });
    expect(field.displayValue(entry)).toBe("—");
  });

  it("validate trims surrounding whitespace", () => {
    expect(field.validate("  0.7  ")).toBe("0.7");
  });

  it("apply preserves other params when setting temperature", () => {
    const override: Parameters<typeof field.apply>[0] = {
      samplingParams: { top_p: 0.9 },
    };
    field.apply(override, "0.3");
    expect(override.samplingParams).toEqual({ top_p: 0.9, temperature: 0.3 });
  });

  it("remove keeps other params and leaves an empty samplingParams object", () => {
    const override: Parameters<typeof field.remove>[0] = {
      samplingParams: { temperature: 0.7, top_p: 0.9 },
    };
    expect(field.remove(override)).toBe(true);
    expect(override.samplingParams).toEqual({ top_p: 0.9 });
  });

  it("summaryPart returns the param line when set and null when not", () => {
    expect(field.summaryPart({ samplingParams: { temperature: 0.7 } })).toBe(
      "temperature: 0.7",
    );
    expect(field.summaryPart({})).toBeNull();
  });
});

// ─── IntField leaves (top_k / seed) ─────────────────────────────

describe("IntField leaves (top_k / seed)", () => {
  const fields = ["top_k", "seed"].map(
    (key) => SAMPLING_PARAM_FIELDS.find((f) => f.id === key)! as FloatField,
  );

  it("validates integer input", () => {
    for (const field of fields) {
      expect(field.validate("40")).toBe("40");
      expect(field.validate("-1")).toBe("-1");
    }
  });

  it("rejects non-numeric input instead of passing it through", () => {
    for (const field of fields) {
      expect(field.validate("abc")).toBeNull();
      expect(field.validate("Infinity")).toBeNull();
      expect(field.validate("1.5")).toBeNull();
      expect(field.validate("")).toBeNull();
    }
  });

  it("apply no longer deletes the key on garbage input", () => {
    const field = fields[0];
    const override: Parameters<typeof field.apply>[0] = {
      samplingParams: { top_k: 40 },
    };
    expect(field.validate("abc")).toBeNull();
    expect(override.samplingParams?.top_k).toBe(40);
  });

  it("stores a committed 0 (zero is valid for nested targets)", () => {
    const floatField = SAMPLING_PARAM_FIELDS.find(
      (f) => f.id === "temperature",
    )! as FloatField;
    const override: Parameters<typeof floatField.apply>[0] = {};
    floatField.apply(override, "0");
    expect(override.samplingParams).toEqual({ temperature: 0 });
    expect(floatField.displayValue(new OverrideEntry("x", override))).toBe("0");

    const intField = fields[0];
    const intOverride: Parameters<typeof intField.apply>[0] = {};
    intField.apply(intOverride, "0");
    expect(intOverride.samplingParams).toEqual({ top_k: 0 });
  });

  it("keeps the same ids as before the collapse", () => {
    expect(SAMPLING_PARAM_FIELDS.map((f) => f.id)).toEqual([
      "temperature",
      "top_k",
      "top_p",
      "min_p",
      "repeat_penalty",
      "presence_penalty",
      "frequency_penalty",
      "seed",
    ]);
  });
});

// ─── SamplingParamsGroupField ─────────────────────────────────────────────

describe("SamplingParamsGroupField", () => {
  const field = new SamplingParamsGroupField();

  describe("displayValue", () => {
    it("returns — when samplingParams is absent", () => {
      const entry = new OverrideEntry("gpt-*", {});
      expect(field.displayValue(entry)).toBe("—");
    });

    it("returns — when samplingParams is empty", () => {
      const entry = new OverrideEntry("gpt-*", { samplingParams: {} });
      expect(field.displayValue(entry)).toBe("—");
    });

    it("returns a count when params are set", () => {
      const entry = new OverrideEntry("gpt-*", {
        samplingParams: { temperature: 0.7, top_p: 0.9 },
      });
      expect(field.displayValue(entry)).toBe("2 params set");
    });
  });

  describe("validate", () => {
    it("always returns null (inert field)", () => {
      expect(field.validate("anything")).toBeNull();
    });
  });

  describe("remove", () => {
    it("removes samplingParams and returns true when present", () => {
      const override: Parameters<typeof field.remove>[0] = {
        samplingParams: { temperature: 0.7 },
      };
      expect(field.remove(override)).toBe(true);
      expect(override.samplingParams).toBeUndefined();
    });

    it("returns false when samplingParams is absent", () => {
      const override: Parameters<typeof field.remove>[0] = {};
      expect(field.remove(override)).toBe(false);
    });
  });

  describe("summaryPart", () => {
    it("returns the param count when params are set", () => {
      expect(field.summaryPart({ samplingParams: { temperature: 0.7 } })).toBe(
        "samplingParams: 1 param",
      );
    });

    it("returns null when samplingParams is absent or empty", () => {
      expect(field.summaryPart({})).toBeNull();
      expect(field.summaryPart({ samplingParams: {} })).toBeNull();
    });
  });
});
