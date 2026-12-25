/**
 * The clinic's bookings. This UI version keeps them in this browser, on the clinic's own
 * site. Module 4 replaces the inside of this class with calls to the booking service. The
 * methods match its four endpoints, so the screens stay the same.
 *
 * Allowed changes: held to confirmed, held to expired, held to cancelled.
 */
export const HOLD_MS = 90_000;
const KEY = "clinic-bookings-v1";
const refuse = (reason) => ({ ok: false, reason });

export class BookingStore {
  constructor({ storage, clock = Date.now, slots }) {
    this.storage = storage;
    this.clock = clock;
    this.slots = slots; // [{ slotId, clinicId, slotStart }]
  }

  /** Two tabs could write at once, so each change waits for its turn. */
  #alone(work) {
    return globalThis.navigator?.locks ? navigator.locks.request(KEY, work) : Promise.resolve().then(work);
  }

  #read() {
    const all = JSON.parse(this.storage.getItem(KEY) ?? "[]");
    for (const booking of all) {
      if (booking.status === "held" && booking.expiresAt <= this.clock()) booking.status = "expired";
    }
    return all;
  }

  #write(all) { this.storage.setItem(KEY, JSON.stringify(all)); }

  static #active(all, code, slotId) {
    return all.find((b) => b.code === code && b.slotId === slotId && ["held", "confirmed"].includes(b.status));
  }

  /** GET /slots */
  async openSlots(code) {
    const all = this.#read();
    return this.slots.filter((slot) => !BookingStore.#active(all, code, slot.slotId));
  }

  /** POST /holds. The same request key returns the same hold. */
  hold({ code, slotId, requestKey }) {
    return this.#alone(() => {
      if (!this.slots.some((slot) => slot.slotId === slotId)) return refuse("unknown_slot");
      const all = this.#read();
      const repeat = all.find((b) => b.requestKey === requestKey);
      if (repeat) {
        return repeat.slotId === slotId && repeat.code === code ? { ok: true, booking: repeat } : refuse("key_reused");
      }
      if (BookingStore.#active(all, code, slotId)) return refuse("taken");
      const booking = { code, slotId, requestKey, status: "held", expiresAt: this.clock() + HOLD_MS, reference: null };
      all.push(booking);
      this.#write(all);
      return { ok: true, booking };
    });
  }

  /** POST /bookings. Confirming twice returns the first reference. */
  confirm(requestKey) {
    return this.#alone(() => {
      const all = this.#read();
      const booking = all.find((b) => b.requestKey === requestKey);
      if (!booking) return refuse("unknown_hold");
      if (booking.status === "confirmed") return { ok: true, booking };
      if (booking.status !== "held") return refuse(booking.status);
      booking.status = "confirmed";
      booking.reference = `DEMO-${booking.slotId.replace("-", "")}-${booking.code.slice(0, 3)}`;
      this.#write(all);
      return { ok: true, booking };
    });
  }

  /** Lets a held slot go. A confirmed booking is not changed. */
  cancel(requestKey) {
    return this.#alone(() => {
      const all = this.#read();
      const booking = all.find((b) => b.requestKey === requestKey);
      if (booking?.status !== "held") return refuse("not_held");
      booking.status = "cancelled";
      this.#write(all);
      return { ok: true, booking };
    });
  }

  /** GET /bookings/{reference}. Needs the demo code, and a reference or a slot. */
  async find({ code, reference, slotId }) {
    if (!code || !(reference || slotId)) return null;
    return this.#read().find((b) => b.status === "confirmed" && b.code === code
      && (reference ? b.reference === reference : b.slotId === slotId)) ?? null;
  }
}
