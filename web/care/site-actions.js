// The care site's functions that agents can call. The runtime loads this file through
// "actions.module" in agent-manifest.json and offers each one as website_<name>.
//
// Every rule lives in js/page.js and js/reachability.js. This file only turns their
// answers into plain facts. It leaves out the patient's name and area, the doctor's name
// and the demo code, so none of them reaches the AI provider.
import { MINUTE, clockText } from "../shared/time.js";
import { session } from "./js/current.js";
import { explain, nearestNote, rankOffers } from "./js/reachability.js";
import { directoryRows } from "./js/views.js";

const NOTHING = { type: "object", properties: {}, additionalProperties: false };
const EMERGENCY = "Call 112 now. Do not wait for this service.";

const bookingFacts = (page) => {
  if (!page.booking) return null;
  const { clinicId, slotStart, status, reference } = page.booking;
  const clinic = page.clinicFrom(clinicId);
  const meaning = {
    reported: "The clinic's window reported this booking.",
    verified: "The clinic's own records confirm this booking.",
    unknown: "The clinic's window closed before it answered. It may or may not be booked. Do not book again. The visitor should press \"Check with the clinic\" on the page.",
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
    demo_time: clockText(page.clock.now()),
    doctor_deadline: clockText(page.deadline),
    deadline_note: "The doctor set this deadline. Nobody on this site can change it.",
    service_code: page.data.instruction.service_code,
    clinics_site_contact: page.clinicAccess,
    booking: bookingFacts(page),
    callback_requested: Boolean(page.callback),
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
  if (service !== page.data.instruction.service_code) return { ok: false, reason: "The doctor's instruction is for urgent_exam only." };
  if (page.clinicAccess === "unasked") {
    // Said as a step to take, because small models pass a plain reason on and stop.
    return {
      ok: false,
      reason: "Not finished: the visitor has not been asked yet whether this page may contact the clinics' site.",
      next_step: "Call the tool clinic_slots now: the browser then asks the visitor. After it answers, call website_find_slots again.",
    };
  }
  if (page.clinicAccess === "declined") {
    return {
      ok: false,
      reason: "The visitor said no to contacting the clinics' site, so there are no live slots. Do not ask again unless they bring it up. The list below has drive times only, so it cannot say who can see the visitor in time.",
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
    say_this: best ? `${says(page, best)} ${nearestNote(results)}` : `No clinic can see you before ${clockText(page.deadline)}. The care coordinator can help you with another way.`,
    ...(results[1]?.ok && { also_possible: says(page, results[1]) }),
    best_offer_id: best?.slotId ?? null,
    ...(!best && { no_clinic: "No clinic can see the visitor in time. Never suggest going past the deadline. Offer a callback from the care coordinator." }),
    offers: results.map((result) => ({
      offer_id: result.slotId,
      clinic: result.clinic.name,
      place: result.clinic.place,
      slot_time: clockText(result.slotStart),
      travel_minutes: result.clinic.travelMin,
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

/** Hospitals near a place in Satara district. Facts from the map only, never a slot. */
export async function findHospitals(page, { place }) {
  const read = await page.readHospitals();
  if (!read.ok) return read;
  const all = page.hospitalsNear(place);
  return {
    ok: true,
    from: page.realMap.places.find((item) => item.id === place).name,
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
export function checkProposal(page, { offer_id: slotId, version, visitor_asked_for: wanted }) {
  if (wanted !== "earliest") {
    const own = page.results().find((result) => result.clinic.name === wanted);
    if (!own?.ok) return { ok: false, reason: `Nothing was booked. ${wanted} cannot be booked. ${own ? explain(own) : "It has no open slot."} Tell the visitor this. Do not book another clinic unless they ask for it.` };
    if (own.slotId !== slotId) return { ok: false, reason: `Nothing was booked. The visitor asked for ${wanted}, and this offer is for another clinic.` };
  }
  return page.checkOffer(slotId, version);
}

/** Opens the clinic's booking window and waits for what the clinic says. */
export async function bookSlot(page, args) {
  const { offer_id: slotId, version } = args;
  const check = checkProposal(page, args);
  if (!check.ok) return check;
  const opened = page.book(slotId, version);
  if (!opened.ok) return opened;
  const outcome = await opened.done;
  if (outcome === "confirmed") return { ok: true, booking: bookingFacts(page) };
  // A thrown error reaches the agent as "unknown": it may have happened, do not repeat it.
  if (outcome === "unknown") throw new Error(bookingFacts(page).meaning);
  return {
    ok: false,
    reason: {
      taken: "The clinic says that slot is taken. Nothing was booked. Find the slots again.",
      expired: "The clinic's 90-second hold ended. Nothing was booked.",
      cancelled: "The visitor closed the clinic's window or pressed Cancel. Nothing was booked.",
    }[outcome] ?? "Nothing was booked.",
  };
}

/** The five actions, for one page object. Tests pass their own. */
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
      name: "find_slots",
      effect: "read",
      description: "Find which clinic slots the visitor can reach before the doctor's deadline. This site works it out from its own travel times and the clinics' published slots, so never work it out yourself. Returns each offer with reachable true or false and why, and the version that website_book_slot needs. Call it again in each turn that needs slots. Changes nothing.",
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
      description: "List hospitals within 20 km of a place in Satara district, from OpenStreetMap. Use it only when the visitor asks about hospitals and names one of these places. They have no slots here, and they never answer which clinic the visitor can reach. Always pass on not_known, advice and source.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["place"],
        properties: { place: { type: "string", enum: ["satara", "koregaon", "medha"], description: "The place that the visitor named." } },
      },
      execute: (args) => findHospitals(page, args),
    },
    {
      name: "book_slot",
      effect: "irreversible",
      description: "Book one reachable offer, only when the visitor asks. First call website_find_slots in this turn and wait for its result. Use an offer_id with reachable true and the version from that result. The browser asks the visitor, then the clinic's own window opens, holds the slot for 90 seconds and asks for a name there, so never ask for one yourself. Returns the clinic's reference only when the clinic has confirmed.",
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
      description: "Ask the care coordinator for a callback, only when the visitor asks. Use it when no clinic can be reached, the clinics do not answer, or the visitor wants a person. This is a demo, so nobody will call: say so. Never ask for a phone number.",
      inputSchema: NOTHING,
      execute: () => {
        const asked = page.requestCallback();
        return asked.ok ? { ok: true, requested_at: clockText(page.callback.at), note: "This is a demo, so nobody will call. Tell the visitor." } : asked;
      },
    },
  ];
}

export async function registerActions(actions) {
  for (const action of careActions(await session())) actions.register(action);
}
