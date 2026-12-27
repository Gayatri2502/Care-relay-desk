// The care site's functions as the agents call them, with no model and no browser.
import assert from "node:assert/strict";
import test from "node:test";
import { json } from "./helpers.mjs";

globalThis.document = { baseURI: "http://127.0.0.1:4173/" };
const { Page } = await import("../web/care/js/page.js");
const { careActions } = await import("../web/care/site-actions.js");
const { privateDetail, soundsLikeEmergency } = await import("../web/care/js/safety.js");

const published = () => json("web/clinic/data/availability.json").flatMap((file) => file.slots.map((slot) => ({
  slotId: slot.slot_id, clinicId: file.clinic_id, slotStart: Date.parse(slot.start), generatedAt: Date.parse(file.generated_at),
})));

/** A page with a stand-in for the clinic's site. window.say() plays the clinic's window. */
function setUp({ openSlots = async () => published() } = {}) {
  const calls = { reads: 0, windows: [] };
  const link = {
    home: "http://localhost:4174/", host: "localhost:4174",
    openSlots: (service) => { calls.reads += 1; return openSlots(service); },
    open: (name, params, { onMessage, onClose }) => {
      const popup = { name, params, say: (type, extra = {}) => onMessage({ from: "clinic", type, slotId: params.slot, ...extra }), close: onClose };
      calls.windows.push(popup);
      return true;
    },
  };
  const page = new Page(json("web/care/data/clinics.json"), link, async () => json("web/care/data/satara.json"));
  const actions = Object.fromEntries(careActions(page).map((action) => [action.name, action]));
  const run = (name, args = {}) => actions[name].execute(args);
  return { page, calls, run, actions, find: (more = {}) => run("find_slots", { service_code: "urgent_exam", ...more }) };
}

async function allowed(options) {
  const all = setUp(options);
  all.page.allowClinics();
  await all.find();
  return all;
}

test("before the visitor agrees, no request reaches the clinic", async () => {
  const { page, calls, find } = setUp();
  const answer = await find();
  assert.equal(answer.ok, false);
  assert.match(answer.reason, /has not been asked yet/);
  assert.match(answer.next_step, /Call the tool clinic_slots now/, "a model must not stop here");
  assert.equal(answer.directory_without_slots, undefined);
  assert.equal(page.goTo("compare").ok, false);
  assert.equal((await page.loadSlots()).ok, false);
  assert.equal(calls.reads, 0);
});

test("after no, the page shows its own list and still contacts nobody", async () => {
  const { page, calls, find } = setUp();
  page.declineClinics();
  assert.match((await find()).reason, /said no/);
  assert.equal(page.step, "compare");
  assert.equal(calls.reads, 0);
});

test("after yes, the answer is Clinic B, with a reason for each other clinic", async () => {
  const { page, calls, find } = setUp();
  page.allowClinics();
  const answer = await find();
  assert.equal(answer.best_offer_id, "B-1035");
  assert.deepEqual(answer.offers.map((offer) => [offer.offer_id, offer.reachable]),
    [["B-1035", true], ["C-1050", true], ["A-1025", false], ["D-1040", false]]);
  assert.match(answer.offers[2].why, /10:31, 6 minutes after/);
  assert.equal(answer.say_this, "Clinic B can see you at 10:35. Leave home by 10:18. Clinic A is nearer, but you would not get there in time. You would be ready at 10:31, 6 minutes after the visit starts.");
  assert.equal(answer.also_possible, "Clinic C can see you at 10:50. Leave home by 10:27.");
  assert.deepEqual(answer.offers.map((offer) => offer.leave_home_by), ["10:18", "10:27", undefined, undefined]);
  assert.equal(calls.reads, 1, "the button and the agent share one read");
});

test("what if I leave later: the answer changes, the page does not", async () => {
  const { page, find } = await allowed();
  const later = await find({ leave_in_minutes: 10 });
  assert.equal(later.best_offer_id, "C-1050");
  assert.equal(later.version, undefined, "a what-if answer cannot be booked from");
  assert.equal(page.clock.now(), Date.parse("2027-01-05T10:10:00+05:30"));
  const never = await find({ leave_in_minutes: 20 });
  assert.equal(never.best_offer_id, null);
  assert.match(never.no_clinic, /Never suggest going past the deadline/);
});

test("facts for the model hold no name, area, doctor or demo code", async () => {
  const { page, find, run } = await allowed();
  const booking = run("book_slot", { visitor_asked_for: "earliest", offer_id: "B-1035", version: page.version });
  // A clinic's own address may name a town. Where the patient is must not appear.
  const facts = page.data.clinics.reduce((text, clinic) => text.replaceAll(clinic.place, ""), JSON.stringify([await find(), run("get_visit_state")]));
  for (const word of ["Asha", "Satara", "Koregaon", "Medha", "Kulkarni", "DEMO-0417", page.demoCode]) assert.ok(!facts.includes(word), word);
  void booking;
});

test("an invented slot, an unreachable slot and an old answer are refused, and no window opens", async () => {
  const { page, calls, run, find } = await allowed();
  const { version } = await find();
  assert.match((await run("book_slot", { visitor_asked_for: "earliest", offer_id: "B-0900", version })).reason, /does not exist/);
  assert.match((await run("book_slot", { visitor_asked_for: "earliest", offer_id: "A-1025", version })).reason, /cannot be booked/);
  page.moveClock(5);
  assert.match((await run("book_slot", { visitor_asked_for: "earliest", offer_id: "B-1035", version })).reason, /changed after that answer/);
  assert.equal(calls.windows.length, 0);
});

test("an agent cannot book another clinic than the one the visitor named", async () => {
  const { calls, run, find } = await allowed();
  const { version } = await find();
  const book = (visitor_asked_for, offer_id) => run("book_slot", { visitor_asked_for, offer_id, version });
  assert.match((await book("Clinic A", "B-1035")).reason, /Clinic A cannot be booked.*10:31/);
  assert.match((await book("Clinic C", "B-1035")).reason, /asked for Clinic C, and this offer is for another clinic/);
  assert.equal(calls.windows.length, 0);
});

test("the visitor's own words win over what an agent says about them", async () => {
  const { page, calls, run, find } = await allowed();
  const { version } = await find();
  const book = () => run("book_slot", { visitor_asked_for: "earliest", offer_id: "B-1035", version });
  page.lastMessage = "Book Clinic A at 10:25 for me.";
  assert.match((await book()).reason, /Clinic A cannot be booked/);
  page.lastMessage = "please book clinic c";
  assert.match((await book()).reason, /asked for Clinic C/);
  assert.equal(calls.windows.length, 0);
});

test("a booking counts only when the clinic says so", async () => {
  const { page, calls, run } = await allowed();
  const result = run("book_slot", { visitor_asked_for: "earliest", offer_id: "B-1035", version: page.version });
  assert.deepEqual(Object.keys(calls.windows[0].params).sort(), ["code", "now", "slot"]);
  calls.windows[0].say("sending");
  assert.equal(run("get_visit_state").booking, null);
  calls.windows[0].say("confirmed", { reference: "DEMO-B1035-K7P" });
  assert.deepEqual((await result).booking, {
    clinic: "Clinic B", place: "North of Satara", slot_time: "10:35", status: "reported",
    meaning: "The clinic's page reported this booking.", reference: "DEMO-B1035-K7P", leave_home_by: "10:18",
  });
  assert.match((await run("book_slot", { visitor_asked_for: "earliest", offer_id: "C-1050", version: page.version })).reason, /already a booking/);
});

test("a lost reply is unknown, has no reference and cannot be booked again", async () => {
  const { page, calls, run } = await allowed();
  const result = run("book_slot", { visitor_asked_for: "earliest", offer_id: "B-1035", version: page.version });
  calls.windows[0].say("sending");
  calls.windows[0].close();
  await assert.rejects(result, /may or may not be booked/);
  const { booking } = run("get_visit_state");
  assert.equal(booking.status, "unknown");
  assert.equal(booking.reference, undefined);
  assert.equal((await run("book_slot", { visitor_asked_for: "earliest", offer_id: "C-1050", version: page.version })).ok, false);
  page.checkBooking();
  calls.windows[1].say("found", { reference: "DEMO-B1035-K7P" });
  assert.equal(run("get_visit_state").booking.status, "verified");
});

test("a closed window, an ended hold and a taken slot book nothing", async () => {
  for (const [type, pattern] of [["cancelled", /closed/], ["expired", /90-second hold ended/], ["taken", /is taken/]]) {
    const { page, calls, run } = await allowed();
    const result = run("book_slot", { visitor_asked_for: "earliest", offer_id: "B-1035", version: page.version });
    calls.windows[0].say(type);
    assert.match((await result).reason, pattern);
    assert.equal(page.booking, null);
  }
});

test("an offline clinic gives no slots, and a retry works", async (t) => {
  t.mock.method(console, "error", () => {});
  let up = false;
  const { page, find } = setUp({ openSlots: async () => { if (!up) throw new Error("offline"); return published(); } });
  page.allowClinics();
  const answer = await find();
  assert.equal(answer.ok, false);
  assert.equal(answer.offers, undefined);
  assert.equal(page.slotsState, "offline");
  up = true;
  assert.equal((await find()).best_offer_id, "B-1035");
});

test("leaving later moves the time, and leaving now puts it back", async () => {
  const { page, find } = await allowed();
  page.leaveIn("10");
  assert.equal((await find()).best_offer_id, "C-1050");
  page.leaveIn("0");
  assert.equal((await find()).best_offer_id, "B-1035");
});

test("the hospital list does not lose a booking", async () => {
  const { page, calls, run } = await allowed();
  run("book_slot", { visitor_asked_for: "earliest", offer_id: "B-1035", version: page.version });
  calls.windows[0].say("confirmed", { reference: "DEMO-B1035-K7P" });
  await page.showHospitals();
  page.home();
  assert.equal(page.step, "receipt");
  assert.equal(page.booking.reference, "DEMO-B1035-K7P");
});

test("open times older than a minute are read again before an answer", async (t) => {
  const { calls, find } = await allowed();
  await find();
  assert.equal(calls.reads, 1);
  const later = Date.now() + 61_000;
  t.mock.method(Date, "now", () => later);
  await find();
  assert.equal(calls.reads, 2);
});

test("starting again takes back the permission", async () => {
  const { page, calls, find } = await allowed();
  page.restart();
  assert.equal((await find()).ok, false);
  assert.equal(calls.reads, 1);
});

test("actions that cannot be undone are marked, so the browser asks first", () => {
  const { actions } = setUp();
  assert.deepEqual(Object.values(actions).map(({ name, effect }) => [name, effect]), [
    ["get_visit_state", "read"], ["find_care", "read"], ["book_care", "irreversible"], ["find_slots", "read"], ["find_hospitals", "read"], ["find_doctor", "read"], ["request_visit", "irreversible"], ["book_slot", "irreversible"], ["request_callback", "irreversible"],
  ]);
});

test("a request to another site may not name the patient, her area, her doctor or her code", () => {
  const { page } = setUp();
  for (const text of ["Slots for Asha?", "Near satara please", "For Dr. Kulkarni", `Code ${page.demoCode}`]) assert.ok(privateDetail(text, page), text);
  assert.equal(privateDetail("Which urgent_exam slots are open, and what does each clinic charge?", page), null);
});

test("messages that sound like an emergency are stopped, and ordinary ones are not", () => {
  for (const text of ["I have chest pain", "she can't breathe", "He is UNCONSCIOUS", "सीने में दर्द है", "छातीत दुखत आहे"]) assert.ok(soundsLikeEmergency(text), text);
  for (const text of ["Which clinic can see me in time?", "Book the earliest slot", "What if I leave 10 minutes later?"]) assert.ok(!soundsLikeEmergency(text), text);
});
