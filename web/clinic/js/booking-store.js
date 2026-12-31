/**
 * The clinic's bookings, in two versions with the same methods.
 *
 * ServiceStore, at the end of this file, asks the booking service (service/). BookingStore
 * keeps bookings in this browser, for a copy of the site that has no service.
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

/** Asks the booking service. A method throws when no clear answer came back. */
export class ServiceStore {
  constructor({ base, slots, ask = (...args) => fetch(...args), clock = Date.now }) {
    this.base = base;
    this.slots = slots;
    this.ask = ask;
    this.clock = clock;
  }

  async #call(path, { body, ...options } = {}) {
    const response = await this.ask(new URL(path, this.base), {
      credentials: "omit",
      signal: options.keepalive ? undefined : AbortSignal.timeout(10_000),
      ...options,
      ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    const answer = await response.json();
    // 404 and 409 are clear refusals with a reason. Anything else is no answer.
    if (!response.ok && !answer.reason) throw new Error(`The booking service answered ${response.status}`);
    return answer;
  }

  /** The service sends the time left, so a wrong clock on this device does not matter. */
  #booking(answer) {
    return {
      code: answer.code, slotId: answer.slot_id, status: answer.status, reference: answer.reference,
      expiresAt: this.clock() + answer.seconds_left * 1000,
    };
  }

  async openSlots(code) {
    const { taken } = await this.#call(`slots?${new URLSearchParams({ code })}`);
    return this.slots.filter((slot) => !taken.includes(slot.slotId));
  }

  async hold({ code, slotId, requestKey }) {
    const answer = await this.#call("holds", { body: { code, slot_id: slotId, request_key: requestKey } });
    return answer.reason ? refuse(answer.reason) : { ok: true, booking: this.#booking(answer) };
  }

  async confirm(requestKey) {
    const answer = await this.#call("bookings", { body: { request_key: requestKey } });
    return answer.reason ? refuse(answer.reason) : { ok: true, booking: this.#booking(answer) };
  }

  /** Works while the window closes. If it fails, the hold ends by itself. */
  async cancel(requestKey) {
    try {
      const answer = await this.#call(`holds/${encodeURIComponent(requestKey)}/cancel`, { method: "POST", keepalive: true });
      return answer.reason ? refuse(answer.reason) : { ok: true };
    } catch {
      return refuse("no_answer");
    }
  }

  async find({ code, reference, slotId }) {
    if (!code || !(reference || slotId)) return null;
    const params = new URLSearchParams({ code, ...(reference ? { reference } : { slot_id: slotId }) });
    const answer = await this.#call(`bookings?${params}`);
    return answer.reason ? null : this.#booking(answer);
  }
}
