// How good are the plans? Many invented breakdowns, each solved by hand and by the real code.
//   npm run measure            1000 breakdowns, and writes web/care/data/results.json
//   npm run measure -- 50      fewer, and only prints
//
// The plan, the scan centres' desks and the help ledger's extra times are the same code as on the
// site. Three things are assumptions, and the results page says so: the patients, how full the
// centres are, and how long a phone call takes. No real hospital was measured.
import { writeFileSync } from "node:fs";
import { Desk } from "../server/scans/desk.js";
import { CENTRES } from "../server/scans/centres.js";
import { DAY, numbersFrom } from "../web/care/js/network/matching.js";
import { ANSWER_FIRST_MIN, plan } from "../web/care/js/network/rescue.js";
import { CHECK_IN_MIN } from "../web/care/js/reachability.js";
import { MINUTE } from "../web/shared/time.js";

const HOUR = 60 * MINUTE;
const HOSPITAL = { lat: 17.6805, lon: 74.0183 };
const FIRST_DAY = Date.parse("2027-01-04T00:00:00+05:30");
export const CALLS = { list: 4, keep: 3, patient: 3 }; // Minutes for one phone call: a centre's free times, keeping one, and one patient.
const HELPER_PLACES = 3; // The centre that fails took three patients more than it gave away.

/** One breakdown: when it happens, and who is on the scanner's list for the next 36 hours (08:00 to 20:00). */
export function breakdown(seed) {
  const next = numbersFrom(seed * 7919 + 17);
  const between = (low, high) => low + next() * (high - low);
  const now = FIRST_DAY + seed * DAY + Math.floor(between(7, 19) * 60) * MINUTE;
  const slots = [];
  for (let at = Math.ceil((now + 60 * MINUTE) / (20 * MINUTE)) * 20 * MINUTE; at < now + 36 * HOUR; at += 20 * MINUTE) {
    const minute = Math.round((at - FIRST_DAY) / MINUTE) % 1440;
    if (minute >= 480 && minute < 1200) slots.push(at);
  }
  const wanted = Math.floor(between(6, 17));
  const visits = [];
  while (visits.length < wanted && slots.length) {
    const [slotStart] = slots.splice(Math.floor(next() * Math.min(slots.length, wanted * 2)), 1); // Most of them are soon.
    visits.push({
      service: "scan", slotStart, from: { lat: HOSPITAL.lat + between(-0.09, 0.09), lon: HOSPITAL.lon + between(-0.09, 0.09) },
      contrast: next() < 0.3, stepFree: next() < 0.2, urgent: next() < 0.08, before: slotStart + between(0.5, 3) * DAY, busy: [],
    });
  }
  return { now, visits: visits.sort((a, b) => a.slotStart - b.slotStart).map((item, i) => ({ ...item, id: `v${i}` })) };
}

const timesOf = (desks) => desks.flatMap((desk) => {
  const place = { ...desk.facts(), left: desk.left };
  return desk.free().map((at) => ({ place, at, services: ["scan"] }));
});
const ids = Object.keys(CENTRES);

/** One careful person with a phone: asks every centre once, then finds the best free time for one patient after the other, the earliest scan first. */
export function byHand({ now, visits }, calls = CALLS) {
  const desks = ids.map((id) => new Desk(id, { now }));
  let clock = now + ids.length * calls.list * MINUTE;
  const lines = visits.filter((item) => !item.urgent).map((visit) => {
    // On the phone the patient answers at once, so the plan's half hour for two answers is not needed.
    const [found] = plan({ visits: [visit], times: timesOf(desks).filter((item) => item.at > clock), now: clock - ANSWER_FIRST_MIN * MINUTE + (calls.keep + calls.patient) * MINUTE });
    if (found.time) desks.find((desk) => desk.id === found.time.place.id).keep([{ at: found.time.at, contrast: visit.contrast, step_free: visit.stepFree }]);
    clock += ((found.time ? calls.keep : 0) + calls.patient) * MINUTE;
    // Too late: this patient had to leave home for the broken scanner before the phone rang.
    return { visit, ...found, tooLate: clock > visit.slotStart - (CHECK_IN_MIN + 15) * MINUTE };
  });
  return { lines, minutes: (clock - now) / MINUTE };
}

function byPlan({ now, visits }, desks) {
  const open = visits.filter((item) => !item.urgent);
  return plan({ visits: open, times: timesOf(desks), now }).map((item, i) => ({ visit: open[i], ...item }));
}
/** As the agents do it: each centre gives its group offer, and the plan counts them in. */
function withAgents(one, { without = "", ask = true, more = () => ({}) } = {}) {
  const patients = one.visits.filter((item) => !item.urgent).length;
  const desks = ids.filter((id) => id !== without).map((id) => {
    const offer = new Desk(id, { now: one.now }).makeOffer({ patients, from: one.now + ANSWER_FIRST_MIN * MINUTE, to: one.now + 2 * DAY });
    return new Desk(id, { now: one.now, offer: ask && offer.ok ? offer : null, ...more(id) });
  });
  return byPlan(one, desks);
}

/** The busiest centre fails an hour later. Its patients go to the others, with and without its help counted. */
function second(one, lines) {
  const count = (id) => lines.filter((item) => item.time?.place.id === id).length;
  const [failed] = [...ids].sort((a, b) => count(b) - count(a));
  const now = one.now + HOUR;
  const visits = lines.filter((item) => item.time?.place.id === failed && item.time.at > now).map(({ visit, time }) => ({ ...visit, slotStart: time.at }));
  // What the other centres keep for this hospital already is not free any more.
  const record = (id) => ({ items: lines.filter((item) => item.time?.place.id === id).map((item) => ({ id: item.visit.id, at: item.time.at, status: "booked", reference: "" })) });
  const run = (ask, pass) => withAgents({ now, visits }, { without: failed, ask, more: (id) => ({ record: record(id), pass }) });
  const help = { places: HELPER_PLACES };
  return { listed: run(false, null), ledger: run(false, help), agents: run(true, null), both: run(true, help) };
}

const mean = (list) => (list.length ? list.reduce((sum, item) => sum + item, 0) / list.length : 0);
const round = (value, digits = 1) => Number(value.toFixed(digits));
function tell(all) {
  const lines = all.flat();
  const placed = lines.filter((item) => item.time);
  const away = placed.map((item) => Math.abs(item.time.at - item.visit.slotStart) / MINUTE).sort((a, b) => a - b);
  const left = lines.filter((item) => !item.time);
  return {
    patients: lines.length, no_centre_has_it: round((100 * left.filter((item) => ["contrast", "steps"].includes(item.why)).length) / lines.length), placed: round((100 * placed.length) / lines.length), everyone: round((100 * all.filter((one) => one.every((item) => item.time)).length) / all.length),
    away: Math.round(mean(away)), away_median: Math.round(away[Math.floor(away.length / 2)] ?? 0), drive: Math.round(mean(placed.map((item) => item.travelMin))), fee: Math.round(mean(placed.map((item) => item.time.place.fee))),
  };
}

export function measure(runs) {
  const all = Array.from({ length: runs }, (_, seed) => breakdown(seed)).filter((one) => one.visits.some((item) => !item.urgent));
  const hand = all.map((one) => byHand(one));
  const listed = all.map((one) => byPlan(one, ids.map((id) => new Desk(id, { now: one.now }))));
  const agents = all.map((one) => withAgents(one));
  const again = all.map((one, i) => second(one, agents[i])).filter((item) => item.both.length);
  const phone = (calls) => { const each = all.map((one) => byHand(one, calls)); return { minutes: Math.round(mean(each.map((item) => item.minutes))), too_late: round((100 * each.flatMap((item) => item.lines).filter((item) => item.tooLate).length) / each.flatMap((item) => item.lines).length) }; };
  const worse = all.filter((_, i) => agents[i].filter((item) => item.time).length < hand[i].lines.filter((item) => item.time).length).length;
  return {
    runs: all.length, patients: all.reduce((sum, one) => sum + one.visits.length, 0), urgent: all.flatMap((one) => one.visits).filter((item) => item.urgent).length,
    hand: tell(hand.map((item) => item.lines)), listed: tell(listed), agents: tell(agents), worse,
    calls: CALLS, phone: { short: phone({ list: 2, keep: 1.5, patient: 1.5 }), usual: phone(CALLS), long: phone({ list: 8, keep: 6, patient: 6 }) },
    second: { runs: again.length, places: HELPER_PLACES, ...Object.fromEntries(["listed", "ledger", "agents", "both"].map((way) => [way, tell(again.map((item) => item[way]))])) },
  };
}

if (process.argv[1] === import.meta.filename) {
  const runs = Number(process.argv[2] ?? 1000);
  const results = measure(runs);
  console.log(JSON.stringify(results, null, 2));
  if (!process.argv[2]) writeFileSync(new URL("../web/care/data/results.json", import.meta.url), `${JSON.stringify(results, null, 2)}\n`);
}
