/**
 * The visitor's live location, only after they press the button and the browser asks them.
 *
 * It is rounded to about 100 metres, stays in this tab, and is never sent to the assistant, a
 * clinic or this website's server.
 */
const REASONS = {
  1: "Your browser did not share your location. You can allow it in the browser's settings, or use a PIN code.",
  2: "We could not find where you are. Please use a PIN code, or try again.",
  3: "Finding your location took too long. Please try again, or use a PIN code.",
};
const KEY = "care-place";
const round = (value) => Math.round(value * 1000) / 1000;

export class LiveLocation {
  constructor(geolocation = globalThis.navigator?.geolocation) {
    this.geolocation = geolocation;
    this.watching = null;
  }

  static #place({ coords }) {
    return { lat: round(coords.latitude), lon: round(coords.longitude), accuracy: Math.round(coords.accuracy), label: "Your live location", source: "live" };
  }

  /** Asks once. */
  now() {
    if (!this.geolocation) return Promise.resolve({ ok: false, reason: "This browser cannot share a location. Please use a PIN code." });
    return new Promise((resolve) => {
      this.geolocation.getCurrentPosition(
        (position) => resolve({ ok: true, place: LiveLocation.#place(position) }),
        (error) => resolve({ ok: false, reason: REASONS[error.code] ?? REASONS[2] }),
        { enableHighAccuracy: true, timeout: 15_000, maximumAge: 30_000 },
      );
    });
  }

  /** Follows the visitor while the page is open, and stops itself when that fails. */
  follow(onMove, onProblem) {
    if (this.watching !== null || !this.geolocation) return;
    let last = "";
    this.watching = this.geolocation.watchPosition((position) => {
      const place = LiveLocation.#place(position);
      const key = `${place.lat} ${place.lon}`;
      if (key !== last) onMove(place); // Nothing to do for less than 100 metres.
      last = key;
    }, (error) => {
      if (error.code === 3) return; // One slow answer. The next may come.
      this.stop();
      onProblem(REASONS[error.code] ?? REASONS[2]);
    }, { enableHighAccuracy: true, timeout: 30_000, maximumAge: 10_000 });
  }

  stop() {
    if (this.watching !== null) this.geolocation.clearWatch(this.watching);
    this.watching = null;
  }
}

/** Keeps the chosen place while this tab moves between the panels. Closing the tab forgets it. */
export const placeMemory = {
  read() { try { return JSON.parse(sessionStorage.getItem(KEY)); } catch { return null; } },
  write(place) { try { if (place) sessionStorage.setItem(KEY, JSON.stringify(place)); else sessionStorage.removeItem(KEY); } catch { /* lasts for this page only */ } },
};
