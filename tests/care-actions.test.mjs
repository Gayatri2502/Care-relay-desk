// The care site's functions as the agents call them, with no model and no browser.
import assert from "node:assert/strict";
import test from "node:test";
import { json, mapData, runAction, sitePage } from "./helpers.mjs";

globalThis.document = { baseURI: "http://127.0.0.1:4173/" };
const { views } = await import("../web/care/js/views.js");
const { careActions } = await import("../web/care/site-actions.js");
const { privateDetail, soundsLikeEmergency, soundsWorse } = await import("../web/care/js/safety.js");

const published = () => json("web/clinic/data/availability.json").flatMap((file) => file.slots.map((slot) => ({
  slotId: slot.slot_id, clinicId: file.clinic_id, slotStart: Date.parse(slot.start), generatedAt: Date.parse(file.generated_at),
})));

/** A page with a stand-in for the clinic's site. window.say() plays the clinic's window. */
async function setUp({ openSlots = async () => published(), patient = "Asha" } = {}) {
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
  const { page, enter } = await sitePage({ link, patient });
  const actions = Object.fromEntries(careActions(page).map((action) => [action.name, action]));
  const run = (name, args = {}) => runAction(actions[name], args);
  return { page, enter, calls, run, actions, find: (more = {}) => run("find_slots", { service_code: "urgent_exam", ...more }) };
}

/** The steps on the page come first, and then the clinic's window. */
const soon = () => new Promise((done) => { setImmediate(done); });

async function allowed(options) {
  const all = await setUp(options);
  all.page.allowClinics();
  await all.find();
  return all;
}

test("before the visitor agrees, no request reaches the clinic", async () => {
  const { page, calls, find } = await setUp();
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
  const { page, calls, find } = await setUp();
  page.declineClinics();
  assert.match((await find()).reason, /said no/);
  assert.equal(page.step, "compare");
  assert.equal(calls.reads, 0);
});

test("after yes, the answer is Clinic B, with a reason for each other clinic", async () => {
  const { page, calls, find } = await setUp();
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
  assert.equal(never.best_offer_id, undefined);
  assert.match(never.no_clinic, /Never suggest going past the deadline/);
});

test("facts for the model hold no name, area, doctor or demo code", async () => {
  const { page, find, run } = await allowed();
  const booking = run("book_slot", { visitor_asked_for: "earliest", offer_id: "B-1035", version: page.version });
  await soon();
  // A clinic's own address may name a town. Where the patient is must not appear.
  const facts = page.data.clinics.reduce((text, clinic) => text.replaceAll(clinic.place, ""), JSON.stringify([await find(), run("get_visit_state")]));
  for (const word of ["Asha", "Patil", "Shelar", "Satara", "415001", "17.68", "74.00", "Kulkarni", "DEMO-0417", page.demoCode]) assert.ok(!facts.includes(word), word);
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
  await soon();
  assert.deepEqual(Object.keys(calls.windows[0].params).sort(), ["code", "now", "slot"]);
  calls.windows[0].say("sending");
  assert.equal(run("get_visit_state").has_booking, false);
  calls.windows[0].say("confirmed", { reference: "DEMO-B1035-K7P" });
  assert.equal((await result).say_this, "Clinic B is booked for 10:35. Your reference is DEMO-B1035-K7P. Leave home by 10:18.");
  assert.deepEqual((await result).booking, {
    clinic: "Clinic B", place: "North of Satara", slot_time: "10:35", status: "reported",
    meaning: "The clinic's page reported this booking.", reference: "DEMO-B1035-K7P", leave_home_by: "10:18",
  });
  assert.match((await run("book_slot", { visitor_asked_for: "earliest", offer_id: "C-1050", version: page.version })).reason, /already a booking/);
});

test("a lost reply is unknown, has no reference and cannot be booked again", async () => {
  const { page, calls, run } = await allowed();
  const result = run("book_slot", { visitor_asked_for: "earliest", offer_id: "B-1035", version: page.version });
  await soon();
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
    await soon();
    calls.windows[0].say(type);
    assert.match((await result).reason, pattern);
    assert.equal(page.booking, null);
  }
});

test("an offline clinic gives no slots, and a retry works", async (t) => {
  t.mock.method(console, "error", () => {});
  let up = false;
  const { page, find } = await setUp({ openSlots: async () => { if (!up) throw new Error("offline"); return published(); } });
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
  await soon();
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

test("actions that cannot be undone are marked, so the browser asks first", async () => {
  const { actions } = await setUp();
  assert.deepEqual(Object.values(actions).map(({ name, effect }) => [name, effect]), [
    ["get_visit_state", "read"], ["find_care", "read"], ["book_care", "irreversible"], ["find_times", "read"], ["move_care", "irreversible"], ["show_emergency_help", "read"], ["use_demo_patient", "write"], ["set_place", "write"], ["find_slots", "read"], ["find_hospitals", "read"], ["find_doctor", "read"], ["request_visit", "irreversible"], ["book_slot", "irreversible"], ["request_callback", "irreversible"],
  ]);
});

test("a request to another site may not name the patient, her area, her doctor or her code", async () => {
  const { page } = await setUp();
  for (const text of ["Slots for Asha?", "Mrs. Patil needs one", "Near satara please", "She is on Shelar Road", "From Koregaon", "PIN 415001", "For Dr. Kulkarni", `Code ${page.demoCode}`]) assert.ok(privateDetail(text, page), text);
  assert.equal(privateDetail("Which urgent_exam slots are open, and what does each clinic charge?", page), null);
});

test("messages that sound like an emergency are stopped, and ordinary ones are not", () => {
  for (const text of ["I have chest pain", "she can't breathe", "He is UNCONSCIOUS", "One side of his face is hanging down", "her mouth is drooping", "his words make no sense", "slurred speech", "he can't move his left arm", "सीने में दर्द है", "छातीत दुखत आहे"]) assert.ok(soundsLikeEmergency(text), text);
  for (const text of ["Which clinic can see me in time?", "Book the earliest slot", "I have a rash on my face", "My knee hurts when I move my leg", "Which doctor looks at a mouth ulcer?", "What if I leave 10 minutes later?"]) assert.ok(!soundsLikeEmergency(text), text);
});

test("somebody who gets worse hears about 112", () => {
  for (const text of ["I feel much worse than this morning and very weak", "it is getting worse", "The pain is unbearable"]) assert.ok(soundsWorse(text), text);
  for (const text of ["I have a rash", "My knee hurts when I climb stairs", "Which is the worst time to come?"]) assert.ok(!soundsWorse(text), text);
});

test("before the clinics are asked, nobody says that a clinic is full, and no callback takes the place of a booking", async () => {
  const { page, calls, run } = await setUp();
  page.lastMessage = "Book Clinic A at 10:25 for me.";
  const refused = await run("book_slot", { visitor_asked_for: "Clinic A", offer_id: "A-1025", version: page.version });
  assert.match(refused.reason, /have not been asked/);
  assert.doesNotMatch(refused.reason, /no open slot/);
  assert.match((await run("request_callback")).reason, /not for a callback/);
  assert.equal(page.callback, null);
  page.lastMessage = "Clinic A is too far. Please ask the coordinator to call me.";
  assert.equal((await run("request_callback")).ok, true);
  assert.equal(calls.windows.length, 0);
});

// ---- One sign-in for both tabs ----
test("before sign-in nothing about the clinics can be used, and the clinics are not contacted", async () => {
  const { page, calls, find, run } = await setUp({ patient: null });
  for (const refused of [page.allowClinics(), page.declineClinics(), page.goTo("compare"), page.requestCallback(), page.checkOffer("B-1035"), page.chooseOnMap({ x: 1, y: 1 })]) assert.match(refused.reason, /sign in/);
  assert.match((await find()).next_step, /website_use_demo_patient/);
  assert.equal(run("get_visit_state").signed_in, false);
  assert.equal(calls.reads, 0);
});

test("the assistant can open a demo patient, but never while somebody is signed in", async () => {
  const { page, run, find } = await setUp({ patient: null });
  assert.match((await run("use_demo_patient", { name: "Mary" })).reason, /no demo patient with that name/);
  const opened = await run("use_demo_patient");
  assert.equal(opened.ok, true);
  assert.ok(!/Asha|Patil|Shelar/.test(JSON.stringify(opened)), "the model gets no name");
  assert.equal(page.patient.name, "Asha Patil");
  assert.match((await find()).next_step, /clinic_slots/, "the visitor is still asked before the clinics are");
  assert.match((await run("use_demo_patient", { name: "Kavya" })).reason, /already signed in/);
  page.allowClinics();
  assert.match((await find()).say_this, /^This is the answer for a demo patient\. Clinic B can see you at 10:35/);
  const other = await setUp({ patient: null });
  await other.run("use_demo_patient", { name: "kavya nair" });
  assert.equal(other.page.patient.name, "Kavya Nair");
});

test("each patient's exact place gives its own answer, and all four clinics are somebody's answer", async () => {
  const answers = {};
  for (const name of ["Asha", "Rohan", "Fatima", "Arjun", "Kavya", "Imran", "Meenakshi", "Harpreet", "Ananya", "Vihaan"]) {
    const { find } = await allowed({ patient: name });
    const answer = await find();
    answers[name] = answer.best_offer_id;
    for (const offer of answer.offers.filter((item) => item.reachable)) assert.ok(offer.road_km > 0 && offer.travel_minutes > 0 && /^10:\d\d$/.test(offer.leave_home_by));
  }
  assert.deepEqual(answers, { Asha: "B-1035", Rohan: "B-1035", Fatima: "B-1035", Arjun: "B-1035", Kavya: "C-1050", Imran: "C-1050", Meenakshi: "D-1040", Harpreet: "D-1040", Ananya: undefined, Vihaan: "A-1025" });
});

test("switching patients keeps each one's own booking, place and permission", async () => {
  const { page, enter, calls, run } = await allowed();
  run("book_slot", { visitor_asked_for: "earliest", offer_id: "B-1035", version: page.version });
  await soon();
  calls.windows[0].say("confirmed", { reference: "DEMO-B1035-K7P" });
  calls.windows[0].close();
  await enter("Kavya");
  assert.deepEqual([page.patient.name, page.booking, page.clinicAccess, page.step, page.place.name], ["Kavya Nair", null, "unasked", "area", "Thoseghar Road, west of Satara"]);
  page.showCare();
  await enter("Asha");
  assert.equal(page.step, "care", "the visitor stays on the tab that they are on");
  await page.home();
  assert.deepEqual([page.booking.reference, page.step, page.place.name], ["DEMO-B1035-K7P", "receipt", "Shelar Road, Satara"]);
  await page.sign();
  assert.equal(page.patient, null);
  await enter("Asha");
  assert.equal(page.booking, null, "signing out clears everything");
});

test("an answer from the clinic's page after signing out is not given to the next patient", async () => {
  const { page, enter, calls } = await allowed();
  page.book("B-1035");
  calls.windows[0].close();
  await page.sign();
  await enter("Asha");
  calls.windows[0].say("confirmed", { reference: "LATE" });
  assert.equal(page.booking, null);
});

test("one sign-in opens the same patient on every tab, whichever tab it was on", async () => {
  const { page, enter } = await setUp({ patient: null });
  await page.showHospitals();
  assert.equal(page.hospitals.step, "id");
  await enter("Kavya");
  await page.hospitals.opening;
  assert.deepEqual([page.hospitals.patient.name, page.hospitals.step], ["Kavya Nair", "pin"]);
  await enter("Imran");
  await page.leaving;
  await page.hospitals.opening;
  assert.equal(page.hospitals.patient.name, "Imran Qureshi", "nothing of the one before stays");
  await page.sign();
  await page.leaving;
  await page.hospitals.opening;
  assert.deepEqual([page.patient, page.hospitals.patient, page.hospitals.step], [null, null, "id"]);
  // The other way round: the ID and its code, or one press on the ID's row.
  const { id } = page.hospitals.demoPatients.find((item) => item.name.startsWith("Fatima"));
  await page.hospitals.start({ id });
  await page.hospitals.useDemoCode();
  await page.signingIn;
  await page.placeReady;
  assert.deepEqual([page.patient.name, page.hospitals.patient.name, page.place.name], ["Fatima Shaikh", "Fatima Shaikh", "Cooper Colony, Satara"]);
});

test("signing out on a page that was loaded again also ends the Hospitals tab's session", async () => {
  const { page, visitor } = await sitePage();
  await page.showHospitals();
  assert.equal(page.hospitals.patient.name, "Asha Patil");
  const again = (await sitePage({ visitor, patient: null })).page;
  assert.equal(again.patient.name, "Asha Patil", "still signed in");
  await again.home();
  await again.sign();
  await again.leaving;
  await again.hospitals.opening;
  assert.deepEqual([again.patient, again.hospitals.patient, again.hospitals.step], [null, null, "id"]);
});

test("someone who registered on the Book tab uses the Clinics tab too, and the Hospitals tab asks for an ID", async () => {
  const { page } = await setUp({ patient: null });
  await page.care.saveProfile({ name: "Zubeida Test", age: "40", user: "zubeida-test", password: "a long enough one" });
  await page.placeReady;
  assert.equal(page.patient.name, "Zubeida Test");
  assert.equal(page.place.name, "Satara, Maharashtra");
  assert.ok(page.clinicFrom("B").travelMin > 0);
  await page.showHospitals();
  assert.deepEqual([page.hospitals.patient, page.hospitals.step], [null, "id"]);
});

// ---- Where the patient is ----
test("a PIN code near the clinics moves the start on both tabs, and one far away says so and offers hospitals", async () => {
  const { page, find } = await allowed();
  assert.equal((await page.care.usePin({ pin: "415 501" })).ok, true); // Koregaon
  await page.placeReady;
  assert.match(page.place.name, /415501/);
  assert.equal((await find()).best_offer_id, "D-1040");
  await page.care.usePin({ pin: "560001" });
  await page.placeReady;
  assert.equal(page.isCovered, false);
  assert.equal(page.care.sheet, null, "the Clinics tab says it on the page");
  assert.match(views.area(page), /No clinic near [^<]*560001 shares its times[\s\S]*See hospitals there[\s\S]*Back to Shelar Road/);
  await page.hospitalsAt("560001");
  assert.deepEqual([page.step, page.hospitals.step, page.hospitals.place.pin], ["hospitals", "list", "560001"]);
  page.care.useDemoPlace();
  await page.placeReady;
  assert.equal((await find()).best_offer_id, "B-1035");
});

test("a press on the map moves the start to that exact point", async () => {
  const { page, find } = await allowed();
  const { version } = page;
  assert.equal(page.chooseOnMap({ x: 1.5, y: 2.9 }).ok, true);
  await page.placeReady;
  assert.deepEqual([Math.round(page.place.x), Math.round(page.place.y), page.place.from], [1500, 2900, "map"]);
  assert.equal((await find()).best_offer_id, "A-1025");
  assert.match(page.checkOffer("A-1025", version).reason, /place or the slots changed/);
  assert.equal(page.care.place.lat, page.place.lat, "the Book tab starts there too");
});

test("the visitor can tell the assistant where they are", async () => {
  const { run, find, page } = await allowed();
  assert.equal((await run("set_place", { place: "I am in Koregaon now" })).ok, true);
  assert.equal((await find()).best_offer_id, "D-1040");
  assert.match((await run("set_place", { place: "Atlantis" })).reason, /don't know that place/);
  assert.match((await run("set_place", { place: "560001" })).reason, /No clinic near 560001/);
  assert.equal(page.place.name, "Koregaon");
});

test("with a booking, the clinic's place stays, and starting again takes the new one", async () => {
  const { page, calls, run } = await allowed();
  run("book_slot", { visitor_asked_for: "earliest", offer_id: "B-1035", version: page.version });
  await soon();
  assert.match(page.chooseOnMap({ x: 1, y: 1 }).reason, /page is still open/);
  calls.windows[0].say("confirmed", { reference: "R" });
  calls.windows[0].close();
  assert.match(page.chooseOnMap({ x: 1, y: 1 }).reason, /There is a booking/);
  page.showCare();
  await page.care.usePin({ pin: "415501" });
  assert.equal(page.place.name, "Shelar Road, Satara");
  page.restart();
  await page.placeReady;
  assert.match(page.place.name, /415501/);
});

test("without the road map no clinic is suggested, the Book tab estimates, and trying again works", async (t) => {
  t.mock.method(console, "error", () => {});
  let up = false;
  const { page } = await sitePage({ link: { home: "", openSlots: async () => published() }, load: async (name) => { if (!up) throw new Error("offline"); return mapData(name); } });
  const [slots] = careActions(page).filter(({ name }) => name === "find_slots");
  assert.match((await runAction(slots, { service_code: "urgent_exam" })).reason, /road map did not load/);
  assert.equal(page.placeState, "offline");
  assert.equal(page.care.byRoad, false);
  up = true;
  await page.retryPlace();
  assert.equal(page.clinicFrom("B").travelMin, 12);
  assert.equal(page.care.byRoad, true);
});
