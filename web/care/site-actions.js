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
import { withResult } from "../shared/results.js";
import { RESULTS } from "./js/action-results.js";
import { whyListed } from "./js/india.js";
import { directoryRows } from "./js/views.js";

const NOTHING = { type: "object", properties: {}, additionalProperties: false };
const EMERGENCY = "Call 112 now. Do not wait for this service.";

const SIGN_IN = "The visitor can press \"Sign in\" at the top right of the page. One press there opens a demo patient.";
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
  const opened = await care.demoByAssistant(found.user);
  if (!opened.ok) return { ok: false, reason: opened.reason };
  await page.placeReady;
  page.openedByAssistant = true; // Every answer then says that it is for a demo patient.
  return { ok: true, signed_in: true, meaning: "A demo patient is signed in now, and this site knows where the patient is. Go on with the visitor's question, and say that the answer is for a demo patient." };
}

/** Moves the start of the drive to a place that the visitor named. */
export async function setPlace(page, { place }) {
  await page.placeReady;
  const moved = await page.chooseNamed(place);
  if (!moved.ok) return { ok: false, reason: moved.reason };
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
  const opened = page.book(slotId, version);
  if (!opened.ok) return opened;
  const outcome = await opened.done;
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
  if (care.service !== department) care.chooseService(department);
  const { matches } = care.search(department);
  // Only these times can be asked for, so the visitor confirms exactly what the answer said.
  care.offered = new Map(matches.slice(0, 4).map((item) => [item.provider.id, { slotStart: item.slotStart, service: department }]));
  if (page.step === "care" && !care.sheet) care.find();
  const [first] = matches;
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

/** Checks a proposed visit before the visitor is asked. */
export function checkCare(page, { provider_id: id, version }) {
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
  return { ok: true, item, ...offer };
}

/** Books the visit, or asks the provider for it, after the visitor's yes. */
export async function bookCare(page, args) {
  const check = checkCare(page, args);
  if (!check.ok) return check;
  const { care } = page;
  const sent = await care.request({ providerId: args.provider_id, slotStart: check.slotStart, service: check.service });
  if (!sent.ok) return { ok: false, reason: sent.reason };
  page.showVisits();
  const waits = sent.status === "requested";
  return {
    ok: true, status: VISIT[sent.status], provider: check.item.provider.name, visit_time: care.when(check.slotStart), leave_home_by: care.when(care.leaveBy(sent.booking)),
    ...(waits && { answer_by: care.when(sent.booking.answerBy) }),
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
          version: { type: "integer", minimum: 0, description: "version from the same website_find_care result." },
        },
      },
      execute: (args) => bookCare(page, args),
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
