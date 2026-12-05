import type { Model } from "../models/model";

/**
 * Tracks models whose load is currently in flight.
 *
 * Shared between `EventManager` (which adds/removes as loads start and
 * finish) and `/models reload` (which pre-populates the set so the
 * session-switch guard fires before the first load even starts). Loads run
 * concurrently, so the set is the single source of truth: it is non-empty
 * exactly while the session-switch guard must warn.
 */
export class InflightTracker {
  readonly inflightModels = new Set<Model>();

  /** Adds a model to the inflight set. */
  add(model: Model): void {
    this.inflightModels.add(model);
  }

  /** Removes a model from the inflight set. */
  remove(model: Model): void {
    this.inflightModels.delete(model);
  }
}
