import { API_KEY_PLACEHOLDER, PROVIDER_PREFIX } from "../constants";

/**
 * Resolves a server's provider ID: the custom ID when set, otherwise the
 * URL-derived ID (`${PROVIDER_PREFIX}=<url>`).
 *
 * Single home for the rule shared by `Server.providerId` (runtime) and
 * `ServerDisplay.suffix` (editor display row), so the ID shown in the
 * editors can't drift from the one used at request time.
 */
export class ServerIds {
  /** The URL-derived ID: `<PROVIDER_PREFIX>=<url>`. */
  static fromUrl(url: string): string {
    return `${PROVIDER_PREFIX}=${url}`;
  }

  /** The effective provider ID: `customId` when set, else URL-derived. */
  static resolve(url: string, customId?: string): string {
    return customId ?? this.fromUrl(url);
  }

  /**
   * Resolves the API key under the same rule everywhere: try `customId`
   * first, but fall back to the URL-derived ID while its entry is still
   * the placeholder — credentials migrate from the URL-based ID when a
   * server's custom ID changes. Shared by provider registration and the
   * HTTP client so both always send the same key.
   *
   * @param resolveApiKey — Credential lookup by provider ID.
   * @param url — Server base URL (for the URL-derived fallback ID).
   * @param customId — Optional custom provider ID.
   * @returns The resolved API key.
   */
  static resolveKey(
    resolveApiKey: (id: string) => string,
    url: string,
    customId?: string,
  ): string {
    if (customId) {
      const key = resolveApiKey(customId);
      if (key !== API_KEY_PLACEHOLDER) return key;
    }
    return resolveApiKey(this.fromUrl(url));
  }
}
