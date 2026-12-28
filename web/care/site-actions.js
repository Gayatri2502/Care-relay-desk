// The care site's functions that agents can call. The runtime loads this file through
// "actions.module" in agent-manifest.json and offers each one as website_<name>.
//
// Every rule lives in js/page.js and js/reachability.js. This file only turns their
// answers into plain facts. It leaves out the patient's name and place, the doctor's name
// and the demo code, so none of them reaches the AI provider.
import { MINUTE, clockText, minutesText } from "../shared/time.js";
import { session } from "./js/current.js";
import { explain, nearestNote, rankOffers } from "./js/reachability.js";
import { DEPARTMENTS, departmentName } from "../shared/departments.js";
import { withResult } from "../shared/results.js";
import { RESULTS } from "./js/action-results.js";
import { whyListed } from "./js/india.js";
import { VISIT, bookCare, dayMeant, findCare, findTimes, moveCare } from "./js/assistant-care.js";
import { drive, handOf, safe, show } from "./js/on-page.js";
import { directoryRows } from "./js/views.js";

/** The same words in several actions. */
const DEPARTMENT = { type: "string", enum: DEPARTMENTS.map((item) => item.id), description: DEPARTMENTS.map((item) => `${item.id}: ${item.treats}`).join("; ") };
/** The model decides: only after its "true" may the page's own sentence be the whole answer, with no second AI call. */
const ONLY_THIS = { type: "boolean", description: "true if this result answers all that the visitor asked, and they write in English. false if they asked anything else too." };
const WHEN = {
  day: { type: "string", maxLength: 22, description: "In their words: today, tomorrow, day after tomorrow, friday, or a date as YYYY-MM-DD. Only if they named a day." },
  part: { type: "string", enum: ["morning", "afternoon", "evening"], description: "Only if they said so." },
  time: { type: "string", maxLength: 8, description: "As 16:30, only if they named a time." },
};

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
      say_this: `You said no, so nobody was asked and there are no live times. These are the clinics near you: ${new Intl.ListFormat("en").format(directoryRows(page).map(({ name, drive }) => `${name} (${drive})`))}. The buttons on the page still work.`,
      directory_updated: clockText(Date.parse(page.data.updated_at)),
      directory_without_slots: directoryRows(page),
    };
  }
  if (!page.slotsAreFresh) await page.loadSlots();
  if (page.slotsState !== "ready") {
    return { ok: false, reason: "The clinics' site did not answer, so nobody can say who has a slot in time. Nothing was booked. The visitor can try again, or ask the care coordinator for a callback.", say_this: "The clinics' site did not answer, so I can't say who has a time for you. Nothing was booked. You can try again, or ask the care coordinator for a call back." };
  }
  const now = page.clock.now() + wait * MINUTE;
  const offers = page.slots
    .map((slot) => ({ ...slot, clinic: page.clinicFrom(slot.clinicId) }))
    .filter((offer) => offer.clinic);
  const results = rankOffers({ now, deadline: page.deadline, offers });
  const best = results[0]?.ok ? results[0] : null;
  page.care.offered = null; // "Book that one" is about this answer now.
  page.clinicSuggested = best?.clinic.name ?? "";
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
    say_this: first.length ? `The closest hospitals by road are ${new Intl.ListFormat("en").format(first)}. We don't know their open times, and none can be booked here, so please call before you go.` : "We know no hospital within 20 km.",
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

/** Shows the page's own 112 panel. The visitor presses Call: this site never calls by itself. */
export function showEmergencyHelp(page) {
  page.showEmergency?.();
  return { ok: true, say_this: EMERGENCY, meaning: "The page now shows the emergency number 112 with a Call button. Nobody was called: the visitor must press it or dial 112." };
}

const NOT_SIGNED_IN = "The visitor has not signed in, so this site does not know their area. Tell them the type of doctor that usually sees this. Then ask them to press \"Sign in\" at the top right of the page to see hospitals near them. One press opens a demo patient.";

/** Hospitals around the patient for one type of doctor. Facts from the map only. */
export async function findDoctor(page, { department: asked, pin_code: pin }) {
  const visit = page.hospitals;
  if (page.patient && !visit.patient) await visit.open(); // The same patient's record on the Hospitals tab.
  const department = asked === "general" && visit.patient?.age < 16 ? "child" : asked;
  const type = DEPARTMENTS.find((item) => item.id === department);
  if (!visit.patient) return { ok: false, type_of_doctor: type.name, reason: NOT_SIGNED_IN, say_this: `For this, people usually see: ${type.name}. To see hospitals near you, please press "Sign in" at the top right of the page. One press opens a demo patient.` };
  const from = pin || visit.place?.pin || visit.patient.pin;
  const answer = await visit.lookAround(from, department);
  if (!answer.ok) return answer;
  const { place, found: { hospitals, radius } } = answer;
  visit.offeredFor = asked;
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
      ? `For this, people usually see: ${type.name}. The closest that may fit ${hospitals.length > 1 ? "are" : "is"} ${new Intl.ListFormat("en").format(hospitals.slice(0, 3).map((item) => `${item.name} (${item.km.toFixed(1)} km${item.phone ? `, ${item.phone}` : ""})`))}. Please call before you go. If you want a visit there, tell me which hospital, which day and what time of day.`
      : `We know no hospital for this within ${radius} km of ${place.pin}.`,
    hospitals: hospitals.slice(0, 5).map((hospital) => ({
      name: hospital.name, about_km_straight: Number(hospital.km.toFixed(1)),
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

/**
 * Which hospital, day and part of the day a visit request means, before the visitor is asked. Only a
 * hospital from the last list counts, so a made-up one never gets that far. The visitor's own words
 * count more than what a model says about them.
 */
export function checkRequest(page, { hospital: name = "", department, day = "", part = "", note = "" }) {
  const visit = page.hospitals;
  const no = (words) => ({ ok: false, reason: words, say_this: words });
  if (!visit.patient) return { ok: false, reason: NOT_SIGNED_IN, say_this: "Nothing was sent, because nobody is signed in. Please press \"Sign in\" at the top right of the page. One press opens a demo patient." };
  const list = [...(visit.offered?.values() ?? [])];
  if (!list.length) return no("Nothing was sent. I know no hospital for this near you.");
  const said = (page.lastMessage ?? "").toLowerCase();
  const wanted = name.trim().toLowerCase();
  const isNearest = (words) => /\b(?:nearest|closest|first)\b/.test(words);
  const hospital = list.find((item) => said.includes(item.name.toLowerCase()))
    ?? (wanted.length > 3 && !isNearest(wanted) ? list.find((item) => item.name.toLowerCase().includes(wanted) || wanted.includes(item.name.toLowerCase()))
      : isNearest(wanted) || isNearest(said) ? list[0] : null); // The list starts with the closest one that may have this type of doctor.
  const names = new Intl.ListFormat("en", { type: "disjunction" }).format(list.slice(0, 3).map((item) => item.name));
  if (!hospital) return no(wanted ? `Nothing was sent. "${name.trim()}" is not in the list of hospitals near you. Do you want ${names}?` : `Which hospital shall I ask: ${names}?`);
  const today = Date.parse(visit.today) / 86_400_000;
  const number = dayMeant(day, today);
  if (number === null || !part) return no(`Which day${part ? "" : " and what time of day"} do you want at ${hospital.name}?`);
  if (!(number >= today && number <= today + 14)) return no("Nothing was sent. The day must be in the next two weeks. Which day do you want?");
  return { ok: true, hospital, department, day: new Date(number * 86_400_000).toISOString().slice(0, 10), part, note };
}

/** Sends the request after the visitor's yes. It is never a booking. */
export async function requestVisit(page, args) {
  const check = checkRequest(page, args);
  if (!check.ok) return check;
  const { hospital, ok: _, ...wanted } = check;
  const sent = await page.hospitals.sendRequest(wanted, hospital);
  if (!sent.ok) return { ok: false, reason: sent.reason, say_this: sent.reason };
  page.step = "hospitals";
  page.hospitals.changed(true);
  await show(page, (hand) => hand.point("#view .rows li, #view .card", "Your request"));
  return {
    ok: true,
    say_this: `Your request is waiting for ${check.hospital.name}. It is not booked until the hospital accepts. This is a demo, so please call the hospital to see a doctor.`,
    status: "waiting for the hospital", hospital: check.hospital.name, type_of_doctor: departmentName(check.department), day: check.day, part: check.part,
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
      description: "Who can see the visitor soonest or nearest, for a problem or a type of doctor. Ranks the providers on the Book tab from the visitor's place, and shows the answer on the page. Books nothing.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["department", "only_this"],
        properties: {
          department: DEPARTMENT,
          by: { type: "string", enum: ["soonest", "nearest"], description: "nearest only if they ask for the nearest place." },
          only_this: ONLY_THIS,
        },
      },
      execute: (args) => findCare(page, args),
    },
    {
      name: "book_care",
      effect: "irreversible",
      description: "Book a visit, as soon as the visitor asks for it. It finds the provider and the free time by itself, so call nothing before it. The page shows the visitor the visit and asks them to confirm.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          provider: { type: "string", maxLength: 60, description: "The provider's name, soonest or nearest. Leave it out for the one that you just suggested." },
          department: { ...DEPARTMENT, description: "As for website_find_care. Needed when nothing was suggested before." },
          ...WHEN,
        },
      },
      execute: (args) => bookCare(page, args),
    },
    {
      name: "find_times",
      effect: "read",
      description: "Free times of one provider for a new visit, or for changing a visit that the visitor has. Only for a question about times. Books nothing.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["only_this"],
        properties: {
          provider: { type: "string", maxLength: 60, description: "For a new visit: as for website_book_care." },
          department: { ...DEPARTMENT, description: "For a new visit: as for website_book_care." },
          move_visit: { type: "string", maxLength: 60, description: "To change a visit: its provider and time now, as Blue Kite Clinic 14:30, or next." },
          day: WHEN.day,
          part: WHEN.part,
          only_this: ONLY_THIS,
        },
      },
      execute: (args) => findTimes(page, args),
    },
    {
      name: "move_care",
      effect: "irreversible",
      description: "Move a visit that the visitor has to another time, as soon as they ask for it. It finds the free time by itself. The page asks them to confirm.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          visit: { type: "string", maxLength: 60, description: "Its provider and time now, as Blue Kite Clinic 14:30. Leave it out when they have one visit." },
          ...WHEN,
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
        required: ["service_code", "only_this"],
        properties: {
          service_code: { type: "string", enum: ["urgent_exam"], description: "The service in the doctor's instruction." },
          only_this: ONLY_THIS,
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
        required: ["only_this"],
        properties: { place: { type: "string", maxLength: 60, description: "The town or village that the visitor named. Leave it out for hospitals near the patient." }, only_this: ONLY_THIS },
      },
      execute: (args) => findHospitals(page, args),
    },
    {
      name: "find_doctor",
      effect: "read",
      description: "Only for a visitor who asks about hospitals: lists hospitals near the signed-in patient, from the map, that may have a type of doctor. You choose the department from the visitor's words. Uses the patient's PIN code by itself. Changes nothing.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["department", "only_this"],
        properties: {
          department: DEPARTMENT,
          only_this: ONLY_THIS,
          pin_code: { type: "string", maxLength: 16, description: "Only when the visitor names another PIN code. Leave it out otherwise." },
        },
      },
      execute: (args) => findDoctor(page, args),
    },
    {
      name: "request_visit",
      effect: "irreversible",
      description: "Ask one hospital for a visit, as soon as the visitor asks for it. It looks the hospital up by itself, so call nothing before it. The browser asks the visitor first. The result is a request that waits for the hospital, never a booking.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["department"],
        properties: {
          hospital: { type: "string", maxLength: 80, description: "Its name, or nearest. For \"the first one\": nearest." },
          department: { ...DEPARTMENT, description: "As for website_find_doctor." },
          day: WHEN.day,
          part: WHEN.part,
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
        return asked.ok ? { ok: true, say_this: "Headquarters has your request for a call back. This is a demo, so nobody will call.", requested_at: clockText(page.clock.now()), note: "Headquarters has the request. This is a demo, so nobody will call. Tell the visitor." } : { ok: false, reason: asked.reason };
      },
    },
  ].map((action) => withResult({ ...action, outputSchema: RESULTS[action.name] }));
}

export async function registerActions(actions) {
  for (const action of careActions(await session())) actions.register(action);
}
