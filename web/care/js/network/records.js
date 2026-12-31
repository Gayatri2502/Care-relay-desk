/**
 * Reading the care network's records. The server uses it on all records, and each panel uses it
 * on the part that the server sent to it. Changes are made on the server only.
 */
import { DAY, doctorOf, freeTimes, match, openTimes } from "./matching.js";

export const HOME = { lat: 17.6868, lon: 74.0059, label: "Satara, Maharashtra", zone: "Asia/Kolkata", moved: false };
export const KINDS = { hospital: "Hospital", clinic: "Clinic", doctor: "Freelance doctor" };
export const STAGES = { applied: "Applied", checking: "Checking", verified: "Verified", live: "Live", paused: "Paused" };
export const CHECKS = { registration: "The registration number is valid", address: "The address is right", services: "The services match the licence" };
export const NEXT = { applied: ["checking"], checking: ["verified", "applied"], verified: ["live", "checking"], live: ["paused"], paused: ["live", "checking"] };

/** A provider's place is kept as kilometres from the centre, so the whole network can move. */
export function place(provider, centre) {
  const lat = centre.lat + provider.north / 111.32;
  return { ...provider, lat, lon: centre.lon + provider.east / (111.32 * Math.cos((lat * Math.PI) / 180)) };
}

export const nothing = () => ({ centre: HOME, providers: [], patients: [], bookings: [], notes: [], tasks: [], callbacks: [], rescues: [], offers: [], help: { standings: [], lines: [] }, log: [] });

export class Records extends EventTarget {
  state = nothing();
  clock = Date.now;

  get zone() { return this.state.centre.zone; }
  get centre() { return this.state.centre; }
  get providers() { return this.state.providers.map((item) => place(item, this.centre)); }
  provider(id) { return this.providers.find((item) => item.id === id) ?? null; }
  patient(id) { return this.state.patients.find((item) => item.id === id) ?? null; }
  booking(id) { return this.state.bookings.find((item) => item.id === id) ?? null; }
  bookingsOf(field, id) { return this.state.bookings.filter((item) => item[field] === id).sort((a, b) => a.slotStart - b.slotStart); }

  /** The doctor of a booking. A doctor who left keeps the name that the booking has. */
  doctorName(booking) { return doctorOf(this.provider(booking.providerId), booking.doctorId)?.name ?? booking.doctorName ?? ""; }
  providerName(booking) { return this.provider(booking.providerId)?.name ?? booking.providerName ?? "A provider that left"; }

  /** The patients that one provider may see: only those who asked it for a visit. */
  patientsOf(providerId) {
    const ids = new Set(this.state.bookings.filter((item) => item.providerId === providerId).map((item) => item.patientId));
    return this.state.patients.filter((item) => ids.has(item.id));
  }

  search({ service, from, radiusKm, prefer, stepFree, tried, driveTo }) {
    return match({ providers: this.providers, bookings: this.state.bookings, service, from, now: this.clock(), zone: this.zone, radiusKm, prefer, stepFree, tried, driveTo });
  }

  timesOf(providerId, { from, limit = 12, except, service, doctorId, ahead } = {}) {
    const provider = this.provider(providerId);
    return provider ? freeTimes(provider, { now: this.clock(), zone: this.zone, bookings: this.state.bookings, from, limit, except, service, doctorId, ahead }) : [];
  }

  /** Every free time of the next days, with the doctors who have it. */
  calendar(providerId, { from, except, service, doctorId, days = 7 }) {
    const provider = this.provider(providerId);
    return provider ? openTimes(provider, { now: this.clock(), zone: this.zone, bookings: this.state.bookings, from, except, service, doctorId, ahead: days * DAY, limit: Infinity }) : [];
  }
}
