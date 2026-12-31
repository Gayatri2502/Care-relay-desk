/**
 * Something broke at a hospital: a machine, a room, or a doctor is away. These are the steps, and
 * each one is a decision of a person:
 *
 *   report    the hospital says what broke. New visits stop, and a plan is made. No visit changes
 *   compare   the same plan with the centres' group offers counted in. Nothing changes
 *   improve   the manager takes that plan, or goes back to the one without offers
 *   approve   the manager's yes. The new times are kept, and each patient is asked
 *   reply     the patient's own yes or no. Only a yes moves a visit
 *   again     a centre that took patients breaks down too. They get a new plan, and the centre's own
 *             help for others (the ledger) opens extra times for them. Then the same steps follow
 *   settle    somebody of the team called a patient who has no new place
 *   finish    it works again. Whoever did not answer keeps the old time
 *
 * Scans go to other organisations' scan centres (centres.js). Visits to a doctor go to a free
 * doctor of the same hospital or of another provider in the network that confirms at once.
 *
 * Each patient who says yes to another organisation is one line in the help ledger: see
 * web/care/js/network/help.js for the rules.
 *
 * Every step first asks the centres and then changes the records in one go. The centres' records
 * are part of the demo's own, so a change that fails leaves nothing behind on either side.
 */
import { MINUTE } from "../../web/shared/time.js";
import { ACTIVE, DAY, openTimes } from "../../web/care/js/network/matching.js";
import { CHECK_IN_MIN } from "../../web/care/js/reachability.js";
import { balance, standings } from "../../web/care/js/network/help.js";
import { place as placed } from "../../web/care/js/network/records.js";
import { HOURS, LOOK, needsCall, plan, standing, totals } from "../../web/care/js/network/rescue.js";

const HOUR = 60 * MINUTE;
const MOST_HELPS = 400; // Lines in the ledger. Old ones count for nothing anyway.
const KEEP_MIN = 60; // How long a patient has to answer when the new place is a doctor of the network.
const refuse = (reason, field = "") => ({ ok: false, reason, field });
const GONE = "This record has changed. Please look at it again.";

/** The last moment to leave home for the new time. */
const leave = (item) => item.slotStart - (item.travelMin + CHECK_IN_MIN) * MINUTE;

/** What can break at this provider: its machines, its rooms and its doctors. */
export function breakable(provider) {
  return [
    ...(provider.things ?? []).map(({ id, kind, name, doctors, down }) => ({ id, kind, name, uses: kind === "machine" ? [id] : doctors, down: Boolean(down) })),
    ...(provider.doctors ?? []).map(({ id, name, active }) => ({ id, kind: "doctor", name, uses: [id], down: !active })),
  ];
}

const openRescue = (state, providerId, id) => state.rescues.find((item) => item.id === id && item.providerId === providerId && item.status !== "closed");

/** Every free time of a doctor who could take one of these visits. */
function doctorTimes(state, providers, me, visits, now) {
  const services = [...new Set(visits.map((item) => item.service))];
  return providers
    .filter((item) => item.id === me || (item.stage === "live" && item.available && item.instant))
    .filter((item) => item.services.some((id) => services.includes(id)))
    .flatMap((provider) => {
      const place = { kind: "provider", id: provider.id, name: provider.name, area: provider.area, lat: provider.lat, lon: provider.lon, fee: provider.fee, stepFree: provider.stepFree, contrast: false, own: provider.id === me };
      return openTimes(provider, { now, zone: state.centre.zone, bookings: state.bookings, limit: 60, ahead: LOOK })
        .flatMap(({ at, doctors }) => doctors.map((doctor) => ({ place, at, services: doctor.services, doctorId: doctor.id, doctorName: doctor.name })));
    });
}

/** These bookings as the plan reads them. */
export function visitsOf(state, bookings) {
  const patients = new Map(state.patients.map((item) => [item.id, item]));
  return bookings.map((item) => ({
    id: item.id, service: item.service, slotStart: item.slotStart, contrast: Boolean(item.contrast), stepFree: Boolean(item.stepFree), before: item.before ?? 0, urgent: Boolean(item.urgent),
    from: patients.get(item.patientId)?.at && !state.centre.moved ? patients.get(item.patientId).at : state.centre,
    busy: state.bookings.filter((one) => one.patientId === item.patientId && one.id !== item.id && ACTIVE.includes(one.status)).map((one) => one.slotStart),
  }));
}
const centreTimes = (open) => open.flatMap(({ free, deal: _, extra: __, ...centre }) => free.map((at) => ({ place: { kind: "centre", ...centre }, at, services: ["scan"], doctorId: "", doctorName: "" })));
/** One line of the plan. */
function lineOf(item, { time, travelMin = 0, why = "" }) {
  const { lat: _, lon: __, left: ___, down: ____, ...place } = time?.place ?? {};
  return {
    bookingId: item.id, patientId: item.patientId, service: item.service, from: item.slotStart, status: time ? "proposed" : "person", why,
    place: time ? place : null, slotStart: time?.at ?? 0, doctorId: time?.doctorId ?? "", doctorName: time?.doctorName ?? "", travelMin, keptUntil: 0, keptId: "",
    contrast: Boolean(item.contrast), stepFree: Boolean(item.stepFree),
  };
}

/** What the screens need about the centres that were asked. One whose own scanner is broken cannot help. */
const askedOf = (open) => ({
  asked: open.filter((item) => !item.down).map(({ id: origin, host, name, free }) => ({ id: origin, host, name, free: free.length })),
  down: open.filter((item) => item.down).map(({ id: origin, name }) => ({ id: origin, name })),
});

/** The hospital says what broke. "until" is how long it will probably take. */
export async function report(network, me, { id, until }, centres) {
  const now = network.clock();
  const provider = network.provider(me);
  const broken = provider && breakable(provider).find((item) => item.id === id);
  if (!broken) return refuse("Please choose what broke.", "id");
  if (!Object.hasOwn(HOURS, until)) return refuse("Please choose how long it will take.", "until");
  if (provider.stage !== "live") return refuse("Headquarters has not opened your profile, so you have no visits to move.");
  if (network.state.rescues.some((item) => item.providerId === me && item.thingId === id && item.status !== "closed")) return refuse("You reported this already. The plan is on this page.", "id");
  const isScan = broken.kind === "machine";
  const records = { ...network.state.scanRecords };
  const { centres: open, silent } = isScan ? await centres.look(records) : { centres: [], silent: [] };

  return network.apply((draft, { log, id: newId }) => {
    const mine = draft.providers.find((item) => item.id === me);
    const planned = new Set(draft.rescues.filter((item) => item.status !== "closed").flatMap((item) => item.items.map((one) => one.bookingId)));
    const hit = draft.bookings
      .filter((item) => item.providerId === me && broken.uses.includes(item.doctorId) && ["requested", "accepted"].includes(item.status) && item.slotStart > now && item.slotStart < now + HOURS[until] * HOUR && !planned.has(item.id))
      .sort((a, b) => a.slotStart - b.slotStart);

    // No new visits here from now on. What this step switched off, "finish" switches on again.
    const thing = mine.things.find((item) => item.id === id);
    if (thing) thing.down = true;
    const paused = mine.doctors.filter((item) => item.active && !isScan && broken.uses.includes(item.id));
    for (const doctor of paused) doctor.active = false;

    const visits = visitsOf(draft, hit);
    const times = isScan
      ? centreTimes(open)
      : doctorTimes(draft, draft.providers.map((item) => placed(item, draft.centre)), me, visits, now);
    const answers = plan({ visits, times, now });
    const rescue = {
      id: newId("r"), providerId: me, thingId: id, kind: broken.kind, name: broken.name, paused: paused.map((item) => item.id), status: "planned", reportedAt: now, backAt: now + HOURS[until] * HOUR, until,
      ...askedOf(open), silent,
      items: hit.map((item, i) => lineOf(item, answers[i])), offers: {}, deals: [],
    };
    draft.scanRecords = records;
    draft.rescues = [...draft.rescues.filter((item) => item.status !== "closed"), ...draft.rescues.filter((item) => item.status === "closed").slice(-10), rescue];
    log(provider.name, `Reported that ${broken.kind === "doctor" ? `${broken.name} is away` : `${broken.name} is out of use`}. ${hit.length === 1 ? "1 visit is" : `${hit.length} visits are`} affected`, "provider");
    return { ok: true, id: rescue.id };
  });
}

/**
 * The same plan with the centres' group offers counted in. An offer comes from a centre's agent,
 * through the hospital's browser, so its words count for nothing here: the centre itself is asked
 * what its sealed offer says. { rescue, lines, open, deals }, or a refusal.
 */
async function withOffers(network, me, id, offers, centres) {
  const now = network.clock();
  const rescue = openRescue(network.state, me, id);
  if (rescue?.status !== "planned" || rescue.kind !== "machine") return refuse(GONE);
  const records = { ...network.state.scanRecords };
  const { centres: open, silent } = await centres.look(records, offers, passFor(network.state, rescue, centres, now));
  if (!open.length) return refuse("The scan centres did not answer. The plan stays as it is. Please try again.");
  const booked = new Map(network.state.bookings.map((item) => [item.id, item]));
  const bookings = rescue.items.map((item) => booked.get(item.bookingId)).filter((item) => ["requested", "accepted"].includes(item?.status) && item.slotStart > now);
  const answers = plan({ visits: visitsOf(network.state, bookings), times: centreTimes(open), now });
  const lines = bookings.map((item, i) => lineOf(item, answers[i]));
  const deals = open.filter((item) => item.deal).map(({ id: origin, name, fee, deal }) => ({ id: origin, name, fee, ...deal, used: lines.filter((item) => item.place?.id === origin).length }));
  return { ok: true, rescue, lines, open, silent, records, deals };
}

export async function compare(network, me, { id, offers }, centres) {
  const { ok, reason, rescue, lines, deals, silent } = await withOffers(network, me, id, offers, centres);
  if (!ok) return refuse(reason);
  return { ok: true, before: totals(rescue.items), after: totals(lines), deals, silent };
}

export async function improve(network, me, { id, offers }, centres) {
  const { ok, reason, lines, open, silent, deals } = await withOffers(network, me, id, offers, centres);
  if (!ok) return refuse(reason);
  if (Object.keys(offers).length && !deals.length) return refuse("These offers are over. The plan stays as it is. Please ask the centres again.");
  return network.apply((draft, { log }) => {
    const rescue = openRescue(draft, me, id);
    Object.assign(rescue, { items: lines, deals, offers: Object.fromEntries(deals.map((item) => [item.id, offers[item.id]])), silent, ...askedOf(open) });
    log(draft.providers.find((item) => item.id === me).name, deals.length ? `Took the group offers of ${deals.map((item) => item.name).join(", ")} into the plan` : "Went back to the plan without group offers", "provider");
    return { ok: true, deals: deals.length };
  });
}

/** The manager's yes. "call" are the visits that somebody of the team wants to handle by phone. */
export async function approve(network, me, { id, call = [] }, centres) {
  const now = network.clock();
  const found = openRescue(network.state, me, id);
  if (found?.status !== "planned") return refuse(GONE);
  if ((found.deals ?? []).some((item) => item.until <= now)) return refuse("A group offer in this plan is over. Please ask the centres again, or go back to the plan without offers. Nobody was asked.");
  const records = { ...network.state.scanRecords };
  const sent = found.items.filter((item) => item.status === "proposed" && !call.includes(item.bookingId));
  const booking = new Map(network.state.bookings.map((item) => [item.id, item]));
  const pass = passFor(network.state, found, centres, now);
  const kept = new Map(); // Each centre's answer, or null when it did not answer.
  await Promise.all([...new Set(sent.filter((item) => item.place.kind === "centre").map((item) => item.place.id))].map(async (origin) => {
    kept.set(origin, await centres.keep(records, origin, sent.filter((item) => item.place.id === origin).map((item) => ({ at: item.slotStart, contrast: Boolean(booking.get(item.bookingId)?.contrast), stepFree: Boolean(booking.get(item.bookingId)?.stepFree) })), found.offers?.[origin], pass));
  }));
  if (sent.length && kept.size && [...kept.values()].every((item) => !item) && sent.every((item) => item.place.kind === "centre")) return refuse("The scan centres did not answer. Nobody was asked, and nothing has changed. Please try again.");

  return network.apply((draft, { log }) => {
    const rescue = openRescue(draft, me, id);
    for (const item of rescue.items) {
      if (item.status !== "proposed") continue;
      const visit = draft.bookings.find((one) => one.id === item.bookingId);
      const toPerson = (why) => Object.assign(item, { status: "person", why });
      if (!["requested", "accepted"].includes(visit?.status)) { Object.assign(item, { status: "over", why: "" }); continue; } // The patient cancelled in the meantime.
      if (call.includes(item.bookingId)) { toPerson("chosen"); continue; }
      if (item.place.kind === "centre") {
        const place = kept.get(item.place.id)?.get(item.slotStart);
        if (place) Object.assign(item, { status: "offered", keptId: place.id, keptUntil: Math.min(place.until, leave(item)) });
        else toPerson("taken");
      } else {
        const notice = draft.providers.find((one) => one.id === item.place.id)?.noticeMin ?? 0;
        Object.assign(item, { status: "offered", keptUntil: Math.min(now + KEEP_MIN * MINUTE, leave(item), item.slotStart - notice * MINUTE) });
      }
      if (standing(item, now) === "late") toPerson("taken"); // The manager's yes came too late for this time.
    }
    Object.assign(rescue, { status: "offered", approvedAt: now });
    draft.scanRecords = records;
    const asked = rescue.items.filter((item) => item.status === "offered").length;
    log(draft.providers.find((item) => item.id === me).name, `Approved the new plan for ${rescue.name}. ${asked === 1 ? "1 patient was" : `${asked} patients were`} asked`, "provider");
    return { ok: true, asked, call: rescue.items.filter((item) => needsCall(item, now)).length };
  });
}

/* ---- The help ledger, and a second breakdown ---- */
/** The organisation that could not see these patients: the hospital, or a centre that broke down later. */
const whoAsks = (state, rescue) => rescue.centre ? { id: rescue.centre.member, name: rescue.centre.name } : { id: rescue.providerId, name: state.providers.find((item) => item.id === rescue.providerId).name };
/** The signed word of the ledger for whoever needs help now. Empty when it has no extra places. */
function passFor(state, rescue, centres, now) {
  const who = whoAsks(state, rescue);
  return centres.pass({ ...who, places: balance(state.helps, who.id, now).places });
}

/**
 * A centre that took patients breaks down too. In the demo a visitor starts this, and the centre
 * itself then says which of our times it lost. Those patients get a new plan, from the other centres.
 * "origin" is the centre, or nothing for the one that has most of the patients.
 */
export async function again(network, me, { id, origin = "" }, centres) {
  const now = network.clock();
  const first = openRescue(network.state, me, id);
  const has = (item) => item.place?.kind === "centre" && item.keptId && ["offered", "accepted"].includes(standing(item, now)) && item.slotStart > now;
  const held = first?.status === "offered" && !first.centre ? first.items.filter(has) : [];
  if (network.state.rescues.some((item) => item.centre && item.providerId === me && item.status !== "closed")) return refuse("One centre is out of use already. Please finish that plan first.");
  const count = (centre) => held.filter((item) => item.place.id === centre).length;
  const broken = count(origin) ? origin : held.map((item) => item.place.id).sort((a, b) => count(b) - count(a))[0];
  if (!broken) return refuse("No scan centre has one of your patients right now.");

  const { name, member } = held.find((item) => item.place.id === broken).place;
  const records = { ...network.state.scanRecords };
  const lost = await centres.fail(records, broken);
  if (!lost) return refuse(`${name} did not answer. Nothing has changed. Please try again.`);
  const kept = await network.apply((draft) => { draft.scanRecords = records; return { ok: true }; }); // The centre lost these times, whatever comes next.
  if (!kept.ok) return kept;

  const mine = held.filter((item) => item.place.id === broken && lost.includes(item.keptId));
  // After a yes, the visit at the centre is the one to move. Before it, still the old one.
  const visit = (state, item) => state.bookings.find((one) => (item.status === "accepted" ? one.keptId === item.keptId : one.id === item.bookingId));
  const hit = mine.map((item) => visit(network.state, item)).filter((item) => ["requested", "accepted"].includes(item?.status)).sort((a, b) => a.slotStart - b.slotStart);
  const { places, points } = balance(network.state.helps, member, now);
  const { centres: open, silent } = await centres.look(records, {}, centres.pass({ id: member, name, places }));
  const visits = visitsOf(network.state, hit);
  const answers = plan({ visits, times: centreTimes(open), now });
  // The same plan for a centre that never helped anybody, to show what the help was worth.
  const plain = open.map((item) => (item.extra ? { ...item, left: Math.max(0, item.left - item.extra.places), free: item.free.filter((at) => !item.extra.times.includes(at)) } : item));
  const without = plan({ visits, times: centreTimes(plain), now });

  return network.apply((draft, { log, id: newId }) => {
    const rescue = {
      id: newId("r"), providerId: me, thingId: `${member} scanner`, kind: "machine", name: `The scanner of ${name}`, centre: { id: broken, name, member }, paused: [], status: "planned", reportedAt: now, backAt: now + HOURS.tomorrow * HOUR, until: "tomorrow",
      ...askedOf(open), silent, items: hit.map((item, i) => lineOf(item, answers[i])), offers: {}, deals: [],
      priority: { places, points, now: totals(hit.map((item, i) => lineOf(item, answers[i]))), times: open.reduce((sum, item) => sum + (item.extra?.times.length ?? 0), 0), without: totals(hit.map((item, i) => lineOf(item, without[i]))) },
    };
    for (const item of openRescue(draft, me, id).items) if (mine.some((one) => one.bookingId === item.bookingId)) item.status = "again";
    draft.scanRecords = records;
    draft.rescues.push(rescue);
    log(name, `Its scanner broke down too. ${hit.length === 1 ? "1 patient needs" : `${hit.length} patients need`} another place`, "provider");
    return { ok: true, id: rescue.id };
  });
}

/** The ledger as every member sees it: organisations and days, never a patient or a visit. */
export const helpOf = (state, now) => ({
  standings: standings(state.helps, now),
  lines: state.helps.filter((item) => !item.over).slice(-60).map(({ id, at, by, of }) => ({ id, day: at - (at % DAY), by: by.name, of: of.name })),
});

/** The patient's own yes or no. */
export async function reply(network, patientId, { id, yes }, centres) {
  const now = network.clock();
  const find = (state) => state.rescues.filter((item) => item.status === "offered").flatMap((item) => item.items.map((one) => ({ rescue: item, item: one }))).find(({ item }) => item.bookingId === id && item.patientId === patientId && item.status !== "again");
  const { item: offer } = find(network.state) ?? {};
  if (offer?.status !== "offered") return refuse("This question was answered already. Please look at your visits.");
  if (standing(offer, now) === "late") return refuse("The time to answer is over, so nothing was moved. The hospital will call you.");
  const old = network.booking(id);
  if (!["requested", "accepted"].includes(old?.status)) return refuse("This visit has changed. Please look at your visits.");
  const records = { ...network.state.scanRecords };
  const isCentre = offer.place.kind === "centre";

  if (!yes) {
    if (isCentre) await centres.release(records, offer.place.id, [offer.keptId]); // Without an answer, the centre frees it by itself.
    return network.apply((draft, { log }) => {
      const { item, rescue } = find(draft);
      Object.assign(item, { status: "refused", why: "refused" });
      draft.scanRecords = records;
      log(network.patient(patientId).name, `Said no to a new time after ${rescue.name} broke down. A call is needed`);
      return { ok: true, moved: false };
    });
  }

  let reference = "";
  if (isCentre) {
    const answer = await centres.confirm(records, offer.place.id, offer.keptId);
    if (answer.unclear) return refuse(`${offer.place.name} did not answer, so nothing was moved. Please try again in a moment.`);
    if (!answer.ok) return refuse(`${offer.place.name} could not keep this time. Nothing was moved. Please say no, and the hospital will call you.`);
    ({ reference } = answer);
  }
  return network.apply((draft, { log, mark, id: newId }) => {
    const { item, rescue } = find(draft);
    const provider = isCentre ? null : draft.providers.find((one) => one.id === item.place.id);
    if (!isCentre) {
      const free = provider && openTimes(provider, { now, zone: draft.centre.zone, bookings: draft.bookings, from: item.slotStart, service: item.service, doctorId: item.doctorId, ahead: LOOK })[0];
      if (free?.at !== item.slotStart) return refuse("That time has just been taken. Nothing was moved. Please say no, and the hospital will call you.");
      provider.accepted += 1;
    }
    const visit = draft.bookings.find((one) => one.id === id);
    mark(visit, "moved", "patient");
    const moved = {
      id: newId("b"), patientId, providerId: item.place.id, providerName: item.place.name, doctorId: item.doctorId, doctorName: item.doctorName, service: item.service, slotStart: item.slotStart, askedAt: now, answerBy: now,
      travelMin: item.travelMin, delayMin: 0, tried: [], reason: "", changes: [], contrast: visit.contrast, stepFree: visit.stepFree, before: visit.before, ...(isCentre && { reference, keptId: item.keptId, area: item.place.area, fee: item.place.fee }),
    };
    mark(moved, "accepted", "patient");
    draft.bookings.push(moved);
    Object.assign(item, { status: "accepted", reference });
    draft.scanRecords = records;
    const of = whoAsks(draft, rescue);
    const by = { id: isCentre ? item.place.member : item.place.id, name: item.place.name };
    if (by.id !== of.id) draft.helps = [...draft.helps, { id: newId("h"), at: now, by, of, bookingId: moved.id }].slice(-MOST_HELPS);
    log(network.patient(patientId).name, `Said yes. The visit moved from ${of.name} to ${item.place.name}`);
    return { ok: true, moved: true, id: moved.id };
  });
}

/** Somebody called this patient. */
export function settle(network, me, { id, bookingId }) {
  const now = network.clock();
  return network.apply((draft) => {
    const item = openRescue(draft, me, id)?.items.find((one) => one.bookingId === bookingId);
    if (!item || !needsCall(item, now)) return refuse(GONE);
    item.status = "called";
    return { ok: true };
  });
}

/** It works again. Visits that nobody moved stay where they are. */
export async function finish(network, me, { id }, centres) {
  const now = network.clock();
  const found = openRescue(network.state, me, id);
  if (!found) return refuse(GONE);
  if (found.centre && found.items.some((item) => ["proposed", "offered"].includes(standing(item, now)) || needsCall(item, now))) return refuse("Some of these patients have no new place yet. Please wait for their answers, or call them first.");
  const records = { ...network.state.scanRecords };
  const waiting = found.items.filter((item) => item.status === "offered" && item.keptId);
  await Promise.all([...new Set(waiting.map((item) => item.place.id))].map((origin) => centres.release(records, origin, waiting.filter((item) => item.place.id === origin).map((item) => item.keptId))));
  return network.apply((draft, { log }) => {
    const rescue = openRescue(draft, me, id);
    const mine = draft.providers.find((item) => item.id === me);
    const others = draft.rescues.filter((item) => item !== rescue && item.providerId === me && item.status !== "closed");
    for (const thing of mine.things) if (thing.id === rescue.thingId) thing.down = false;
    // A doctor whose room is closed too, or who is away, stays away.
    for (const doctor of mine.doctors) {
      const other = others.find((item) => breakable(mine).find((one) => one.id === item.thingId)?.uses.includes(doctor.id));
      if (!rescue.paused.includes(doctor.id)) continue;
      if (other) other.paused.push(doctor.id);
      else doctor.active = true;
    }
    for (const item of rescue.items) if (["proposed", "offered"].includes(item.status)) item.status = "kept";
    Object.assign(rescue, { status: "closed", closedAt: now });
    draft.scanRecords = records;
    log(mine.name, `${rescue.name} ${rescue.kind === "doctor" ? "is back" : rescue.centre ? "is out of use. Every patient there has an answer" : "works again"}`, "provider");
    return { ok: true };
  });
}

/** Cancels a visit. A scan centre also gets its time back. */
export async function cancel(network, id, who, options, centres) {
  const { keptId, providerId } = network.booking(id) ?? {};
  const answer = await network.cancel(id, who, options);
  if (!answer.ok) return answer;
  // Nobody was helped in the end, so this line of the ledger counts no more.
  if (network.state.helps.some((item) => item.bookingId === id)) await network.apply((draft) => { draft.helps.find((item) => item.bookingId === id).over = true; return { ok: true }; });
  if (!keptId) return answer;
  const records = { ...network.state.scanRecords };
  if (await centres.release(records, providerId, [keptId])) await network.apply((draft) => { draft.scanRecords = records; return { ok: true }; });
  return answer;
}

/* ---- What each panel sees of it ---- */
const shared = ["bookingId", "service", "from", "status", "slotStart", "doctorName", "keptUntil"];
const pick = (item, names) => Object.fromEntries(names.map((name) => [name, item[name]]));
const placeOf = ({ place }) => place && pick(place, ["kind", "name", "area", "fee", "host", "own"]);
/** The hospital sees who goes where, but never how far a patient lives. */
export const rescuesOf = (state, me) => state.rescues.filter((item) => item.providerId === me).map((rescue) => ({
  ...pick(rescue, ["id", "thingId", "kind", "name", "status", "reportedAt", "approvedAt", "closedAt", "backAt", "until", "asked", "down", "silent", "deals", "centre", "priority"]),
  items: rescue.items.map((item) => ({ ...pick(item, [...shared, "patientId", "why", "reference", "contrast", "stepFree"]), place: item.place && { id: item.place.id, ...placeOf(item) } })),
}));
/** The patient sees only the question about the own visit. */
export const offersFor = (state, patientId) => state.rescues.filter((item) => item.status === "offered").flatMap((rescue) => rescue.items
  .filter((item) => item.patientId === patientId && ["offered", "person", "refused", "called"].includes(item.status))
  .map((item) => ({ ...pick(item, [...shared, "travelMin"]), place: placeOf(item), broke: { kind: rescue.kind, name: rescue.name, again: rescue.centre?.name ?? "" }, by: state.providers.find((one) => one.id === rescue.providerId)?.name ?? "" })));
