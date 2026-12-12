import { describe, expect, it, vi } from "vitest";
import { ServerFactory } from "../../src/servers/serverFactory";
import { ServerStatus } from "../../src/enums/serverStatus";
import { GenericServer } from "../../src/servers/genericServer";
import { RouterServer } from "../../src/servers/routerServer";
import { LegacyServer } from "../../src/servers/legacyServer";
import { makeResolverStub } from "../mocks/settings";

/** Builds a fetchFn that returns the given response impl. */
const stubFetch = (
  impl: (url: string, init?: RequestInit) => Promise<unknown>,
) => vi.fn(impl as typeof globalThis.fetch);

describe("ServerFactory.create", () => {
  it("should resolve the URL-based provider ID when customId is unset", async () => {
    const resolver = makeResolverStub({
      resolveApiKey: vi.fn((id) =>
        id === "llama-server=http://127.0.0.1:9931"
          ? "my-secret-key"
          : "placeholder",
      ),
      resolveHeaders: vi.fn(() => ({})),
    });

    const factory = new ServerFactory();
    const result = await factory.create(
      resolver,
      { baseUrl: "http://127.0.0.1:9931" },
      1000,
      stubFetch(async (url: string, init?: RequestInit) => {
        if (url.includes("/health"))
          return { ok: true, status: 200, json: async () => ({}) };
        const headers = init?.headers as Record<string, string> | undefined;
        if (headers?.Authorization === "Bearer my-secret-key")
          return {
            ok: true,
            status: 200,
            json: async () => ({
              data: [{ id: "gguf-model.gguf", aliases: ["llama"] }],
            }),
          };
        return { ok: false, status: 401, json: async () => ({}) };
      }),
    );

    expect(result.status).toBe(ServerStatus.READY);
    expect(resolver.resolveApiKey).toHaveBeenCalledWith(
      "llama-server=http://127.0.0.1:9931",
    );
  });

  it("should prefer customId over URL-derived ID for key resolution", async () => {
    const resolver = makeResolverStub({
      resolveApiKey: vi.fn((id) =>
        id === "my-custom-id" ? "custom-key" : "placeholder",
      ),
      resolveHeaders: vi.fn(() => ({})),
    });

    const factory = new ServerFactory();
    await factory.create(
      resolver,
      { baseUrl: "http://127.0.0.1:9931", customId: "my-custom-id" },
      1000,
      stubFetch(async (url: string, init?: RequestInit) => {
        if (url.includes("/health"))
          return { ok: true, status: 200, json: async () => ({}) };
        const headers = init?.headers as Record<string, string> | undefined;
        if (headers?.Authorization === "Bearer custom-key")
          return {
            ok: true,
            status: 200,
            json: async () => ({
              data: [{ id: "gguf-model.gguf", aliases: ["llama"] }],
            }),
          };
        return { ok: false, status: 401, json: async () => ({}) };
      }),
    );

    expect(resolver.resolveApiKey).toHaveBeenCalledWith("my-custom-id");
  });

  it("should report UNREACHABLE when /v1/models responds 200 without a data array", async () => {
    const resolver = makeResolverStub();

    const factory = new ServerFactory();
    const result = await factory.create(
      resolver,
      { baseUrl: "http://127.0.0.1:9931" },
      1000,
      stubFetch(async (url: string) => {
        if (url.includes("/health"))
          return { ok: true, status: 200, json: async () => ({}) };
        // Backend down behind a proxy: 200 but no OpenAI-shaped body
        return { ok: true, status: 200, json: async () => ({ models: [] }) };
      }),
    );

    expect(result.status).toBe(ServerStatus.UNREACHABLE);
    expect(result.server).toBeNull();
  });

  it("should create a GenericServer when /props rejects (SPA catch-all HTML)", async () => {
    const resolver = makeResolverStub();

    const factory = new ServerFactory();
    const result = await factory.create(
      resolver,
      { baseUrl: "http://127.0.0.1:9931" },
      1000,
      stubFetch(async (url: string) => {
        if (url.includes("/health"))
          return { ok: true, status: 200, json: async () => ({}) };
        if (url.includes("/props"))
          // HTML body: json() throws → rejection → UNMANAGED
          return {
            ok: true,
            status: 200,
            json: async () => {
              throw new SyntaxError("Unexpected token '<'");
            },
          };
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: [{ id: "m" }] }),
        };
      }),
    );

    expect(result.status).toBe(ServerStatus.READY);
    expect(result.server).toBeInstanceOf(GenericServer);
  });

  it("should create a GenericServer when /props resolves with an unrecognized shape", async () => {
    const resolver = makeResolverStub();

    const factory = new ServerFactory();
    const result = await factory.create(
      resolver,
      { baseUrl: "http://127.0.0.1:9931" },
      1000,
      stubFetch(async (url: string) => {
        if (url.includes("/health"))
          return { ok: true, status: 200, json: async () => ({}) };
        if (url.includes("/props"))
          return {
            ok: true,
            status: 200,
            json: async () => ({ status: "ok" }),
          };
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: [{ id: "m" }] }),
        };
      }),
    );

    expect(result.status).toBe(ServerStatus.READY);
    expect(result.server).toBeInstanceOf(GenericServer);
  });

  it("should still create a RouterServer when /props reports a router role", async () => {
    const resolver = makeResolverStub();

    const factory = new ServerFactory();
    const result = await factory.create(
      resolver,
      { baseUrl: "http://127.0.0.1:9931" },
      1000,
      stubFetch(async (url: string) => {
        if (url.includes("/health"))
          return { ok: true, status: 200, json: async () => ({}) };
        if (url.includes("/props"))
          return {
            ok: true,
            status: 200,
            json: async () => ({ role: "router", build_info: "b1" }),
          };
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: [{ id: "m" }] }),
        };
      }),
    );

    expect(result.status).toBe(ServerStatus.READY);
    expect(result.server).toBeInstanceOf(RouterServer);
  });

  it("should create a LegacyServer when /props has the legacy llama.cpp shape (no build_info)", async () => {
    // Replicates the old llama.cpp build whose /v1/models is public while
    // /props requires the key: props resolves, but carries no build_info —
    // only the pre-build_info shape (model_path/model_alias).
    const resolver = makeResolverStub();

    const factory = new ServerFactory();
    const result = await factory.create(
      resolver,
      { baseUrl: "http://127.0.0.1:9931" },
      1000,
      stubFetch(async (url: string) => {
        if (url.includes("/health"))
          return { ok: true, status: 200, json: async () => ({}) };
        if (url.includes("/props"))
          return {
            ok: true,
            status: 200,
            json: async () => ({
              model_alias: "/models/granite.gguf",
              model_path: "/models/granite.gguf",
              default_generation_settings: { n_ctx: 4096 },
              n_ctx: 4096,
              total_slots: 1,
            }),
          };
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [{ id: "/models/granite.gguf", max_model_len: 4000 }],
          }),
        };
      }),
    );

    expect(result.status).toBe(ServerStatus.READY);
    expect(result.server).toBeInstanceOf(LegacyServer);
  });

  it("should reject a guarded legacy server when the key is wrong", async () => {
    // Legacy servers keep /v1/models open while guarding /props, so the
    // models probe passes — the props 401 is what catches the wrong key.
    const resolver = makeResolverStub();

    const factory = new ServerFactory();
    const result = await factory.create(
      resolver,
      { baseUrl: "http://127.0.0.1:8080" },
      1000,
      stubFetch(async (url: string) => {
        if (url.includes("/health"))
          return { ok: true, status: 200, json: async () => ({}) };
        if (url.includes("/props"))
          return {
            ok: false,
            status: 401,
            json: async () => ({
              error: {
                message: "Invalid API Key",
                type: "authentication_error",
                code: 401,
              },
            }),
          };
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [{ id: "/models/granite.gguf", max_model_len: 32768 }],
          }),
        };
      }),
    );

    expect(result.status).toBe(ServerStatus.UNAUTHORIZED);
    expect(result.server).toBeNull();
  });
});
