import { MINUTE, clockText, minutesBetween, minutesText } from "../../shared/time.js";

export const CHECK_IN_MIN = 5;
export const RADIUS_M = 20_000;

/** Decides one slot. Pure: the same input always gives the same answer. */
export function checkSlot({ now, deadline, clinic, slotStart }) {
  if (clinic.distanceM > RADIUS_M) return { ok: false, reason: "outside_area" };
  if (clinic.travelMin == null) return { ok: false, reason: "travel_unknown" };
  const readyBy = now + (clinic.travelMin + CHECK_IN_MIN) * MINUTE;
  if (slotStart > deadline) return { ok: false, reason: "after_deadline", readyBy };
  if (readyBy > slotStart) return { ok: false, reason: "too_late", readyBy };
  return { ok: true, readyBy };
}

/** Checks every offer. Reachable ones come first: earliest slot, then shortest drive. */
export function rankOffers({ now, deadline, offers }) {
  return offers
    .map((offer) => ({ ...offer, ...checkSlot({ now, deadline, ...offer }) }))
    .sort((a, b) =>
      Number(b.ok) - Number(a.ok)
      || (a.ok ? a.slotStart - b.slotStart || a.clinic.travelMin - b.clinic.travelMin
        : a.clinic.distanceM - b.clinic.distanceM));
}

export const kmText = (metres) => `${(metres / 1000).toFixed(1)} km`;

/** One plain sentence for the patient. */
export function explain(result) {
  const { reason, readyBy, slotStart, clinic } = result;
  if (result.ok) {
    const spare = minutesBetween(readyBy, slotStart);
    return spare === 0 ? "You would be ready exactly on time." : `You would be ready with ${minutesText(spare)} to spare.`;
  }
  switch (reason) {
    case "too_late":
      return `You would be ready at ${clockText(readyBy)}, ${minutesText(minutesBetween(slotStart, readyBy))} after the slot starts.`;
    case "outside_area":
      return `It is ${kmText(clinic.distanceM)} away. This network covers 20 km.`;
    case "after_deadline":
      return "This slot starts after the doctor's deadline.";
    case "travel_unknown":
      return "The travel time is unknown, so we cannot promise you would arrive in time.";
    default:
      return "This slot cannot be offered.";
  }
}
