import { describe, expect, it } from "vitest";
import { Mode } from "../../src/enums/mode";
import { supportsModelLifecycle } from "../../src/utils/lifecycle";

describe("supportsModelLifecycle", () => {
  it("returns true for router servers", () => {
    expect(supportsModelLifecycle(Mode.ROUTER)).toBe(true);
  });

  it("returns true for llama-swap servers", () => {
    expect(supportsModelLifecycle(Mode.LLAMASWAP)).toBe(true);
  });

  it("returns false for single servers", () => {
    expect(supportsModelLifecycle(Mode.SINGLE)).toBe(false);
  });

  it("returns false for legacy servers", () => {
    expect(supportsModelLifecycle(Mode.LEGACY)).toBe(false);
  });
});
