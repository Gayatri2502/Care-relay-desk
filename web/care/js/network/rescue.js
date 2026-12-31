/**
 * When something breaks, every visit that needed it gets a new place in one plan. Fixed rules, no
 * AI: the same facts always give the same plan, and each patient without a place has a reason.
 *
 *   must fit    the patient can answer, drive there and check in before the time. The scan is
 *               before the doctor's date. The place has what the patient needs, and has room
 *   best plan   first as many patients as possible, then the smallest total of: minutes away from
 *               the old time, and minutes on the road
 *
 * Someone marked as urgent is never planned here: a person calls them first.
 */
import { MINUTE } from "../../../shared/time.js";
import { kmBetween } from "../india.js";
import { CHECK_IN_MIN } from "../reachability.js";
import { DAY, assign, roadMinutes } from "./matching.js";

export const ANSWER_FIRST_MIN = 30; // For the manager's yes and the patient's yes.
export const LOOK = 2 * DAY; // New times are at most this far away.
const NOBODY = 1_000_000; // Costs more than any change of time, so a place for everyone comes first.
const NEVER = NOBODY * 1000;

/** What broke, and until when. The first one is the usual choice. */
export const BACK = { tomorrow: "Not before tomorrow night", today: "In about 12 hours", soon: "In about 4 hours", unknown: "Nobody knows yet" };
export const HOURS = { soon: 4, today: 12, tomorrow: 36, unknown: 48 };

/** Why somebody has no new place, for the hospital's team. */
export const WHY_PERSON = {
  urgent: "Marked as urgent. Please call first.",
  contrast: "No place with contrast has a time that fits.",
  steps: "No step-free place has a time that fits.",
  before: "No free time before the doctor's date.",
  full: "No free time that the patient can reach.",
  taken: "The new time was taken. Please call.",
  refused: "The patient said no. Please call.",
  late: "The patient did not answer in time. Please call.",
  chosen: "You chose to call.",
};

/** An offer that nobody answered in time is over. Everybody works this out in the same way. */
export const standing = (item, now) => (item.status === "offered" && item.keptUntil <= now ? "late" : item.status);
/** Somebody of the hospital's team has to call this patient. */
export const needsCall = (item, now) => ["person", "refused", "late"].includes(standing(item, now));

/**
 * visits: [{ id, from: { lat, lon }, slotStart, service, contrast, stepFree, before, urgent, busy }]
 *         "before" is the doctor's date, or 0. "busy" are times when the patient is somewhere else.
 * times:  [{ place, at, services }]. place: { id, lat, lon, contrast, stepFree, left }. "left" is
 *         how many patients it takes from us, or nothing when only its free times count.
 *
 * Gives one answer for each visit, in the same order: { time, travelMin } or { why }.
 */
export function plan({ visits, times, now }) {
  const drives = new Map();
  const travel = (visit, place) => {
    const key = `${visit.id} ${place.id}`;
    if (!drives.has(key)) drives.set(key, roadMinutes(kmBetween(visit.from, place)));
    return drives.get(key);
  };
  /** "" when it fits, or what is wrong with it. */
  const problem = (visit, { place, at, services }, ignore = "") => {
    if (!services.includes(visit.service) || visit.busy?.includes(at)) return "full";
    if (at > now + LOOK || at < now + (ANSWER_FIRST_MIN + travel(visit, place) + CHECK_IN_MIN) * MINUTE) return "full";
    if (ignore !== "contrast" && visit.contrast && !place.contrast) return "contrast";
    if (ignore !== "steps" && visit.stepFree && !place.stepFree) return "steps";
    if (ignore !== "before" && visit.before && at > visit.before) return "before";
    return "";
  };
  const open = visits.filter((visit) => !visit.urgent);

  // A place that takes only some patients: rows of nobody use up the rest of its free times.
  const rows = open.map((visit) => [
    ...times.map((time) => (problem(visit, time) ? NEVER : Math.abs(time.at - visit.slotStart) / MINUTE + travel(visit, time.place))),
    ...open.map(() => NOBODY),
  ]);
  for (const place of new Map(times.map((time) => [time.place.id, time.place])).values()) {
    const own = times.map((time) => time.place.id === place.id);
    const spare = own.filter(Boolean).length - (place.left ?? Infinity);
    for (let i = 0; i < spare; i += 1) rows.push([...own.map((yes) => (yes ? 0 : NEVER)), ...open.map(() => NEVER)]);
  }
  const chosen = assign(rows);

  return visits.map((visit) => {
    if (visit.urgent) return { why: "urgent" };
    const time = times[chosen[open.indexOf(visit)]];
    if (time) return { time, travelMin: travel(visit, time.place) };
    if (times.some((one) => !problem(visit, one))) return { why: "full" }; // There were times, and other patients have them.
    // The one rule that stands in the way. Without it there would be a time.
    return { why: ["contrast", "steps", "before"].find((rule) => times.some((one) => !problem(visit, one, rule))) ?? "full" };
  });
}

/** What the screens count. */
export function summary(rescue, now) {
  const count = (list) => rescue.items.filter((item) => list.includes(standing(item, now))).length;
  const shifts = rescue.items.filter((item) => item.place && ["proposed", "offered", "accepted"].includes(standing(item, now))).map((item) => Math.abs(item.slotStart - item.from) / MINUTE);
  return {
    all: rescue.items.length, planned: count(["proposed"]), waiting: count(["offered"]), moved: count(["accepted"]), call: rescue.items.filter((item) => needsCall(item, now)).length, done: count(["called"]),
    places: new Set(rescue.items.filter((item) => item.place).map((item) => item.place.id)).size,
    shift: shifts.length ? Math.round(shifts.reduce((sum, item) => sum + item, 0) / shifts.length) : null,
  };
}

/** What a plan costs and changes, to compare two of them. "shift", "drive" and "fee" are for one patient on
 *  average. "minutes" is what the plan keeps small: the change of time and the drive together. */
export function totals(items) {
  const placed = items.filter((item) => item.status === "proposed");
  const average = (of) => (placed.length ? Math.round(placed.reduce((sum, item) => sum + of(item), 0) / placed.length) : 0);
  const shift = (item) => Math.abs(item.slotStart - item.from) / MINUTE;
  return { placed: placed.length, call: items.length - placed.length, shift: average(shift), drive: average((item) => item.travelMin), minutes: average((item) => shift(item) + item.travelMin), fee: average((item) => item.place.fee) };
}

/** All times for a centre are on the centres' own clock. */
const forCentre = (at) => new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(at);
/**
 * What the centres' agents may know about a broken machine: numbers and two times, and no person.
 * "visit" gives the booking of one line, when the hospital has it.
 */
export function needOf(rescue, visit, now) {
  const open = rescue.items.filter((item) => item.why !== "urgent").map((item) => visit(item.bookingId) ?? item); // A visit at a centre is not in the hospital's own list. The line knows enough.
  const count = (name) => open.filter((item) => item[name]).length;
  return {
    patients: open.length, from: forCentre(now + ANSWER_FIRST_MIN * MINUTE), to: forCentre(now + LOOK), contrast: count("contrast"), step_free: count("stepFree"),
    ...(rescue.centre && { broke: `CT scanner of ${rescue.centre.name}` }), ...(rescue.priority?.places && { priority: `${rescue.centre.name} took other organisations' patients before, so the other centres open extra times. The plan counts them in already.` }),
    centres: rescue.asked.map(({ id, name, host }) => ({ id, name, host })),
  };
}
