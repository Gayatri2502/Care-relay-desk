// The invented network that every visitor starts with. No provider, doctor or patient here is real.
import { randomUUID } from "node:crypto";
import { MINUTE } from "../../web/shared/time.js";
import { ALL_DAYS, DAY, dayNumber, isOpen, minuteOfDay, numbersFrom, openTimes, readTime, usualDelay } from "../../web/care/js/network/matching.js";
import { HOME } from "../../web/care/js/network/records.js";
import { DEMO_PATIENTS } from "../demo-patients.js";
import { demoAccounts } from "./accounts.js";

export const VERSION = 8; // Goes up when the shape of the records changes. Older demos start new.
const HOUR = 60 * MINUTE;
const WEEKDAYS = [1, 2, 3, 4, 5, 6];

/** [id, kind, name, place, east, north, services, fee, opens, closes, minutes for one visit, notice, yes, no, delays, stage, doctors] */
const PROVIDERS = [
  ["p01", "clinic", "Banyan Lane Clinic", "Old market", 0.7, 0.4, ["general", "child"], 300, "08:00", "21:00", 15, 90, 41, 4, [10, 15, 5, 20, 10], "live",
    [["Dr. Meera Sample", ["general"], ALL_DAYS, "08:00", "15:00"], ["Dr. Arjun Example", ["general", "child"], ALL_DAYS, "14:00", "21:00"]]],
  ["p02", "clinic", "Blue Kite Clinic", "Station road", 2.6, -1.8, ["general", "skin", "ear_nose_throat"], 400, "08:00", "22:00", 15, 10, 58, 3, [5, 0, 5, 10, 0], "live",
    [["Dr. Sana Sample", ["general", "skin"], ALL_DAYS, "08:00", "22:00"], ["Dr. Neel Example", ["general", "ear_nose_throat"], WEEKDAYS, "10:00", "19:00"], ["Dr. Tara Specimen", ["skin"], WEEKDAYS, "11:00", "20:00"]]],
  ["p03", "hospital", "Lantern Hill Hospital", "Ring road", -3.9, 2.7, ["general", "heart", "bones", "child", "women", "kidney"], 600, "00:00", "00:00", 20, 15, 122, 9, [20, 10, 15, 10, 20], "live",
    [["Dr. Pia Placeholder", ["general", "child"], ALL_DAYS, "00:00", "00:00"], ["Dr. Rohit Sample", ["heart", "general"], WEEKDAYS, "08:00", "20:00"], ["Dr. Leela Example", ["women"], ALL_DAYS, "09:00", "21:00"], ["Dr. Omar Specimen", ["bones"], WEEKDAYS, "09:00", "18:00"], ["Dr. Dev Placeholder", ["kidney"], [1, 3, 5, 6], "10:00", "17:00"]]],
  ["p04", "doctor", "Dr. Ira Sample", "Visits at the Lake road room", 1.4, 2.2, ["general", "women"], 500, "07:00", "20:00", 30, 20, 27, 1, [0, 5, 0, 0, 5], "live"],
  ["p05", "clinic", "Paper Boat Children's Clinic", "Garden colony", -1.9, -2.4, ["child"], 450, "09:00", "20:00", 15, 15, 36, 2, [5, 10, 5, 5, 0], "live",
    [["Dr. Rhea Example", ["child"], ALL_DAYS, "09:00", "15:00"], ["Dr. Jai Sample", ["child"], ALL_DAYS, "13:00", "20:00"]]],
  ["p06", "doctor", "Dr. Kabir Example", "Visits at the Fort view room", 0.9, -0.8, ["bones", "general"], 550, "08:00", "21:00", 30, 15, 11, 9, [25, 20, 5, 30, 10], "live"],
  ["p07", "hospital", "Marigold Valley Hospital", "Highway east", 7.8, 3.1, ["general", "eyes", "teeth", "nerves", "cancer", "bones"], 700, "00:00", "00:00", 20, 10, 96, 6, [5, 10, 10, 5, 10], "live",
    [["Dr. Uma Specimen", ["general", "bones"], ALL_DAYS, "00:00", "00:00"], ["Dr. Kiran Sample", ["eyes"], WEEKDAYS, "09:00", "18:00"], ["Dr. Farid Example", ["teeth"], WEEKDAYS, "09:00", "19:00"], ["Dr. Nina Placeholder", ["nerves", "cancer"], WEEKDAYS, "10:00", "18:00"]]],
  ["p08", "clinic", "Clear Pond Eye Clinic", "Temple square", -0.6, 1.5, ["eyes"], 350, "09:00", "19:00", 15, 30, 33, 3, [10, 5, 15, 10, 5], "live",
    [["Dr. Zoya Sample", ["eyes"], ALL_DAYS, "09:00", "19:00"]]],
  ["p09", "doctor", "Dr. Nila Placeholder", "Visits at the Riverside room", -5.2, -4.4, ["mind", "nerves"], 800, "10:00", "20:00", 30, 60, 19, 2, [0, 0, 5, 0, 0], "live"],
  ["p10", "clinic", "Two Bridges Dental", "South end", 3.3, -5.6, ["teeth"], 400, "09:00", "20:00", 30, 20, 24, 2, [5, 5, 0, 10, 5], "live",
    [["Dr. Aman Example", ["teeth"], ALL_DAYS, "09:00", "20:00"], ["Dr. Ela Specimen", ["teeth"], WEEKDAYS, "11:00", "18:00"]]],
  ["p11", "clinic", "Quiet Orchard Clinic", "North end", 2.1, 8.4, ["general", "women"], 350, "09:00", "18:00", 15, 15, 0, 0, [], "verified",
    [["Dr. Mira Sample", ["general", "women"], WEEKDAYS, "09:00", "18:00"]]],
  ["p12", "doctor", "Dr. Omkar Specimen", "Visits at the Hillside room", -7.4, 5.9, ["skin"], 450, "10:00", "18:00", 30, 30, 0, 0, [], "checking"],
  ["p13", "hospital", "Copper Bell Hospital", "Highway west", -9.6, -1.2, ["general", "bones", "women"], 650, "00:00", "00:00", 20, 20, 0, 0, [], "applied"],
];
/** Lantern Hill answers each request itself. The others confirm a free time at once. */
const ANSWERS_ITSELF = ["p03"];
/** Their entrance has no steps. The others say nothing about it. */
const STEP_FREE = ["p02", "p03", "p05", "p07", "p08", "p11", "p13"];

/** What can break, besides a doctor who is away: [id, kind, name, the doctors who need it]. */
const THINGS = {
  p02: [["p02-r1", "room", "Room 1", ["p02-d1"]]],
  p03: [["p03-ct", "machine", "CT scanner", []], ["p03-r2", "room", "Consulting room 2", ["p03-d2", "p03-d3"]]],
};
/**
 * The next scans at Lantern Hill, one after another from 90 minutes after the demo starts, inside the
 * scanner's hours. So there is always a full list to move, whatever the time of day is:
 * [patient, minutes after the one before, contrast, step-free, urgent, days until the doctor needs it].
 */
const SCANS = [
  ["u02", 0, false, false, false, 2], ["u07", 20, false, true, false, 2], ["u05", 40, true, false, false, 3], ["u03", 20, false, false, false, 2], ["u11", 20, false, false, true, 1],
  ["u08", 40, false, false, false, 2], ["u04", 20, true, false, false, 3], ["u10", 40, false, false, false, 2], ["u12", 20, false, true, false, 2], ["u06", 40, true, false, false, 2], ["u09", 20, false, false, false, 3],
];
const SCANNER = { opens: "08:00", closes: "20:00", slotMin: 20 };

/**
 * The ten demo patients of the whole site (../demo-patients.js), with the same names and places,
 * and two more people whom only the providers and headquarters see.
 */
const TEN = { u01: "asha-demo", u02: "rohan-demo", u03: "fatima-demo", u04: "kavya-demo", u05: "vihaan-demo", u06: "imran-demo", u07: "meenakshi-demo", u08: "harpreet-demo", u10: "ananya-demo", u11: "arjun-demo" };
const MORE = { u09: ["Tanvi Demo", 6, "Marathi"], u12: ["Prakash Demo", 55, "Marathi"] };
const patientsAt = (now) => ["u01", "u02", "u03", "u04", "u05", "u06", "u07", "u08", "u09", "u10", "u11", "u12"].map((id, i) => {
  const { name, born, language, at = null } = DEMO_PATIENTS.find((item) => item.user === TEN[id]) ?? {};
  const [who, age, speaks] = MORE[id] ?? [name, new Date(now).getUTCFullYear() - born, language];
  // No phone number in India starts with 0, so nobody can call these.
  return { id, name: who, age, language: speaks, phone: `+91 00000 000${id.slice(1)}`, prefer: "", since: now - (16 + i) * DAY, at };
});

/** Today's visits, by the clock at the providers' place: [patient, provider, service, time, a different ending]. */
const TODAY = [
  ["u02", "p03", "general", "09:20"], ["u07", "p02", "general", "09:45"], ["u05", "p03", "child", "10:40"], ["u03", "p02", "skin", "11:15"],
  ["u12", "p03", "general", "12:20", "missed"], ["u08", "p02", "general", "13:30"], ["u04", "p03", "women", "14:40"], ["u10", "p02", "general", "15:45"],
  ["u09", "p05", "child", "16:15"], ["u11", "p03", "general", "17:20"], ["u06", "p02", "skin", "18:30"], ["u08", "p03", "general", "19:40"], ["u03", "p02", "general", "20:45"],
];
/** Visits on the next days: [patient, provider, service, status, days ahead, time]. */
const COMING = [
  ["u01", "p02", "general", "accepted", 1, "11:00"], ["u06", "p03", "general", "requested", 1, "10:20"], ["u04", "p03", "women", "requested", 1, "12:40"],
  ["u12", "p02", "ear_nose_throat", "accepted", 1, "12:15"], ["u05", "p05", "child", "accepted", 1, "17:00"], ["u11", "p07", "eyes", "accepted", 1, "15:00"],
  ["u10", "p03", "kidney", "accepted", 2, "11:20"], ["u07", "p02", "skin", "accepted", 2, "10:30"], ["u02", "p03", "heart", "accepted", 3, "09:40"], ["u09", "p05", "child", "accepted", 4, "10:00"],
];
const PAST = 44; // Visits in the last two weeks.
/** The past visits of the demo patient, so their history is the same in each demo: [provider, service, days ago, status]. */
const HISTORY = [["p02", "general", 3, "completed"], ["p03", "general", 8, "completed"], ["p04", "general", 11, "cancelled"]];

/** Who took whose patients in the last weeks: [who helped, who was helped, patients, days ago]. "centre:" is a scan centre's own id. */
const HELPS = [["centre:kettle", "p07", 3, 34], ["centre:harbour", "p07", 4, 34], ["centre:pine", "centre:harbour", 2, 19], ["centre:pine", "p07", 2, 16], ["centre:kettle", "centre:pine", 2, 11], ["p07", "p03", 1, 9]];
const CENTRE_NAMES = { "centre:pine": "Tall Pine Scans", "centre:kettle": "Copper Kettle Imaging", "centre:harbour": "Second Harbour Scan Centre" };
const helpsAt = (now, providers) => {
  const who = (id) => ({ id, name: CENTRE_NAMES[id] ?? providers.find((item) => item.id === id).name });
  return HELPS.flatMap(([by, of, patients, days], i) => Array.from({ length: patients }, (_, n) => ({ id: `h${i}${n}`, at: now - days * DAY + n * HOUR, by: who(by), of: who(of), bookingId: "" })));
};

/** A new state. Every visit in it is at a time when that doctor works, worked out from the time it is made. */
export function newState(now, centre = HOME) {
  const providers = PROVIDERS.map(([id, kind, name, area, east, north, services, fee, opens, closes, slotMin, noticeMin, accepted, refused, delays, stage, doctors = []]) => ({
    id, kind, name, area, east, north, services, fee, opens, closes, slotMin, noticeMin, accepted, refused, delays, stage, instant: !ANSWERS_ITSELF.includes(id), stepFree: STEP_FREE.includes(id),
    available: true, closed: [], about: "", checks: ["verified", "live"].includes(stage) ? ["registration", "address", "services"] : [], since: now - 40 * DAY,
    doctors: doctors.map(([doctor, cares, days, from, to], i) => ({ id: `${id}-d${i + 1}`, name: doctor, services: cares, days, opens: from, closes: to, active: true, closed: [] })),
    things: (THINGS[id] ?? []).map(([thing, sort, label, needs]) => ({ id: thing, kind: sort, name: label, doctors: needs, down: false })),
  }));
  const patients = patientsAt(now);
  const state = {
    version: VERSION, id: randomUUID(), madeAt: now, touched: false, centre, providers, patients, bookings: [], notes: [], tasks: [], callbacks: [], rescues: [], helps: helpsAt(now, providers), scanRecords: {}, log: [],
    accounts: demoAccounts(providers, patients), sessions: [],
  };
  const { zone } = centre;
  const next = numbersFrom(dayNumber(now, zone));
  const used = new Set();

  /** Finds the first time from "at" when a doctor of this provider is free, and writes the visit down. */
  const book = (patientId, providerId, service, at, status) => {
    const provider = providers.find((item) => item.id === providerId);
    const found = openTimes(provider, { now: at - provider.noticeMin * MINUTE, zone, service, limit: 60, ahead: 4 * DAY, bookings: state.bookings })
      .flatMap((time) => time.doctors.map((doctor) => ({ at: time.at, doctor })))
      .find((time) => !used.has(`${time.doctor.id || providerId} ${time.at}`) && !used.has(`${patientId} ${time.at}`));
    if (!found || (["completed", "cancelled", "missed", "declined"].includes(status) && found.at > now)) return;
    used.add(`${found.doctor.id || providerId} ${found.at}`).add(`${patientId} ${found.at}`);
    const askedAt = Math.min(now - 6 * MINUTE, found.at - Math.round(3 + next() * 40) * HOUR);
    state.bookings.push({
      id: "", patientId, providerId, service, slotStart: found.at, status, askedAt, doctorId: found.doctor.id, doctorName: found.doctor.name,
      answerBy: found.at, travelMin: 12, delayMin: usualDelay(provider), tried: [], reason: "",
      changes: [{ at: askedAt, status: "requested" }, ...(status === "requested" ? [] : [{ at: Math.min(found.at, askedAt + 4 * MINUTE), status }])],
    });
  };
  const midnight = now - minuteOfDay(now, zone) * MINUTE;
  const clock = (time, days = 0) => midnight + days * DAY + readTime(time) * MINUTE;
  for (const [patient, provider, service, time, ending = "completed"] of TODAY) {
    const at = clock(time);
    book(patient, provider, service, at, at > now ? "accepted" : at + 30 * MINUTE > now ? "arrived" : ending);
  }
  for (const [patient, provider, service, status, days, time] of COMING) book(patient, provider, service, clock(time, days), status);
  for (const [provider, service, days, status] of HISTORY) book("u01", provider, service, now - days * DAY, status);
  const live = providers.filter((item) => item.stage === "live");
  for (let i = 0; i < PAST; i += 1) {
    const provider = next() < 0.5 ? live[1 + Math.floor(next() * 2)] : live[Math.floor(next() * live.length)]; // Half of them at the two demo providers.
    const service = provider.services[Math.floor(next() * provider.services.length)];
    const fits = patients.slice(1).filter((item) => (service === "child" ? item.age < 16 : item.age >= 16));
    const lot = next();
    book(fits[Math.floor(next() * fits.length)].id, provider.id, service, now - (1 + next() * 13) * DAY, lot < 0.78 ? "completed" : lot < 0.87 ? "cancelled" : lot < 0.95 ? "missed" : "declined");
  }
  state.bookings.sort((a, b) => a.askedAt - b.askedAt).forEach((item, i) => { item.id = `b${String(i + 1).padStart(3, "0")}`; });

  let at = Math.ceil((now + 90 * MINUTE) / (SCANNER.slotMin * MINUTE)) * SCANNER.slotMin * MINUTE;
  SCANS.forEach(([patientId, wait, contrast, stepFree, urgent, days], i) => {
    at += wait * MINUTE;
    while (!isOpen(SCANNER, at, zone) || used.has(`${patientId} ${at}`)) at += SCANNER.slotMin * MINUTE;
    const askedAt = now - (30 + i * 3) * HOUR;
    state.bookings.push({
      id: `s${String(i + 1).padStart(2, "0")}`, patientId, providerId: "p03", service: "scan", slotStart: at, status: "accepted", askedAt, doctorId: "p03-ct", doctorName: "CT scanner", answerBy: at, travelMin: 12, delayMin: 0, tried: [], reason: "",
      contrast, stepFree, urgent, before: midnight + (days + 1) * DAY, changes: [{ at: askedAt, status: "requested" }, { at: askedAt + 4 * MINUTE, status: "accepted" }],
    });
  });

  state.notes.push(
    { id: "n001", providerId: "p03", patientId: "u02", text: "Prefers a morning call before each visit.", at: now - 49 * HOUR },
    { id: "n002", providerId: "p02", patientId: "u01", text: "Asked for the ground-floor room.", at: now - 70 * HOUR },
  );
  state.tasks.push(
    { id: "t001", providerId: "p03", patientId: "u02", text: "Call to book the next check-up", due: now + 26 * HOUR, done: false },
    { id: "t002", providerId: "p03", patientId: "u06", text: "Ask for the earlier test report", due: now - 3 * HOUR, done: false },
    { id: "t003", providerId: "p02", patientId: "u01", text: "Send the clinic's opening hours", due: now - 20 * HOUR, done: true },
    { id: "t004", providerId: "p02", patientId: "u03", text: "Call after the skin visit", due: now - 2 * HOUR, done: false },
    { id: "t005", providerId: "p02", patientId: "u12", text: "Remind about tomorrow's visit", due: now + 5 * HOUR, done: false },
  );
  const says = { requested: "asked for a visit at", accepted: "booked a visit at", arrived: "checked in at", completed: "finished a visit at", cancelled: "cancelled a visit at", missed: "missed a visit at", declined: "was told no by" };
  for (const item of state.bookings) {
    const { at, status } = item.changes.at(-1);
    state.log.push({ at, kind: "visit", who: patients.find((one) => one.id === item.patientId).name, text: `${says[status][0].toUpperCase()}${says[status].slice(1)} ${providers.find((one) => one.id === item.providerId).name}` });
  }
  state.log.push(
    { at: now - 5 * HOUR, kind: "provider", who: "HQ", text: "Quiet Orchard Clinic passed its checks" },
    { at: now - 3 * HOUR, kind: "provider", who: "HQ", text: "Started checking Dr. Omkar Specimen" },
    { at: now - 2 * HOUR, kind: "provider", who: "Copper Bell Hospital", text: "Asked to join the network" },
  );
  state.log.sort((a, b) => a.at - b.at);
  return state;
}
