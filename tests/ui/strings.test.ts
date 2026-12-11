import { describe, expect, it } from "vitest";

import { pluralize } from "../../src/ui/strings";

describe("pluralize", () => {
  it("uses the singular for 1", () => {
    expect(pluralize(1, "entry", "entries")).toBe("1 entry");
    expect(pluralize(1, "param")).toBe("1 param");
  });

  it("uses the exact plural when given", () => {
    expect(pluralize(2, "entry", "entries")).toBe("2 entries");
    expect(pluralize(0, "entry", "entries")).toBe("0 entries");
  });

  it("appends s when no plural is given", () => {
    expect(pluralize(3, "model")).toBe("3 models");
    expect(pluralize(0, "param")).toBe("0 params");
  });
});
