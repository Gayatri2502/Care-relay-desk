// The care site's functions that agents can call. The runtime loads this file through
// "actions.module" in agent-manifest.json and offers each one as website_<name>.
//
// Every rule lives in js/page.js and js/reachability.js. This file only turns their
// answers into plain facts. It leaves out the patient's name and place, the doctor's name
// and the demo code, so none of them reaches the AI provider.
import { MINUTE, clockText, minutesText } from "../shared/time.js";
import { session } from "./js/current.js";
import { KINDS } from "./js/network/records.js";
import { explain, nearestNote, rankOffers } from "./js/reachability.js";
import { DEPARTMENTS, departmentName } from "../shared/departments.js";
import { STILL, STOPPED, Stopped } from "../shared/agent-hand.js";
import { withResult } from "../shared/results.js";
import { RESULTS } from "./js/action-results.js";
import { whyListed } from "./js/india.js";
import { BOOK_DAYS, dayNumber, minuteOfDay } from "./js/network/matching.js";
import { directoryRows } from "./js/views.js";

/** The assistant's pointer. It shows each step on the page, and does nothing in the tests. */
const handOf = (page) => page.hand ?? STILL;
/** Steps that the visitor can stop. After a stop nothing more happens, and the agent hears why. */
async function drive(page, steps) {
  try {
    return await handOf(page).run(() => steps(handOf(page)));
  } catch (error) {
    if (error instanceof Stopped) return { ok: false, reason: STOPPED };
    throw error;
  }
}
/** Only shows something. What the answer says never depends on it. */
const show = async (page, steps) => { await drive(page, steps); };

/** For a selector: ids are ours, and anything else is left out. */
const safe = (id) => String(id).replace(/[^\w.-]/g, "");

const NOTHING = { type: "object", properties: {}, additionalProperties: false };
const EMERGENCY = "Call 112 now. Do not wait for this service.";

const SIGN_IN = "The visitor can press \"Sign in\" at the top right of the page. One press there opens a demo patient.";
const NEEDS_SIGN_IN = { ok: false, reason: `Nothing was changed. The visitor is not signed in. ${SIGN_IN}` };
/** Said as a step to take, because small models pass a plain reason on and stop. */
const NEEDS_PATIENT = {
  ok: false,
  reason: `Not finished: nobody is signed in, so this site does not know where the visitor is. ${SIGN_IN}`,
  next_step: "Call website_use_demo_patient now. Then call this tool again. In your answer, say that it is for a demo patient.",
};

const bookingFacts = (page) => {
  if (!page.booking) return null;
  const { clinicId, slotStart, status, reference } = page.booking;
  const clinic = page.clinicFrom(clinicId);
  const meaning = {
    reported: "The clinic's page reported this booking.",
    verified: "The clinic's own records confirm this booking.",
    unknown: "The clinic's page closed before it answered. It may or may not be booked. Do not book again. The visitor should press \"Check with the clinic\" on the page.",
    not_found: "The clinic has no booking. The visitor can press \"Start again\" on the page.",
    cancelled: "The clinic's records show that it was cancelled.",
  }[status];
  return {
    clinic: clinic.name, place: clinic.place, slot_time: clockText(slotStart), status, meaning,
    ...(reference && { reference, leave_home_by: clockText(page.leaveBy(slotStart, clinic)) }),
  };
};

const VISIT = {
  requested: "waiting for the provider's answer, not booked yet", accepted: "booked and confirmed", declined: "the provider said no", expired: "the provider did not answer in time",
  cancelled: "cancelled", arrived: "the patient is there", completed: "finished", missed: "missed",
};

export function visitState(page) {
  return {
    signed_in: Boolean(page.patient),
    ...(page.patient ? { patients_place: "Known to this site. Never ask for it." } : { sign_in: SIGN_IN }),
    which_clinic: "Not in this result. Ask access_finder: it works out which clinic the visitor can reach.",
    demo_time: clockText(page.clock.now()),
    doctor_deadline: clockText(page.deadline),
    deadline_note: "The doctor set this deadline. Nobody on this site can change it.",
    service_code: page.data.instruction.service_code,
    clinics_site_contact: page.clinicAccess,
    has_booking: Boolean(page.booking),
    booking: bookingFacts(page),
    // What this visitor asked providers on the Book tab for. No name, place or type of care.
    visits: [...page.care.upcoming, ...page.care.history].slice(0, 5).map((item) => ({ provider: page.care.network.provider(item.providerId)?.name ?? "A provider", time: page.care.when(item.slotStart), status: VISIT[item.status] })),
    callback_requested: page.waitsForCall,
    coordinator: `${page.data.coordinator.name}, care coordinator`,
    clinics_link: page.link.home,
    emergency: EMERGENCY,
    demo: "This website is a demo: its clinics, times and bookings are not real. Say so only if the visitor asks or seems to rely on it for care.",
  };
}

/** The answer in full. Code writes it, so a model does not have to put the times together. */
const says = (page, { clinic, slotStart }) => `${clinic.name} can see you at ${clockText(slotStart)}. Leave home by ${clockText(page.leaveBy(slotStart, clinic))}.`;

/** Slots with this site's own verdict on each. It changes nothing that the visitor chose. */
export async function findSlots(page, { service_code: service, leave_in_minutes: wait = 0 }) {
  if (!page.patient) return NEEDS_PATIENT;
  if (service !== page.data.instruction.service_code) return { ok: false, reason: "The doctor's instruction is for urgent_exam only." };
  await page.placeReady;
  if (page.placeState !== "ready") return { ok: false, reason: "The road map did not load, so nobody can say which clinic the visitor can reach. Nothing was booked. They can press \"Try again\" on the page." };
  if (page.clinicAccess === "unasked") {
    // Said as a step to take, because small models pass a plain reason on and stop.
    return {
      ok: false,
      reason: "Not finished: the visitor has not been asked yet whether this page may contact the clinics' site.",
      next_step: "Call the tool clinic_slots now: the browser then asks the visitor. After it answers, call website_find_slots again. If you do not have the tool clinic_slots, stop and reply with exactly this: The clinics must be compared first. Ask access_finder which clinic the visitor can reach, and answer from that.",
    };
  }
  if (page.clinicAccess === "declined") {
    return {
      ok: false,
      reason: "The visitor said no to contacting the clinics' site, so there are no live slots. Do not ask again unless they bring it up. The list below has drive times only, so it cannot say who can see the visitor in time.",
      say_this: "You said no, so nobody was asked and there are no live times. These are the clinics near you, and the buttons on the page still work.",
      directory_updated: clockText(Date.parse(page.data.updated_at)),
      directory_without_slots: directoryRows(page),
    };
  }
  if (!page.slotsAreFresh) await page.loadSlots();
  if (page.slotsState !== "ready") {
    return { ok: false, reason: "The clinics' site did not answer, so nobody can say who has a slot in time. Nothing was booked. The visitor can try again, or ask the care coordinator for a callback." };
  }
  const now = page.clock.now() + wait * MINUTE;
  const offers = page.slots
    .map((slot) => ({ ...slot, clinic: page.clinicFrom(slot.clinicId) }))
    .filter((offer) => offer.clinic);
  const results = rankOffers({ now, deadline: page.deadline, offers });
  const best = results[0]?.ok ? results[0] : null;
  if (best && !wait && page.step === "compare") await show(page, (hand) => hand.point(`#offer-${best.clinic.id}`, "You can reach this one"));
  return {
    ok: true,
    leaving_at: clockText(now),
    ...(wait > 0 && { what_if: "Only an answer to \"what if I leave later\". Do not book from it: call this again without leave_in_minutes." }),
    doctor_deadline: clockText(page.deadline),
    slots_published_at: clockText(Math.max(...page.slots.map((slot) => slot.generatedAt), 0)),
    say_this: (page.openedByAssistant ? "This is the answer for a demo patient. " : "") + (best ? `${says(page, best)} ${nearestNote(results)}` : `No clinic can see you before ${clockText(page.deadline)}. The care coordinator can help you with another way.`),
    ...(results[1]?.ok && { also_possible: says(page, results[1]) }),
    best_offer_id: best?.slotId ?? null,
    ...(!best && { no_clinic: "No clinic can see the visitor in time. Never suggest going past the deadline. Offer a callback from the care coordinator." }),
    offers: results.map((result) => ({
      offer_id: result.slotId,
      clinic: result.clinic.name,
      place: result.clinic.place,
      slot_time: clockText(result.slotStart),
      travel_minutes: result.clinic.travelMin,
      ...(result.clinic.roadM != null && { road_km: Number((result.clinic.roadM / 1000).toFixed(1)) }),
      reachable: result.ok,
      // One time to act on, so a model has nothing to add up.
      ...(result.ok
        ? { leave_home_by: clockText(page.leaveBy(result.slotStart, result.clinic)), why: "The visitor can get there in time." }
        : { why: explain(result) }),
    })),
    clinics_link: page.link.home,
    ...(!wait && { version: page.version }),
  };
}

/** Checks which demo patient is meant, before the visitor is asked. */
export function checkDemo(page, { name = "" }) {
  if (page.patient) return { ok: false, reason: "Somebody is already signed in. To see another patient, the visitor can press the patient's name on the page and choose one." };
  const wanted = name.toLowerCase().split(/\s+/).filter(Boolean);
  const found = page.care.network.demo.find((patient) => wanted.every((word) => patient.name.toLowerCase().includes(word)));
  return found ? { ok: true, found } : { ok: false, reason: `There is no demo patient with that name. ${SIGN_IN}` };
}

/** Signs in the first demo patient, or the one that the visitor named. Never anybody else. */
export async function useDemoPatient(page, args) {
  const { care } = page;
  if (!care.network.fresh) await care.network.look();
  const { ok, reason, found } = checkDemo(page, args);
  if (!ok) return { ok, reason };
  const opened = await drive(page, async (hand) => {
    await hand.press("#sign", "Sign in");
    care.sign();
    await hand.press(`[data-do="care.demoIn"][data-value="${safe(found.user)}"]`, "This demo patient");
    return care.demoByAssistant(found.user);
  });
  if (!opened.ok) {
    care.closeSheet();
    return { ok: false, reason: opened.reason };
  }
  await page.placeReady;
  page.openedByAssistant = true; // Every answer then says that it is for a demo patient.
  return { ok: true, signed_in: true, meaning: "A demo patient is signed in now, and this site knows where the patient is. Go on with the visitor's question, and say that the answer is for a demo patient." };
}

/** Moves the start of the drive to a place that the visitor named. */
export async function setPlace(page, { place }) {
  await page.placeReady;
  const moved = await page.chooseNamed(place);
  if (!moved.ok) return { ok: false, reason: moved.reason };
  await show(page, (hand) => hand.point(".near", "You start from here"));
  return { ok: true, meaning: "The page now starts every drive there. Call website_find_slots or website_find_care for the new answer.", version: page.version };
}

/** Hospitals near the patient, or near a town or village around Satara. Facts from the map only, never a slot. */
export async function findHospitals(page, { place = "" }) {
  const read = await page.readHospitals();
  if (!read.ok) return read;
  const roads = await page.readRoads();
  if (!roads.ok) return roads;
  await page.placeReady;
  const named = place && page.roads.find(place);
  if (place && !named) return { ok: false, reason: "This list covers only towns and villages around Satara. For any other place in India, the visitor can open Hospitals at the top of the page and enter its PIN code." };
  if (!named && !page.patient) return NEEDS_PATIENT;
  const all = page.hospitalsNear(named || page.place);
  const first = all.slice(0, 3).map(({ name, drive_min: minutes }) => (minutes ? `${name} (about ${minutesText(minutes)} by car)` : name));
  return {
    ok: true,
    say_this: first.length ? `The closest hospitals by road are ${new Intl.ListFormat("en").format(first)}. We don't know their open times, so please call before you go.` : "We know no hospital within 20 km.",
    from: named ? named.name : "where the patient is now",
    within_20_km: all.length,
    shortest_drives: all.slice(0, 8).map((hospital) => ({
      name: hospital.name, about_drive_minutes: hospital.drive_min ?? null, straight_km: Number((hospital.straight_m / 1000).toFixed(1)),
    })),
    not_known: "Open slots, opening hours, services, and whether a hospital takes urgent patients. None can be booked here.",
    advice: "Call the hospital before travelling. In an emergency, call 112.",
    source: `© OpenStreetMap contributors, read on ${page.realMap.map_date}. Drive times are estimates with no traffic.`,
  };
}

/**
 * Checks a booking that an agent proposes, before the visitor is asked. An agent must say
 * which clinic the visitor named, so it cannot quietly put another one in its place.
 */
export function checkProposal(page, { offer_id: slotId, version, visitor_asked_for: said }) {
  if (page.patient && !page.slots) return { ok: false, reason: "Nothing was booked. The clinics have not been asked for their open times yet, so nobody knows what is open. Reply with exactly this: The clinics must be compared first. Ask access_finder which clinic the visitor can reach, and answer from that." };
  // The visitor's own last message counts more than what the agent says about it.
  const named = [...new Set([...(page.lastMessage ?? "").matchAll(/(?:clinic|क्लिनिक)\s*([A-D])\b/giu)].map((match) => `Clinic ${match[1].toUpperCase()}`))];
  const wanted = named.length === 1 ? named[0] : said;
  if (wanted !== "earliest") {
    const own = page.results().find((result) => result.clinic.name === wanted);
    if (!own?.ok) return { ok: false, reason: `Nothing was booked. ${wanted} cannot be booked. ${own ? explain(own) : "It has no open slot."} Tell the visitor this. Do not book another clinic unless they ask for it.` };
    if (own.slotId !== slotId) return { ok: false, reason: `Nothing was booked. The visitor asked for ${wanted}, and this offer is for another clinic.` };
  }
  return page.checkOffer(slotId, version);
}

/** Opens the clinic's booking page and waits for what the clinic says. */
export async function bookSlot(page, args) {
  const { offer_id: slotId, version } = args;
  const check = checkProposal(page, args);
  if (!check.ok) return check;
  const opened = await drive(page, async (hand) => {
    await hand.press(`#offer-${check.offer.clinicId} .button`, "Book this time");
    return page.book(slotId, version);
  });
  if (!opened.ok) return { ok: false, reason: opened.reason };
  const outcome = await handOf(page).waiting(opened.done, "Your turn: please finish on the clinic's page");
  if (outcome === "confirmed") {
    const booking = bookingFacts(page);
    return { ok: true, say_this: `${booking.clinic} is booked for ${booking.slot_time}. Your reference is ${booking.reference}. Leave home by ${booking.leave_home_by}.`, booking };
  }
  // A thrown error reaches the agent as "unknown": it may have happened, do not repeat it.
  if (outcome === "unknown") throw new Error(bookingFacts(page).meaning);
  return {
    ok: false,
    reason: {
      taken: "The clinic says that slot is taken. Nothing was booked. Find the slots again.",
      expired: "The clinic's 90-second hold ended. Nothing was booked.",
      cancelled: "The visitor closed the clinic's page or pressed Cancel. Nothing was booked.",
    }[outcome] ?? "Nothing was booked.",
  };
}

/**
 * Who can see the visitor soonest, by the same rules as the Book tab (js/network/matching.js).
 * The model gets drive times only: never where the visitor is, and never a name.
 */
export async function findCare(page, { department }) {
  const { care } = page;
  if (!care.network.centre.moved) await page.readRoads(); // Without the roads, the times are estimates from the distance.
  if (!care.network.ready) return { ok: false, reason: "The list of providers did not load. The visitor can press \"Try again\" on the Book tab. Nothing was booked." };
  if (care.farAway) return { ok: false, reason: "The demo's providers are far from the place on the page. The Book tab offers to move them to the visitor's area." };
  const child = care.patient && care.patient.age < 16 && department !== "child";
  const shown = await drive(page, async (hand) => {
    await openTab(page, hand, "find");
    if (care.service !== department) {
      await hand.press("#f-service", `Type of care: ${departmentName(department)}`);
      care.chooseService(department);
    }
    if (!care.sheet) care.find();
    return { ok: true };
  });
  if (!shown.ok) return shown;
  const { matches } = care.search(department);
  // Only these times can be asked for, so the visitor confirms exactly what the answer said.
  care.offered = new Map(matches.slice(0, 4).map((item) => [item.provider.id, { slotStart: item.slotStart, service: department }]));
  care.offeredTimes = null;
  const [first] = matches;
  if (first) await show(page, (hand) => hand.point(rowOf(first.provider.id), "This one is soonest"));
  return {
    ok: true,
    type_of_doctor: departmentName(department),
    ...(care.stepFree && { only_step_free: "The visitor asked the page for places with a step-free entrance only, so this list has no others." }),
    ...(child && { child: "The patient is a child. Call this again with department child, unless the visitor asks for someone else." }),
    say_this: first
      ? `${first.provider.name} can see you soonest: the visit is at ${care.when(first.slotStart)}, and you would be seen at about ${care.when(first.seenAt)}. The drive takes about ${minutesText(first.travelMin)}, so leave by ${care.when(care.leaveBy(first))}. ${care.whyFirst(matches)}`
      : `Nobody ${care.stepFree ? "with a step-free entrance " : ""}within ${care.radiusKm} km has a time for this in the next 36 hours that you can reach.`,
    providers: matches.slice(0, 4).map((item) => ({
      provider_id: item.provider.id, name: item.provider.name, type: KINDS[item.provider.kind], visit_time: care.when(item.slotStart), seen_at_about: care.when(item.seenAt),
      about_drive_minutes: item.travelMin, usual_delay_minutes: item.delayMin, fee_inr: item.provider.fee, ...(item.penalty.minutes && { placed_lower_because: `It ${item.penalty.why}.` }),
    })),
    patient_chosen: Boolean(care.patient),
    advice: "This is not a diagnosis. If the patient is in danger or gets worse, call 112.",
    demo: "These providers are invented. Say so only if the visitor asks or seems to rely on it for care.",
    version: care.version,
  };
}

/** Opens Book ("find") or My visits ("visits") as a press on its button does. */
async function openTab(page, hand, step) {
  if (page.step === "care" && page.care.step === step) return;
  await hand.press(step === "find" ? "#tab-book" : "#tab-visits", step === "find" ? "Book" : "My visits");
  if (step === "find") page.showCare(); else page.showVisits();
}
const rowOf = (id) => `[data-provider="${safe(id)}"]`;

const PARTS = { morning: [0, 12 * 60], afternoon: [12 * 60, 17 * 60], evening: [17 * 60, 24 * 60] };
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const isoDay = (number) => new Date(number * 86_400_000).toISOString().slice(0, 10);

/** The day that the visitor means, as a number, null for any day, or undefined when it can't be read. */
function dayMeant(text, today) {
  const word = String(text).trim().toLowerCase();
  if (!word) return null;
  if (word === "today") return today;
  if (word === "tomorrow") return today + 1;
  if (WEEKDAYS.includes(word)) return today + ((WEEKDAYS.indexOf(word) - ((today + 4) % 7) + 7) % 7); // 1 January 1970 was a Thursday.
  return /^\d{4}-\d{2}-\d{2}$/.test(word) && !Number.isNaN(Date.parse(word)) ? Date.parse(word) / 86_400_000 : undefined;
}

/** The open visit that the visitor wants to move: { visit } or { reason }. */
function visitMeant(care, name) {
  const wanted = name.trim().toLowerCase();
  const open = care.upcoming;
  const time = wanted.match(/\b\d{1,2}:\d{2}\b/)?.[0].padStart(5, "0") ?? "";
  const provider = wanted.replace(/\b\d{1,2}:\d{2}\b|\b(?:today|tomorrow|at|on)\b|,/g, " ").replace(/\s+/g, " ").trim();
  const found = wanted === "next" ? open.slice(0, 1) : open.filter((item) => {
    const theirs = care.network.providerName(item).toLowerCase();
    return (provider || time) && (theirs.includes(provider) || provider.includes(theirs)) && care.when(item.slotStart).includes(time);
  });
  if (found.length === 1) return { visit: found[0] };
  const list = open.map((item) => `${care.network.providerName(item)}, ${care.when(item.slotStart)}`).join("; ");
  return { reason: open.length ? `It is not clear which visit is meant. The open visits are: ${list}.` : "The visitor has no open visit." };
}

/** Free times to choose from: for a new visit, or for a visit that the patient already has. Changes nothing. */
export async function findTimes(page, { provider_id: id = "", move_visit: name = "", day = "", part = "" }) {
  const { care } = page;
  if (!name && !care.offered?.has(id)) return { ok: false, reason: "That provider_id is not in the last list. Call website_find_care first and use an id from it. To change a visit that the visitor has, use move_visit instead." };
  if (name && !care.patient) return NEEDS_SIGN_IN;
  const { visit = null, reason } = name ? visitMeant(care, name) : {};
  if (reason) return { ok: false, reason };
  const today = dayNumber(care.now, care.zone);
  const wanted = dayMeant(day, today);
  if (wanted === undefined) return { ok: false, reason: "day must be today, tomorrow, a weekday such as friday, or a date as YYYY-MM-DD." };
  const service = visit?.service ?? care.offered.get(id).service;
  const all = care.timesFor({ id, service, move: visit?.id });
  const [from, to] = PARTS[part] ?? [0, 24 * 60];
  const fits = all.filter(({ at }) => (wanted === null || dayNumber(at, care.zone) === wanted) && minuteOfDay(at, care.zone) >= from && minuteOfDay(at, care.zone) < to && at !== visit?.slotStart);
  const seen = new Map(); // Without a day, two times of each day say more than eight of the first one.
  const some = fits.filter(({ at }) => { const key = dayNumber(at, care.zone); seen.set(key, (seen.get(key) ?? 0) + 1); return wanted !== null || seen.get(key) <= 2; }).slice(0, 8);
  care.offeredTimes = { id, move: visit?.id ?? "", version: care.version, times: new Map(some.map(({ at }, i) => [`t${i + 1}`, at])) };
  const provider = visit ? care.network.providerName(visit) : care.network.provider(id).name;
  await show(page, async (hand) => {
    await openTab(page, hand, visit ? "visits" : "find");
    await hand.point(visit ? cardOf(visit.id) : rowOf(id), "Free times here");
  });
  return {
    ok: true, provider, today: isoDay(today), ...(visit && { visit_now: care.when(visit.slotStart) }),
    times: some.map(({ at }, i) => ({ time_id: `t${i + 1}`, time: care.when(at) })),
    ...(!some.length && { none: `No free time fits. The next free ones are ${all.filter(({ at }) => at !== visit?.slotStart).slice(0, 3).map(({ at }) => care.when(at)).join("; ") || `not in the next ${BOOK_DAYS} days`}.` }),
    version: care.version,
  };
}
const cardOf = (id) => `[data-care-visit="${safe(id)}"]`;

/** The time behind a time_id of the last website_find_times, or a reason. */
function timeMeant(care, timeId, { id = "", move = false }) {
  const last = care.offeredTimes;
  if (!last?.times.has(timeId) || (move ? !last.move : last.move || last.id !== id)) return { reason: "That time_id is not in the last website_find_times result. Call it again and use an id from it." };
  return { at: last.times.get(timeId) };
}

/** Presses Book or Change time, a day, a time and the last button, as the visitor would. */
async function chooseAndConfirm(page, hand, { open, button, at, last }) {
  const { care } = page;
  await hand.press(...button);
  const opened = open();
  if (!opened.ok) return opened;
  const day = dayNumber(at, care.zone);
  if (care.sheet.day !== day) {
    await hand.press(`[data-do="care.chooseDay"][data-value="${day}"]`, "This day");
    care.chooseDay(day);
  }
  await hand.press(`[data-do="care.chooseSlot"][data-value="${at}"]`, "This time");
  if (care.sheet?.name === "book") care.chooseSlot(at);
  if (care.sheet?.at !== at) return { ok: false, reason: "Nothing was changed. Somebody else took that time just now. Look for the free times again." };
  await hand.press('[data-do="care.confirmBooking"]', last);
  hand.check();
  return care.confirmBooking();
}

/** The same steps, and what is on the page after them: the visit's card, or the page without a pop-up. */
async function confirmOnPage(page, tab, steps) {
  const { care } = page;
  const sent = await drive(page, async (hand) => {
    await openTab(page, hand, tab);
    return chooseAndConfirm(page, hand, steps);
  });
  if (!sent.ok) {
    // After a stop the visitor may want to go on in this pop-up. After a refusal it only covers the chat.
    if (sent.reason !== STOPPED) care.closeSheet();
    return { sent };
  }
  const visit = care.network.booking(care.sheet.id);
  await show(page, async (hand) => {
    await hand.press('[data-do="care.closeSheet"].primary', "Done");
    care.closeSheet();
    await hand.point(cardOf(visit.id), "Here is your visit");
  });
  if (!handOf(page).stopped) care.closeSheet();
  return { sent, visit };
}

/** Checks a new time for a visit before the visitor is asked. */
export function checkMove(page, { time_id: timeId, version }) {
  const { care } = page;
  if (!care.patient) return NEEDS_SIGN_IN;
  const { at, reason } = timeMeant(care, timeId, { move: true });
  if (reason) return { ok: false, reason };
  const visit = care.upcoming.find((item) => item.id === care.offeredTimes.move);
  if (!visit || version !== care.version) return { ok: false, reason: "Nothing was changed. Something changed after that answer. Call website_find_times again." };
  return { ok: true, visit, slotStart: at };
}

/** Moves the visit to the new time, after the visitor's yes. The old time stays until the server saved the new one. */
export async function moveCare(page, args) {
  const check = checkMove(page, args);
  if (!check.ok) return check;
  const { care } = page;
  const before = care.when(check.visit.slotStart);
  const { sent, visit } = await confirmOnPage(page, "visits", {
    open: () => care.askMove(check.visit.id), button: [`${cardOf(check.visit.id)} [data-do="care.askMove"]`, "Change time"], at: check.slotStart, last: "Save the new time",
  });
  if (!sent.ok) return { ok: false, reason: sent.reason };
  const waits = visit.status === "requested";
  return {
    ok: true, status: VISIT[visit.status], provider: care.network.providerName(visit), old_time: before, visit_time: care.when(visit.slotStart), leave_home_by: care.when(care.leaveBy(visit)),
    meaning: waits ? "The new time was sent. It is NOT booked until this provider accepts." : "The visit is moved to the new time. The page shows it under My visits.",
  };
}

/** Shows the page's own 112 panel. The visitor presses Call: this site never calls by itself. */
export function showEmergencyHelp(page) {
  page.showEmergency?.();
  return { ok: true, say_this: EMERGENCY, meaning: "The page now shows the emergency number 112 with a Call button. Nobody was called: the visitor must press it or dial 112." };
}

/** Checks a proposed visit before the visitor is asked. */
export function checkCare(page, { provider_id: id, version, time_id: timeId = "" }) {
  const { care } = page;
  const offer = care.offered?.get(id);
  if (!offer) return { ok: false, reason: "Nothing was sent. That provider_id is not in the last list. Call website_find_care again and use an id from it." };
  // The visitor's own words count more than what the agent says about them.
  const said = (page.lastMessage ?? "").toLowerCase();
  const named = [...care.offered.keys()].map((key) => care.network.provider(key)).filter((item) => item && said.includes(item.name.toLowerCase()));
  if (named.length === 1 && named[0].id !== id) return { ok: false, reason: `Nothing was sent. The visitor asked for ${named[0].name}, and this is another provider.` };
  if (!care.patient) return { ok: false, reason: "Nothing was sent. The visitor is not signed in. Ask them to press \"Sign in\" at the top right of the page, and then ask again. Never ask for a password here." };
  if (version !== care.version) return { ok: false, reason: "Nothing was sent. Something changed after that answer. Call website_find_care again." };
  const item = care.search(offer.service).matches.find((one) => one.provider.id === id);
  if (!item) return { ok: false, reason: "Nothing was sent. This provider cannot see the visitor any more. Call website_find_care again." };
  const { at, reason } = timeId ? timeMeant(care, timeId, { id }) : { at: offer.slotStart };
  if (reason) return { ok: false, reason: `Nothing was sent. ${reason}` };
  return { ok: true, item, service: offer.service, slotStart: at };
}

/** Books the visit, or asks the provider for it, after the visitor's yes. */
export async function bookCare(page, args) {
  const check = checkCare(page, args);
  if (!check.ok) return check;
  const { care } = page;
  const { sent, visit } = await confirmOnPage(page, "find", {
    open: () => care.chooseProvider(args.provider_id), button: [`${rowOf(args.provider_id)} [data-do="care.chooseProvider"]`, "Book"], at: check.slotStart, last: check.item.provider.instant ? "Confirm booking" : "Send the request",
  });
  if (!sent.ok) return { ok: false, reason: sent.reason };
  const waits = visit.status === "requested";
  return {
    ok: true, status: VISIT[visit.status], provider: check.item.provider.name, visit_time: care.when(check.slotStart), leave_home_by: care.when(care.leaveBy(visit)),
    ...(waits && { answer_by: care.when(visit.answerBy) }),
    meaning: waits ? "The request was sent. It is NOT booked until this provider accepts. The page shows the answer under My visits." : "The visit is booked and confirmed. The page shows it under My visits.",
  };
}

const NOT_SIGNED_IN = "The visitor has not signed in, so this site does not know their area. Tell them the type of doctor that usually sees this. Then ask them to press \"Sign in\" at the top right of the page to see hospitals near them. One press opens a demo patient.";

/** Hospitals around the patient for one type of doctor. Facts from the map only. */
export async function findDoctor(page, { department, pin_code: pin }) {
  const visit = page.hospitals;
  const type = DEPARTMENTS.find((item) => item.id === department);
  if (page.patient && !visit.patient) await visit.open(); // The same patient's record on the Hospitals tab.
  if (!visit.patient) return { ok: false, type_of_doctor: type.name, reason: NOT_SIGNED_IN };
  const from = pin || visit.place?.pin || visit.patient.pin;
  const answer = await visit.lookAround(from, department);
  if (!answer.ok) return answer;
  const { place, found: { hospitals, radius } } = answer;
  visit.offered = new Map(hospitals.slice(0, 5).map((hospital) => [hospital.id, hospital]));
  const first = hospitals[0];
  // On the page too, unless the visitor is writing a request there.
  if (!(page.step === "hospitals" && visit.step === "ask")) {
    const shown = await drive(page, async (hand) => {
      if (page.step !== "hospitals") {
        await hand.press("#tab-hospitals", "Hospitals");
        await page.showHospitals();
      }
      if (visit.place?.pin !== place.pin || visit.step !== "list") await visit.choosePin({ pin: place.pin });
      if (visit.department !== department) await visit.chooseDepartment(department);
      if (first) await hand.point(`[data-hospital="${safe(first.id)}"]`, "The closest that may fit");
      return { ok: true };
    });
    if (!shown.ok) return shown;
  }
  return {
    ok: true,
    type_of_doctor: type.name,
    patient_age: visit.patient.age,
    ...(visit.patient.age < 16 && department !== "child" && { child: "The patient is a child. A children's doctor is usually the right first choice: call this again with department child, unless the visitor asks for someone else." }),
    near: `${place.pin}, ${place.office}, ${place.district}`,
    say_this: first
      ? `For this, people usually see: ${type.name}. The closest that may fit is ${first.name}, about ${first.km.toFixed(1)} km away. Please call before you go.`
      : `We know no hospital for this within ${radius} km of ${place.pin}.`,
    hospitals: hospitals.slice(0, 5).map((hospital) => ({
      hospital_id: hospital.id, name: hospital.name, about_km_straight: Number(hospital.km.toFixed(1)),
      ...(hospital.phone && { phone: hospital.phone }),
      why: whyListed(hospital, department) || "A general hospital near you.",
    })),
    not_known: "Opening hours, free places, names of doctors, prices and quality. Never call one the best.",
    today: visit.today,
    advice: "This is not a diagnosis. If the patient is in danger or gets worse, call 112.",
  };
}

/** Why a callback that an agent proposes should not go ahead, or null. The visitor's own words count. */
export function checkCallback(page) {
  if (page.waitsForCall) return "A callback is already requested.";
  const words = page.lastMessage ?? "";
  return /(?:clinic|क्लिनिक)\s*[A-D]\b/iu.test(words) && !/call|phone|ring|coordinator|कॉल|फोन|फ़ोन/iu.test(words)
    ? "Nothing was asked. The visitor asked about a clinic and not for a callback. Answer that instead." : null;
}

/** Checks a visit request before the visitor is asked, so a made-up hospital never gets that far. */
export function checkRequest(page, { hospital_id: id, department, day, part }) {
  const visit = page.hospitals;
  if (!visit.patient) return { ok: false, reason: NOT_SIGNED_IN };
  const hospital = visit.offered?.get(id) ?? visit.found?.hospitals.find((item) => item.id === id);
  if (!hospital) return { ok: false, reason: "Nothing was sent. That hospital_id is not in the last list. Call website_find_doctor again and use an id from it." };
  const last = new Date(Date.parse(visit.today) + 14 * 86_400_000).toISOString().slice(0, 10);
  if (!(day >= visit.today && day <= last)) return { ok: false, reason: `Nothing was sent. The day must be from ${visit.today} to ${last}.` };
  return { ok: true, hospital, department, part };
}

/** Sends the request after the visitor's yes. It is never a booking. */
export async function requestVisit(page, args) {
  const check = checkRequest(page, args);
  if (!check.ok) return check;
  const sent = await page.hospitals.sendRequest(args, check.hospital);
  if (!sent.ok) return { ok: false, reason: sent.reason };
  page.step = "hospitals";
  page.hospitals.changed(true);
  await show(page, (hand) => hand.point("#view .rows li, #view .card", "Your request"));
  return {
    ok: true,
    say_this: `Your request is waiting for ${check.hospital.name}. It is not booked until the hospital accepts. This is a demo, so please call the hospital to see a doctor.`,
    status: "waiting for the hospital", hospital: check.hospital.name, type_of_doctor: departmentName(args.department), day: args.day, part: args.part,
    meaning: "The request was sent. It is NOT booked until the hospital accepts. The page shows the answer under Your visits. This is a demo, so the hospital does not get it: tell the visitor to call the hospital to see a doctor.",
  };
}

/** The actions, for one page object. Tests pass their own. */
export function careActions(page) {
  return [
    {
      name: "get_visit_state",
      effect: "read",
      description: "Read this visit: the demo time, the doctor's deadline, whether the visitor lets this page contact the clinics' site, and the booking with its status. Call it before you answer about the time, the deadline or a booking, and again in each turn that needs it. It has no slots.",
      inputSchema: NOTHING,
      execute: () => visitState(page),
    },
    {
      name: "find_care",
      effect: "read",
      description: "For a visitor who says what is wrong, asks for a type of doctor or wants to be seen soon: ranks the providers on the Book tab by when they can see this visitor. The site works it out from drive times, free times and usual delays, so never work it out yourself. You choose the department from the visitor's words. It already knows where the visitor starts. Returns provider_id and the version for website_book_care. It shows the same answer on the page and books nothing.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["department"],
        properties: { department: { type: "string", enum: DEPARTMENTS.map((item) => item.id), description: DEPARTMENTS.map((item) => `${item.id}: ${item.treats}`).join("; ") } },
      },
      execute: (args) => findCare(page, args),
    },
    {
      name: "book_care",
      effect: "irreversible",
      description: "Book the visit_time of one provider in the last website_find_care result, only when the visitor asks for it. First call website_find_care in this turn. The browser asks the visitor first. The status in the result says if it is booked, or if it waits for the provider's answer.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["provider_id", "version"],
        properties: {
          provider_id: { type: "string", minLength: 1, maxLength: 24, description: "provider_id from website_find_care." },
          time_id: { type: "string", maxLength: 4, description: "Only for another time than the visit_time: time_id from website_find_times." },
          version: { type: "integer", minimum: 0, description: "version from the last result." },
        },
      },
      execute: (args) => bookCare(page, args),
    },
    {
      name: "find_times",
      effect: "read",
      description: "Free times on a certain day or time of day. For a new visit give provider_id from website_find_care. To change a visit that the visitor already has give move_visit. Returns time_id and version for website_book_care or website_move_care. Books nothing.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          provider_id: { type: "string", maxLength: 24, description: "For a new visit only." },
          move_visit: { type: "string", maxLength: 60, description: "Only to change a visit: the provider's name and the visit's time now, as Blue Kite Clinic 14:30, or next for the next visit." },
          day: { type: "string", maxLength: 12, description: "today, tomorrow, a weekday such as friday, or YYYY-MM-DD. Leave it out for any day." },
          part: { type: "string", enum: ["morning", "afternoon", "evening"], description: "Leave it out for any time of day." },
        },
      },
      execute: (args) => findTimes(page, args),
    },
    {
      name: "move_care",
      effect: "irreversible",
      description: "Move a visit that the visitor already has to another time, only when the visitor asks for it. First call website_find_times with move_visit in this turn. The browser asks the visitor first.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["time_id", "version"],
        properties: {
          time_id: { type: "string", minLength: 1, maxLength: 4, description: "time_id from website_find_times." },
          version: { type: "integer", minimum: 0, description: "version from the same result." },
        },
      },
      execute: (args) => moveCare(page, args),
    },
    {
      name: "show_emergency_help",
      effect: "read",
      description: "Open the page's emergency panel with the number 112 and a Call button. Use it at once, before anything else, when someone may be in danger. It does not call by itself.",
      inputSchema: NOTHING,
      execute: () => showEmergencyHelp(page),
    },
    {
      name: "use_demo_patient",
      effect: "write",
      description: "Sign in a demo patient. Use it when another tool's next_step says so, or when the visitor asks to try the demo. It works only while nobody is signed in, and it can never open an actual patient's record.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: { name: { type: "string", maxLength: 40, description: "Only if the visitor named one of the demo patients. Leave it out otherwise." } },
      },
      execute: (args) => useDemoPatient(page, args),
    },
    {
      name: "set_place",
      effect: "write",
      description: "Change where the patient's drive starts. Use it only when the visitor says that they are somewhere else, and gives a town, a village or a PIN code. This site then works out every drive from there. Books nothing.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["place"],
        properties: { place: { type: "string", minLength: 2, maxLength: 60, description: "The town, village or PIN code that the visitor gave." } },
      },
      execute: (args) => setPlace(page, args),
    },
    {
      name: "find_slots",
      effect: "read",
      description: "Find which clinic slots the visitor can reach before the doctor's deadline. This site works it out from the roads between the patient's exact place and each clinic, and the clinics' published slots, so never work it out yourself. Returns each offer with reachable true or false and why, and the version that website_book_slot needs. Call it again in each turn that needs slots. Changes nothing.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["service_code"],
        properties: {
          service_code: { type: "string", enum: ["urgent_exam"], description: "The service in the doctor's instruction." },
          leave_in_minutes: { type: "integer", minimum: 0, maximum: 50, description: "Only for \"what if I leave later\": minutes from now. Leave it out otherwise." },
        },
      },
      execute: (args) => findSlots(page, args),
    },
    {
      name: "find_hospitals",
      effect: "read",
      description: "List hospitals within 20 km of the patient, or of a town or village around Satara that the visitor names, with drive times, from OpenStreetMap. Use it only when the visitor asks about hospitals and drive times, or names such a place. They have no slots here, and they never answer which clinic the visitor can reach. Always pass on not_known, advice and source.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: { place: { type: "string", maxLength: 60, description: "The town or village that the visitor named. Leave it out for hospitals near the patient." } },
      },
      execute: (args) => findHospitals(page, args),
    },
    {
      name: "find_doctor",
      effect: "read",
      description: "Only for a visitor who asks about hospitals: lists hospitals near the signed-in patient, from the map, that may have a type of doctor. You choose the department from the visitor's words. Uses the patient's PIN code by itself. Returns hospital_id for website_request_visit. Changes nothing.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["department"],
        properties: {
          department: { type: "string", enum: DEPARTMENTS.map((item) => item.id), description: DEPARTMENTS.map((item) => `${item.id}: ${item.treats}`).join("; ") },
          pin_code: { type: "string", maxLength: 16, description: "Only when the visitor names another PIN code. Leave it out otherwise." },
        },
      },
      execute: (args) => findDoctor(page, args),
    },
    {
      name: "request_visit",
      effect: "irreversible",
      description: "Ask one hospital for a visit, only when the visitor asks for it and has named the hospital, the day and the time of day. First call website_find_doctor in this turn and use a hospital_id from it. The browser asks the visitor first. The result is a request that waits for the hospital, never a booking.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["hospital_id", "department", "day", "part"],
        properties: {
          hospital_id: { type: "string", maxLength: 16, description: "hospital_id from website_find_doctor." },
          department: { type: "string", enum: DEPARTMENTS.map((item) => item.id), description: "The same department as in website_find_doctor." },
          day: { type: "string", maxLength: 16, description: "The day as YYYY-MM-DD. Count from today in the website_find_doctor result." },
          part: { type: "string", enum: ["morning", "afternoon", "evening"], description: "The time of day that the visitor chose." },
          note: { type: "string", maxLength: 200, description: "Only if the visitor wants to tell the hospital something. Their own words, with no name or number." },
        },
      },
      execute: (args) => requestVisit(page, args),
    },
    {
      name: "book_slot",
      effect: "irreversible",
      description: "Book one reachable offer, only when the visitor asks. First call website_find_slots in this turn and wait for its result. Use an offer_id with reachable true and the version from that result. The browser asks the visitor, then the clinic's own page opens in a pop-up, holds the slot for 90 seconds and asks for a name there, so never ask for one yourself. Returns the clinic's reference only when the clinic has confirmed.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["visitor_asked_for", "offer_id", "version"],
        properties: {
          visitor_asked_for: { type: "string", enum: ["Clinic A", "Clinic B", "Clinic C", "Clinic D", "earliest"], description: "The clinic that the visitor named, even if it does not fit. Use earliest only if they named none." },
          offer_id: { type: "string", minLength: 1, maxLength: 40, description: "offer_id from website_find_slots." },
          version: { type: "integer", minimum: 0, description: "version from the same website_find_slots result." },
        },
      },
      execute: (args) => bookSlot(page, args),
    },
    {
      name: "request_callback",
      effect: "irreversible",
      description: "Ask the care coordinator for a callback, only when the visitor asks. Use it when no clinic can be reached, the clinics do not answer, or the visitor wants a person. Headquarters gets the request with the name and phone number in the visitor's profile. This is a demo, so nobody will call: say so. Never ask for a phone number.",
      inputSchema: NOTHING,
      execute: async () => {
        const refusal = checkCallback(page);
        if (refusal) return { ok: false, reason: refusal };
        const asked = await page.requestCallback();
        return asked.ok ? { ok: true, requested_at: clockText(page.clock.now()), note: "Headquarters has the request. This is a demo, so nobody will call. Tell the visitor." } : { ok: false, reason: asked.reason };
      },
    },
  ].map((action) => withResult({ ...action, outputSchema: RESULTS[action.name] }));
}

export async function registerActions(actions) {
  for (const action of careActions(await session())) actions.register(action);
}
