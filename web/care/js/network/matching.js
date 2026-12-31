// Finds the provider that can see a patient soonest. Fixed rules, no AI and no randomness: the
// same facts always give the same answer, and every answer has a reason that people can read.
//
//   seen at = the first free time that the patient can reach + the provider's usual delay
//   order   = seen at + a small penalty for providers that often say no or run late
//
// Nobody can pay for a better place in the list.
import { MINUTE } from "../../../shared/time.js";
import { kmBetween } from "../india.js";
import { CHECK_IN_MIN } from "../reachability.js";

export const RADIUS_KM = 20;
export const ACTIVE = ["requested", "accepted", "arrived"]; // A booking in one of these holds its time.
const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
export const SOON = 36 * HOUR; // "Who can see me soonest" looks this far.
export const BOOK_DAYS = 14; // A patient can choose a time up to this many days ahead.
export const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6]; // 0 is Sunday.

/** Minutes by road, from a straight line: only where we don't know the roads. Roads are longer than the line, and towns are slow. */
export const roadMinutes = (km) => Math.max(2, Math.round((km * 1.35) / (28 / 60)) + 2);

const clocks = new Map();
const shifts = new Map();
/**
 * The place's wall clock, as milliseconds since 1970 there. Asking Intl is slow, so each quarter
 * of an hour is asked once. No clock on Earth changes inside a quarter.
 */
export function localTime(ms, zone) {
  const key = `${zone} ${Math.floor(ms / (15 * MINUTE))}`;
  let shift = shifts.get(key);
  if (shift === undefined) {
    if (!clocks.has(zone)) clocks.set(zone, new Intl.DateTimeFormat("en-GB", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }));
    const part = Object.fromEntries(clocks.get(zone).formatToParts(ms).map(({ type, value }) => [type, Number(value)]));
    shift = Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute) - Math.floor(ms / MINUTE) * MINUTE;
    if (shifts.size > 20_000) shifts.clear();
    shifts.set(key, shift);
  }
  return ms + shift;
}
/** Minutes since midnight at the provider's place. */
export const minuteOfDay = (ms, zone) => Math.floor((localTime(ms, zone) % DAY) / MINUTE);
/** A number for the day at the provider's place. Tomorrow is one more. */
export const dayNumber = (ms, zone) => Math.floor(localTime(ms, zone) / DAY);
export const weekday = (ms, zone) => (dayNumber(ms, zone) + 4) % 7; // 1 January 1970 was a Thursday.
export const readTime = (text) => { const [hours, minutes] = text.split(":").map(Number); return hours * 60 + minutes; };

/** True inside the working hours. "20:00 to 08:00" goes past midnight, and equal times mean all day. */
export function isOpen(provider, ms, zone) {
  const [now, from, to] = [minuteOfDay(ms, zone), readTime(provider.opens), readTime(provider.closes)];
  if (from === to) return true;
  return from < to ? now >= from && now + provider.slotMin <= to : now >= from || now + provider.slotMin <= to;
}

/** The people who see patients there. A provider without a list works alone. */
export const doctorsOf = (provider) => (provider.doctors?.length ? provider.doctors
  : [{ id: "", name: provider.name, services: provider.services, days: ALL_DAYS, opens: provider.opens, closes: provider.closes, active: true, closed: provider.closed ?? [] }]);
export const doctorOf = (provider, id) => (provider ? doctorsOf(provider).find((item) => item.id === id) ?? null : null);

/** True when this doctor works at that time: the place is open, and it is their day and their hours. */
export const worksAt = (provider, doctor, ms, zone) => isOpen(provider, ms, zone)
  && doctor.days.includes(weekday(ms, zone)) && isOpen({ opens: doctor.opens, closes: doctor.closes, slotMin: provider.slotMin }, ms, zone);

/** The free times with the doctors who have each one: [{ at, doctors }], soonest first. */
export function openTimes(provider, { now, zone, bookings = [], from = now, limit = 1, ahead = SOON, except = null, service = "", doctorId = "" }) {
  const taken = new Set(bookings.filter((item) => item.providerId === provider.id && item.id !== except && ACTIVE.includes(item.status)).map((item) => `${item.doctorId ?? ""} ${item.slotStart}`));
  const doctors = doctorsOf(provider).filter((item) => item.active && (!service || item.services.includes(service)) && (!doctorId || item.id === doctorId));
  const step = provider.slotMin * MINUTE;
  const earliest = Math.max(from, now + provider.noticeMin * MINUTE);
  const found = [];
  if (!doctors.length) return found;
  for (let at = Math.ceil(earliest / step) * step; at <= now + ahead && found.length < limit; at += step) {
    const free = doctors.filter((doctor) => !doctor.closed.includes(at) && !taken.has(`${doctor.id} ${at}`) && worksAt(provider, doctor, at, zone));
    if (free.length) found.push({ at, doctors: free });
  }
  return found;
}

/** Puts the times under their day at the provider's place: Map(day number -> times). */
export function byDay(times, zone) {
  const days = new Map();
  for (const time of times) {
    const day = dayNumber(time.at, zone);
    if (!days.has(day)) days.set(day, []);
    days.get(day).push(time);
  }
  return days;
}

/** Only the times. */
export const freeTimes = (provider, options) => openTimes(provider, options).map((item) => item.at);

/** The average delay of the last five visits. This is a plain average, not a trained model. */
export function usualDelay({ delays }) {
  const last = delays.slice(-5);
  return last.length ? Math.round(last.reduce((sum, item) => sum + item, 0) / last.length) : 0;
}

export function acceptance({ accepted, refused }) {
  return accepted + refused ? accepted / (accepted + refused) : null;
}

/** Extra minutes, and why. A new provider with fewer than five answers gets none. */
export function penalty(provider) {
  const why = [];
  let minutes = 0;
  if (provider.accepted + provider.refused >= 5 && acceptance(provider) < 0.8) {
    minutes += Math.min(10, Math.round((0.8 - acceptance(provider)) * 25));
    why.push(`accepts ${Math.round(acceptance(provider) * 100)}% of requests`);
  }
  if (provider.delays.slice(-5).filter((delay) => delay > 15).length >= 3) {
    minutes += 5;
    why.push("often runs late");
  }
  return { minutes, why: why.join(" and ") };
}

/**
 * Ranks the providers for one patient.
 *
 * "driveTo" gives a provider's drive by the actual roads, { minutes, km }, or nothing where the
 * roads are not known. Then the time is an estimate from the straight line.
 *
 * Returns { matches, excluded }. Each match has the provider, the doctor who is free, km, travelMin, slotStart, readyAt,
 * delayMin, seenAt, penalty and score. Each excluded one has the provider and a reason.
 */
export function match({ providers, bookings = [], service, from, now, zone, radiusKm = RADIUS_KM, prefer = "", stepFree = false, tried = [], driveTo = () => null }) {
  const matches = [];
  const excluded = [];
  for (const provider of providers) {
    const no = (reason) => excluded.push({ provider, km, reason });
    const straight = kmBetween(from, provider);
    const drive = driveTo(provider);
    const km = drive?.km ?? straight;
    if (provider.stage !== "live") { no("not_live"); continue; }
    if (!provider.services.includes(service)) { no("no_service"); continue; }
    if (straight > radiusKm) { no("too_far"); continue; }
    if (stepFree && !provider.stepFree) { no("steps"); continue; }
    if (!provider.available) { no("paused"); continue; }
    if (tried.includes(provider.id)) { no("tried"); continue; }
    const travelMin = drive?.minutes ?? roadMinutes(straight);
    const readyAt = now + (travelMin + CHECK_IN_MIN) * MINUTE;
    // Only times that the patient can reach are looked at, so none has to be taken back later.
    const [first] = openTimes(provider, { now, zone, bookings, from: readyAt, service });
    if (!first) { no("full"); continue; }
    const slotStart = first.at;
    const delayMin = usualDelay(provider);
    const extra = penalty(provider);
    const seenAt = slotStart + delayMin * MINUTE;
    matches.push({ provider, doctor: first.doctors[0], km, travelMin, readyAt, slotStart, delayMin, seenAt, penalty: extra, score: seenAt + extra.minutes * MINUTE });
  }
  const liked = ({ provider }) => Number(prefer !== "" && provider.kind === prefer);
  matches.sort((a, b) => a.score - b.score || a.travelMin - b.travelMin || liked(b) - liked(a) || a.provider.id.localeCompare(b.provider.id));
  return { matches, excluded };
}

export const EXCLUDED = {
  not_live: "HQ has not opened this profile to patients.",
  no_service: "Does not offer this type of care.",
  too_far: "Too far away for this search.",
  steps: "Its profile does not say that the entrance is step-free.",
  paused: "Not taking new patients right now.",
  tried: "Already asked for this visit.",
  full: "No free time that you can reach in the next 36 hours.",
};

/** Why the first match is first, compared with the nearest one. */
export function whyFirst(matches, timeText) {
  const [best] = matches;
  if (!best) return "";
  const nearest = matches.reduce((a, b) => (b.km < a.km ? b : a));
  if (nearest === best) return "It is the nearest of these, and also the soonest.";
  if (nearest.seenAt > best.seenAt) return `${nearest.provider.name} is nearer, but sees you later: ${timeText(nearest.seenAt)}.`;
  return `${nearest.provider.name} is nearer, but it ${nearest.penalty.why || "is less certain"}.`;
}

/* ---- HQ's simulation: one patient at a time, or a small group together ---- */

/** Gives each row its own column at the lowest total cost (the Hungarian method). Needs rows <= columns. */
export function assign(cost) {
  const n = cost.length;
  const m = cost[0]?.length ?? 0;
  const u = new Array(n + 1).fill(0);
  const v = new Array(m + 1).fill(0);
  const owner = new Array(m + 1).fill(0);
  const way = new Array(m + 1).fill(0);
  for (let i = 1; i <= n; i += 1) {
    owner[0] = i;
    let column = 0;
    const least = new Array(m + 1).fill(Infinity);
    const used = new Array(m + 1).fill(false);
    do {
      used[column] = true;
      const row = owner[column];
      let step = Infinity;
      let next = 0;
      for (let j = 1; j <= m; j += 1) {
        if (used[j]) continue;
        const left = cost[row - 1][j - 1] - u[row] - v[j];
        if (left < least[j]) { least[j] = left; way[j] = column; }
        if (least[j] < step) { step = least[j]; next = j; }
      }
      for (let j = 0; j <= m; j += 1) {
        if (used[j]) { u[owner[j]] += step; v[j] -= step; } else least[j] -= step;
      }
      column = next;
    } while (owner[column] !== 0);
    do { const before = way[column]; owner[column] = owner[before]; column = before; } while (column);
  }
  const chosen = new Array(n).fill(-1);
  for (let j = 1; j <= m; j += 1) if (owner[j]) chosen[owner[j] - 1] = j - 1;
  return chosen;
}

/** Repeatable "random" numbers from 0 to 1, so a simulation can be run again. */
export function numbersFrom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NO_VISIT = 100_000; // Costs more than any wait, so a group first gives as many patients as it can a visit.

/** The same invented patients, matched nearest-first and as a group. Waits are in minutes. */
export function simulate({ providers, bookings, now, zone, centre, count = 12, seed = 1 }) {
  const next = numbersFrom(seed);
  const open = providers.filter((provider) => provider.stage === "live" && provider.available);
  const services = [...new Set(open.flatMap((provider) => provider.services))].sort();
  if (!services.length) return null;
  const patients = Array.from({ length: count }, () => {
    const [angle, km] = [next() * 2 * Math.PI, 2 + next() * 10];
    const lat = centre.lat + (Math.sin(angle) * km) / 111.32;
    return { service: services[Math.floor(next() * services.length)], lat, lon: centre.lon + (Math.cos(angle) * km) / (111.32 * Math.cos((lat * Math.PI) / 180)) };
  });
  const times = open.flatMap((provider) => openTimes(provider, { now, zone, bookings, limit: 6 })
    .flatMap(({ at, doctors }) => doctors.map((doctor) => ({ provider, doctor, slotStart: at, delay: usualDelay(provider) }))));
  const travel = patients.map((patient) => new Map(open.map((provider) => [provider.id, roadMinutes(kmBetween(patient, provider))])));
  const wait = (i, { provider, doctor, slotStart, delay }) => {
    const ready = now + (travel[i].get(provider.id) + CHECK_IN_MIN) * MINUTE;
    if (!doctor.services.includes(patients[i].service) || ready > slotStart) return null;
    return Math.round((slotStart - now) / MINUTE) + delay;
  };

  const used = new Set();
  const nearest = patients.map((_, i) => {
    const [choice] = times.map((time, j) => ({ j, drive: travel[i].get(time.provider.id), at: time.slotStart, wait: used.has(j) ? null : wait(i, time) }))
      .filter((item) => item.wait !== null)
      .sort((a, b) => a.drive - b.drive || a.at - b.at);
    if (!choice) return null;
    used.add(choice.j);
    return { wait: choice.wait, provider: times[choice.j].provider };
  });

  // One extra column for each patient means "no visit", so the group always has an answer.
  const cost = patients.map((_, i) => [...times.map((time) => wait(i, time) ?? NO_VISIT * 2), ...patients.map(() => NO_VISIT)]);
  const group = assign(cost).map((j, i) => (cost[i][j] >= NO_VISIT ? null : { wait: cost[i][j], provider: times[j].provider }));

  const sum = (list) => {
    const waits = list.filter(Boolean).map((item) => item.wait);
    return { placed: waits.length, average: waits.length ? Math.round(waits.reduce((a, b) => a + b, 0) / waits.length) : null, longest: waits.length ? Math.max(...waits) : null };
  };
  return { patients, nearest, group, summary: { nearest: sum(nearest), group: sum(group) } };
}
