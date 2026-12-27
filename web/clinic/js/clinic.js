import { BOOKING_API, PREVIEW, SITES } from "../../shared/config.js";
import { BookingStore, ServiceStore } from "./booking-store.js";

const read = (path) => fetch(path).then((response) => {
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return response.json();
});

/** Loads the clinic's own files and its bookings. */
export async function openClinic() {
  const [files, clinics] = await Promise.all([read("data/availability.json"), read("data/clinics.json")]);
  const slots = files
    .flatMap((file) => file.slots.map((slot) => ({
      slotId: slot.slot_id, clinicId: file.clinic_id, slotStart: Date.parse(slot.start), clinic: clinics[file.clinic_id],
    })))
    .sort((a, b) => a.slotStart - b.slotStart);
  // With a booking service, there is no silent fallback: a booking kept only in this
  // browser would look real.
  const store = BOOKING_API ? new ServiceStore({ base: BOOKING_API, slots }) : new BookingStore({ storage: safeStorage(), slots });
  return { files, clinics, slots, store };
}

/** Browser storage, or this page's memory when the browser blocks it. */
function safeStorage() {
  try {
    localStorage.setItem("probe", "1");
    localStorage.removeItem("probe");
    return localStorage;
  } catch {
    const memory = new Map();
    return { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value) };
  }
}

const caller = window.parent !== window ? window.parent : null;
// Messages go to the care site's exact address only. A sandboxed preview has no usable
// address, so the one-address preview build uses "*". It holds fictional data only.
const target = PREVIEW ? "*" : new URL(SITES.care).origin;

/** True when the care site opened this page in its pop-up. */
export const wasOpened = Boolean(caller);
// Escape closes the pop-up, also while the keyboard is inside this page.
if (caller) addEventListener("keydown", (event) => { if (event.key === "Escape") leave(); });

/** Tells the care site what happened. Never sends the name that the visitor typed. */
export const tell = (type, details = {}) => caller?.postMessage({ from: "clinic", type, ...details }, target);

/** Leaves this page: back to the care site, or to the clinic's home page. */
export function leave() {
  if (!caller) location.href = "./";
  else tell("done");
}

/** This visitor's demo code on the clinic's own site. */
export function ownCode() {
  const letters = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let code = null;
  try { code = localStorage.getItem("demo-code"); } catch { /* storage is blocked */ }
  if (/^[A-Z2-9]{6}$/.test(code ?? "")) return code;
  code = Array.from(crypto.getRandomValues(new Uint8Array(6)), (n) => letters[n % letters.length]).join("");
  try { localStorage.setItem("demo-code", code); } catch { /* lasts for this page only */ }
  return code;
}
