// The invented network that every visitor starts with. No provider or patient here is real.
// A provider's place is kept as kilometres east and north of the network's centre, so the whole
// network can move to wherever the visitor is.
import { MINUTE } from "../../../shared/time.js";
import { freeTimes, usualDelay } from "./matching.js";

export const HOME = { lat: 17.6868, lon: 74.0059, label: "Satara, Maharashtra", zone: "Asia/Kolkata", moved: false };
export const KINDS = { hospital: "Hospital", clinic: "Clinic", doctor: "Freelance doctor" };

/** [id, kind, name, place, east, north, services, fee, opens, closes, minutes for one visit, notice, yes, no, delays, stage] */
const PROVIDERS = [
  ["p01", "clinic", "Banyan Lane Clinic", "Old market", 0.7, 0.4, ["general", "child"], 300, "08:00", "21:00", 15, 90, 41, 4, [10, 15, 5, 20, 10], "live"],
  ["p02", "clinic", "Blue Kite Clinic", "Station road", 2.6, -1.8, ["general", "skin", "ear_nose_throat"], 400, "08:00", "22:00", 15, 10, 58, 3, [5, 0, 5, 10, 0], "live"],
  ["p03", "hospital", "Lantern Hill Hospital", "Ring road", -3.9, 2.7, ["general", "heart", "bones", "child", "women", "kidney"], 600, "00:00", "00:00", 20, 15, 122, 9, [20, 10, 15, 10, 20], "live"],
  ["p04", "doctor", "Dr. Ira Sample", "Visits at the Lake road room", 1.4, 2.2, ["general", "women"], 500, "07:00", "20:00", 30, 20, 27, 1, [0, 5, 0, 0, 5], "live"],
  ["p05", "clinic", "Paper Boat Children's Clinic", "Garden colony", -1.9, -2.4, ["child"], 450, "09:00", "20:00", 15, 15, 36, 2, [5, 10, 5, 5, 0], "live"],
  ["p06", "doctor", "Dr. Kabir Example", "Visits at the Fort view room", 0.9, -0.8, ["bones", "general"], 550, "08:00", "21:00", 30, 15, 11, 9, [25, 20, 5, 30, 10], "live"],
  ["p07", "hospital", "Marigold Valley Hospital", "Highway east", 7.8, 3.1, ["general", "eyes", "teeth", "nerves", "cancer", "bones"], 700, "00:00", "00:00", 20, 10, 96, 6, [5, 10, 10, 5, 10], "live"],
  ["p08", "clinic", "Clear Pond Eye Clinic", "Temple square", -0.6, 1.5, ["eyes"], 350, "09:00", "19:00", 15, 30, 33, 3, [10, 5, 15, 10, 5], "live"],
  ["p09", "doctor", "Dr. Nila Placeholder", "Visits at the Riverside room", -5.2, -4.4, ["mind", "nerves"], 800, "10:00", "20:00", 30, 60, 19, 2, [0, 0, 5, 0, 0], "live"],
  ["p10", "clinic", "Two Bridges Dental", "South end", 3.3, -5.6, ["teeth"], 400, "09:00", "20:00", 30, 20, 24, 2, [5, 5, 0, 10, 5], "live"],
  ["p11", "clinic", "Quiet Orchard Clinic", "North end", 2.1, 8.4, ["general", "women"], 350, "09:00", "18:00", 15, 15, 0, 0, [], "verified"],
  ["p12", "doctor", "Dr. Omkar Specimen", "Visits at the Hillside room", -7.4, 5.9, ["skin"], 450, "10:00", "18:00", 30, 30, 0, 0, [], "checking"],
  ["p13", "hospital", "Copper Bell Hospital", "Highway west", -9.6, -1.2, ["general", "bones", "women"], 650, "00:00", "00:00", 20, 20, 0, 0, [], "applied"],
];

const PATIENTS = [
  ["u01", "Asha Demo", 34, "Marathi"], ["u02", "Rohan Demo", 52, "Hindi"], ["u03", "Fatima Demo", 28, "Urdu"],
  ["u04", "Kavya Demo", 41, "English"], ["u05", "Vihaan Demo", 9, "Kannada"],
];

export function place(provider, centre) {
  const lat = centre.lat + provider.north / 111.32;
  return { ...provider, lat, lon: centre.lon + provider.east / (111.32 * Math.cos((lat * Math.PI) / 180)) };
}

/** A new state. Its past visits and waiting requests are worked out from the time it is made. */
export function newState(now, centre = HOME) {
  const providers = PROVIDERS.map(([id, kind, name, area, east, north, services, fee, opens, closes, slotMin, noticeMin, accepted, refused, delays, stage]) => ({
    id, kind, name, area, east, north, services, fee, opens, closes, slotMin, noticeMin, accepted, refused, delays, stage,
    available: true, closed: [], about: "", checks: ["verified", "live"].includes(stage) ? ["registration", "address", "services"] : [], since: now - 40 * 24 * 60 * MINUTE,
  }));
  const patients = PATIENTS.map(([id, name, age, language]) => ({ id, name, age, language, phone: "", prefer: "", since: now - 9 * 24 * 60 * MINUTE }));
  const state = { version: 1, madeAt: now, touched: false, centre, providers, patients, bookings: [], notes: [], tasks: [], log: [] };

  const book = (patientId, providerId, service, slotStart, status, askedAt) => {
    const provider = providers.find((item) => item.id === providerId);
    state.bookings.push({
      id: `b${String(state.bookings.length + 1).padStart(3, "0")}`, patientId, providerId, service, slotStart, status, askedAt,
      answerBy: slotStart, travelMin: 12, delayMin: usualDelay(provider), tried: [], reason: "",
    });
  };
  const hour = 60 * MINUTE;
  const past = (hours) => Math.floor((now - hours * hour) / (15 * MINUTE)) * 15 * MINUTE;
  [["u01", "p02", "general", 27, "completed"], ["u02", "p03", "heart", 50, "completed"], ["u03", "p04", "women", 74, "completed"], ["u05", "p05", "child", 30, "completed"],
    ["u04", "p07", "eyes", 52, "missed"], ["u02", "p02", "skin", 98, "completed"], ["u01", "p01", "general", 122, "declined"], ["u03", "p03", "general", 26, "completed"]]
    .forEach(([patient, provider, service, hours, status], i) => book(patient, provider, service, past(hours), status, past(hours) - (50 + 17 * i) * MINUTE));
  // Someone is waiting for an answer in the busiest places, so no panel starts empty.
  for (const [patientId, providerId, service, status] of [["u02", "p03", "heart", "accepted"], ["u03", "p02", "skin", "requested"], ["u04", "p03", "women", "requested"], ["u05", "p05", "child", "requested"]]) {
    const provider = providers.find((item) => item.id === providerId);
    const times = freeTimes(provider, { now, zone: centre.zone, bookings: state.bookings, from: now + 75 * MINUTE });
    if (times.length) book(patientId, providerId, service, times[0], status, now - 6 * MINUTE);
  }
  state.notes.push({ id: "n001", providerId: "p03", patientId: "u02", text: "Prefers a morning call before each visit.", at: now - 49 * hour });
  state.tasks.push(
    { id: "t001", providerId: "p03", patientId: "u02", text: "Call to book the next check-up", due: now + 26 * hour, done: false },
    { id: "t002", providerId: "p07", patientId: "u04", text: "Ask why the visit was missed", due: now - 3 * hour, done: false },
    { id: "t003", providerId: "p02", patientId: "u01", text: "Send the clinic's opening hours", due: now - 20 * hour, done: true },
  );
  state.log.push({ at: now - 5 * hour, who: "HQ", text: "Quiet Orchard Clinic passed its checks" }, { at: now - 3 * hour, who: "HQ", text: "Started checking Dr. Omkar Specimen" }, { at: now - 2 * hour, who: "Copper Bell Hospital", text: "Asked to join the network" });
  return state;
}
