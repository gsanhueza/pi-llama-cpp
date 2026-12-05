import { readFile, rename, writeFile } from "node:fs/promises";

/**
 * Read/write access to a settings.json file on behalf of this extension.
 * Owns serialization of writes and atomicity; knows nothing about pi's
 * SettingsManager.
 */
export class SettingsStore {
  constructor(private readonly path: string) {}

  /** Exposes the resolved file path for callers that need to inspect it. */
  get projectPath(): string {
    return this.path;
  }

  /** Serializes whole-file read-modify-write cycles (last write wins). */
  private writeQueue: Promise<void> = Promise.resolve();

  /**
   * Reads and parses the whole settings file.
   * Missing file → `{}`. Invalid JSON / other IO errors → throws
   * (never swallow: the caller must not overwrite a file it couldn't read).
   */
  async read(): Promise<Record<string, unknown>> {
    let raw: string;
    try {
      raw = await readFile(this.path, "utf-8");
    } catch (err: any) {
      if (err?.code === "ENOENT") return {};
      throw err;
    }
    try {
      return JSON.parse(raw) as Record<string, unknown>;
    } catch (err) {
      throw new Error(`Cannot parse ${this.path}: ${err}`);
    }
  }

  /** Serializes (2-space indent) and writes atomically via temp file + rename. */
  private async write(root: Record<string, unknown>): Promise<void> {
    const tmp = `${this.path}.tmp`;
    await writeFile(tmp, JSON.stringify(root, null, 2), "utf-8");
    await rename(tmp, this.path);
  }

  /**
   * Read-modify-write of one top-level key, queued so concurrent calls
   * apply in order (last write wins) instead of racing on the whole file.
   * Rejects if read or write fails; the queue itself never gets poisoned.
   */
  updateKey(key: string, update: (current: unknown) => unknown): Promise<void> {
    const run = async () => {
      const root = await this.read();
      root[key] = update(root[key]);
      await this.write(root);
    };
    const result = this.writeQueue.then(run, run);
    // Detach: a failed update must not poison the queue — but keep chaining
    // on `result` so queued updates stay serialized behind it.
    this.writeQueue = result.catch(() => {});
    return result;
  }
}
