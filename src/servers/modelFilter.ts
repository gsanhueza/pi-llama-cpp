import { warnUser } from "../ui/notifyMessages";

/**
 * Pure allowlist/denylist filtering of server-reported model IDs against
 * the `llamaSettings.servers[].models` setting. No `Server` state — a
 * directly testable unit.
 */
export class ModelFilter {
  /**
   * Applies the `llamaSettings.servers[].models` filter to a server's
   * reported model IDs. Plain entries are an allowlist (replacing the
   * reported list); `-name` entries remove from the current list, in
   * order; a `+name` or non-string entry makes the whole array malformed
   * (fail-soft: all reported models kept). An empty array keeps zero
   * models. Entries that match nothing are dropped with a warning —
   * notably a fully-unmatched allowlist keeps zero models, not all.
   *
   * @param reported — The model IDs the server reported.
   * @param entries — The `models` filter, or `undefined` when not set.
   * @returns The model IDs to keep, and warnings to surface.
   */
  static applyModelFilter(
    reported: string[],
    entries: readonly unknown[] | undefined,
  ): { kept: string[]; warnings: string[] } {
    const warnings: string[] = [];
    if (entries === undefined) return { kept: reported, warnings };

    if (
      !Array.isArray(entries) ||
      entries.some((e) => typeof e !== "string" || e.startsWith("+"))
    ) {
      warnings.push(
        warnUser(
          `Ignoring invalid models filter (takes plain names or -name entries): ${JSON.stringify(entries)}`,
        ),
      );
      return { kept: reported, warnings };
    }

    if (entries.length === 0) return { kept: [], warnings };

    const reportedSet = new Set(reported);
    // Entries that refer to a model the server actually reported; the
    // rest are dropped with a warning (e.g. a typo, or a swapped model).
    const valid = entries.filter((e) =>
      e.startsWith("-") ? reportedSet.has(e.slice(1)) : reportedSet.has(e),
    );
    for (const e of entries) {
      if (!valid.includes(e)) {
        warnings.push(
          warnUser(`Ignoring models entry '${e}' (matches no reported model)`),
        );
      }
    }

    // Plain entries replace the reported list; only -name entries modify
    // it. The base is decided from the original entries (not the valid
    // ones) so a fully-unmatched allowlist keeps zero models, not all.
    let kept = entries.some((e) => !e.startsWith("-"))
      ? valid.filter((e) => !e.startsWith("-"))
      : [...reported];
    for (const e of valid) {
      if (!e.startsWith("-")) continue;
      kept = kept.filter((m) => m !== e.slice(1));
    }
    return { kept: [...new Set(kept)], warnings };
  }
}
