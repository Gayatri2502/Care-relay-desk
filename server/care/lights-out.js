/**
 * What a hospital leaves at a scan centre, for the day when its own website is down: its coming
 * scans, with as little as possible about each patient. No name, no age and no reason for the scan.
 *
 * The browser locks this list before it goes anywhere: see web/shared/locked-copy.js.
 */
import { LOOK } from "../../web/care/js/network/rescue.js";
import { visitsOf } from "./rescue.js";

const near = (value) => Number(value.toFixed(2)); // About one kilometre: enough to work out a drive.

/** The scans of the next two days. "who" is the hospital's own patient number, which means nothing elsewhere. */
export function listFor(state, providerId, now) {
  const mine = state.bookings
    .filter((item) => item.providerId === providerId && item.service === "scan" && ["requested", "accepted"].includes(item.status) && item.slotStart > now && item.slotStart < now + LOOK)
    .sort((a, b) => a.slotStart - b.slotStart);
  const visits = visitsOf(state, mine);
  return {
    version: 1, hospital: state.providers.find((item) => item.id === providerId).name, zone: state.centre.zone, madeAt: now,
    rows: mine.map((item, i) => {
      const { contrast, stepFree, before, urgent, from, slotStart } = visits[i];
      return { who: `LH-${item.patientId.replace(/\D/g, "").padStart(3, "0")}`, phone: state.patients.find((one) => one.id === item.patientId)?.phone ?? "", at: slotStart, contrast, stepFree, before, urgent, lat: near(from.lat), lon: near(from.lon) };
    }),
  };
}
