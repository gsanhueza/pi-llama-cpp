import { describe, expect, it } from "vitest";
import type { ModelOverride } from "../../../src/interfaces/settings";
import { NameField } from "../../../src/ui/editors/override/fields/name";
import { OverrideEntry } from "../../../src/ui/editors/override/entry";

describe("NameField", () => {
  const field = new NameField();

  it("has the correct id and type", () => {
    expect(field.id).toBe("name");
    expect(field.type).toBe("input");
  });

  it("shows '—' when name is undefined", () => {
    const entry = new OverrideEntry("gpt-*", {});
    expect(field.displayValue(entry)).toBe("—");
  });

  it("shows the name when set", () => {
    const entry = new OverrideEntry("gpt-*", { name: "Llama 3 8B" });
    expect(field.displayValue(entry)).toBe("Llama 3 8B");
  });

  it("accepts non-empty trimmed values", () => {
    expect(field.validate("Llama")).toBe("Llama");
    expect(field.validate("  Llama  ")).toBe("Llama");
  });

  it("returns null for empty or whitespace-only input", () => {
    expect(field.validate("")).toBeNull();
    expect(field.validate("   ")).toBeNull();
  });

  it("sets a trimmed name", () => {
    const override: ModelOverride = {};
    field.apply(override, "  Llama  ");
    expect(override.name).toBe("Llama");
  });

  it("deletes name on empty value", () => {
    const override: ModelOverride = { name: "Llama" };
    field.apply(override, "");
    expect(override.name).toBeUndefined();
  });

  it("removes the name key and returns true when present", () => {
    const override: ModelOverride = { name: "Llama" };
    const removed = field.remove(override);
    expect(removed).toBe(true);
    expect(override.name).toBeUndefined();
  });

  it("returns false on remove when name is unset", () => {
    const override: ModelOverride = {};
    expect(field.remove(override)).toBe(false);
  });

  it("appears in the summary only when set", () => {
    expect(field.summaryPart({})).toBeNull();
    expect(field.summaryPart({ name: "Llama" })).toBe("name: Llama");
  });
});
