import { describe, expect, it } from "vitest";
import { Mode } from "../../src/enums/mode";
import type {
  DataProperty,
  ModelsEndpoint,
} from "../../src/interfaces/endpoints/models";
import type {
  LlamaSwapPropsError,
  PropsEndpoint,
} from "../../src/interfaces/endpoints/props";
import { detectMode } from "../../src/servers/detectMode";

const routerProps: PropsEndpoint = {
  role: "router",
  max_instances: 2,
  models_autoload: false,
  model_alias: "",
  model_path: "",
  default_generation_settings: {},
  ui_settings: {},
  build_info: "",
  cors_proxy_enabled: false,
};

const llamaSwapProps: LlamaSwapPropsError = {
  src: "llama-swap",
  error: {
    message: "no model id could be identified",
    type: "invalid_request_error",
    param: null,
    code: "not_found",
  },
};

const singleProps = {
  ...routerProps,
  role: undefined,
} as Partial<PropsEndpoint>;

const data = (first: Partial<DataProperty>): ModelsEndpoint["data"] => [
  first as DataProperty,
];

describe("detectMode", () => {
  it("should detect LLAMASWAP when /props carries the llama-swap discriminator", () => {
    expect(detectMode(llamaSwapProps, data({ id: "m" }))).toBe(Mode.LLAMASWAP);
  });

  it("should detect ROUTER when /props reports a router role", () => {
    expect(detectMode(routerProps, data({ id: "m" }))).toBe(Mode.ROUTER);
  });

  it("should detect LEGACY when the first model carries max_model_len", () => {
    expect(
      detectMode(
        singleProps as PropsEndpoint | LlamaSwapPropsError,
        data({ id: "m", max_model_len: 4096 } as Record<string, unknown>),
      ),
    ).toBe(Mode.LEGACY);
  });

  it("should detect LEGACY from the legacy props shape without build_info", () => {
    // Old llama.cpp builds: props carries model_path/model_alias but no build_info
    const legacyProps = {
      model_alias: "/models/granite.gguf",
      model_path: "/models/granite.gguf",
      default_generation_settings: { n_ctx: 4096 },
    } as unknown as PropsEndpoint;
    expect(
      detectMode(
        legacyProps,
        data({ id: "/models/granite.gguf", max_model_len: 4000 } as Record<
          string,
          unknown
        >),
      ),
    ).toBe(Mode.LEGACY);
  });

  it("should fall back to SINGLE for the legacy props shape without max_model_len", () => {
    const legacyProps = {
      model_alias: "/models/granite.gguf",
      model_path: "/models/granite.gguf",
    } as unknown as PropsEndpoint;
    expect(detectMode(legacyProps, data({ id: "/models/granite.gguf" }))).toBe(
      Mode.SINGLE,
    );
  });

  it("should fall back to SINGLE otherwise", () => {
    expect(
      detectMode(
        singleProps as PropsEndpoint | LlamaSwapPropsError,
        data({ id: "m" }),
      ),
    ).toBe(Mode.SINGLE);
  });

  it("should return SINGLE for an empty models list", () => {
    expect(
      detectMode(singleProps as PropsEndpoint | LlamaSwapPropsError, []),
    ).toBe(Mode.SINGLE);
  });

  it("should return UNMANAGED when /props fetch failed (undefined)", () => {
    expect(detectMode(undefined, data({ id: "m" }))).toBe(Mode.GENERIC);
  });

  it("should return UNMANAGED for an unrecognized props shape", () => {
    // JSON catch-all: resolves 200 but carries no llama.cpp discriminator
    expect(
      detectMode(
        { status: "ok" } as unknown as PropsEndpoint,
        data({ id: "m" }),
      ),
    ).toBe(Mode.GENERIC);
  });

  it("should still detect LLAMASWAP/ROUTER before the shape gate", () => {
    // Even with an empty models list, the discriminators win
    expect(
      detectMode(llamaSwapProps as PropsEndpoint | LlamaSwapPropsError, []),
    ).toBe(Mode.LLAMASWAP);
    expect(
      detectMode(routerProps as PropsEndpoint | LlamaSwapPropsError, []),
    ).toBe(Mode.ROUTER);
  });
});
