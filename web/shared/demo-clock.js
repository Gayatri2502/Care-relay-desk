import { MINUTE } from "./time.js";

/**
 * The only source of "now" for patient logic. It stands still until the visitor moves
 * it, so every screen and test sees the same facts.
 */
export class DemoClock {
  static START = Date.parse("2027-01-05T10:10:00+05:30");
  static LATEST = Date.parse("2027-01-05T11:00:00+05:30");

  #now = DemoClock.START;

  now() { return this.#now; }

  /** Moves forward, never past the latest demo time. */
  advance(minutes) {
    this.#now = Math.min(this.#now + minutes * MINUTE, DemoClock.LATEST);
    return this.#now;
  }

  reset() {
    this.#now = DemoClock.START;
    return this.#now;
  }

  /** Accepts a time passed between the two sites, only when it is inside the demo. */
  set(ms) {
    if (Number.isFinite(ms) && ms >= DemoClock.START && ms <= DemoClock.LATEST) this.#now = ms;
    return this.#now;
  }
}
