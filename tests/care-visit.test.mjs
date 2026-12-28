// The Book tab: who, where, which provider, and the assistant's two actions for it.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import test from "node:test";
import { careActions } from "../web/care/site-actions.js";
import { choices, clockMeant, plainAnswer, planCare, prepare } from "../web/care/js/assistant-care.js";
import { careRows, careSheet, careView } from "../web/care/js/care-views.js";
import { CareVisit } from "../web/care/js/care-visit.js";
import { CHECK_IN_MIN } from "../web/care/js/reachability.js";
import { LiveLocation } from "../web/care/js/location.js";
import { LIVE_LOCATION } from "../web/shared/config.js";
import { privateDetail } from "../web/care/js/safety.js";
import { figures } from "../web/care/js/network/figures.js";
import { DEMO_PATIENTS } from "../server/demo-patients.js";
import { kmBetween } from "../web/care/js/india.js";
import { DEMO_PASSWORD } from "../server/care/accounts.js";
import { Network } from "../server/care/network.js";
import { browser } from "./care-server.mjs";
import { STILL, STOPPED, Stopped } from "../web/shared/agent-hand.js";
import { json, read, runAction, sitePage } from "./helpers.mjs";

const NOON = Date.parse("2026-12-28T12:00:00+05:30");
const LONDON = { coords: { latitude: 51.50737, longitude: -0.12776, accuracy: 20 } };
const ACCOUNT = { user: "test-person", password: randomUUID() };
const asPatient = (care, user) => care.signIn({ user, password: DEMO_PASSWORD.patient });

async function setUp({ geolocation, now = NOON, live = true } = {}) {
  const visitor = browser({ now });
  const network = visitor.network("patient");
  await network.look();
  let place = null;
  const told = [];
  const care = new CareVisit(() => {}, {
    network, live, tell: (text, tone = "good") => told.push({ text, tone }), location: new LiveLocation(geolocation), places: { read: () => place, write: (value) => { place = value; } },
    india: { place: async (pin) => (pin === "415001" ? { lat: 17.69, lon: 74.0, office: "Satara", pin } : null) },
  });
  /** Does one thing as a provider, who signs in on their own panel. */
  const as = async (user, ...what) => (await visitor.signedIn("partner", user, DEMO_PASSWORD.partner)).do(...what);
  return { care, network, visitor, as, told, saved: () => place };
}
/** A page with only what the two actions read. */
async function agentPage(options) {
  const all = await setUp(options);
  const page = { care: all.care, step: "care", readRoads: async () => {}, get patient() { return all.care.patient; }, showCare: () => {}, showVisits: () => {}, data: { instruction: { patient: "Zed", doctor: "Dr. Zed", registration: "ZZZ" }}, demoCode: "ZZZZZZ" };
  const actions = Object.fromEntries(careActions(page).map((action) => [action.name, (args) => runAction(action, args)]));
  return { ...all, page, run: (name, args) => actions[name](args) };
}

/** The words of the open pop-up. */
const shown = (care) => { const { title, html } = careSheet(care); return `${title} ${html}`; };
/** Opens a provider's times. Lantern Hill answers itself, and Blue Kite books at once. */
const open = (care, name) => care.chooseProvider(care.network.providers.find((item) => item.name === name).id);

test("a visitor picks a time, registers on the way, and is booked at once", async () => {
  const { care, network } = await setUp();
  assert.match(careView(care) + careRows(care), /Blue Kite Clinic/);
  open(care, "Blue Kite Clinic");
  care.chooseSlot(care.times[3].at);
  const { at } = care.sheet;
  await care.confirmBooking();
  assert.equal(care.sheet.name, "signIn", "asks for a sign-in first");
  assert.equal((await care.signIn({ user: "asha-demo", password: "wrong" })).field, "password");
  care.register();
  assert.equal((await care.saveProfile({ ...ACCOUNT, name: "T", age: "30" })).field, "name");
  assert.equal(care.sheet.problem.length > 0, true);
  await care.saveProfile({ ...ACCOUNT, name: "Test Person", age: "30" });
  assert.deepEqual([care.sheet.name, care.sheet.at], ["book", at], "goes on with the time that was chosen");
  assert.equal(care.visits.length, 0, "nothing is sent before the yes");
  await care.confirmBooking();
  assert.deepEqual([care.step, care.sheet.name, care.sheet.what], ["visits", "done", "booked"]);
  assert.match(shown(care), /Your appointment has been successfully booked\./);
  assert.deepEqual([care.upcoming.length, care.upcoming[0].slotStart, network.booking(care.sheet.id).status], [1, at, "accepted"]);
});

test("a provider that answers itself: a request, a no with a reason, and the next best provider", async () => {
  const { care, network, as, told } = await setUp();
  await asPatient(care, "asha-demo");
  open(care, "Lantern Hill Hospital");
  await care.confirmBooking();
  const { id } = care.sheet;
  assert.match(shown(care), /Your request has been sent\./);
  assert.doesNotMatch(shown(care), /successfully booked/, "nothing says booked before the provider did");
  await as("lantern-hill-hospital", "answer", { id, answer: "declined", reason: "Full day" });
  await network.look();
  assert.match(told.at(-1).text, /Lantern Hill Hospital declined/);
  care.closeSheet();
  care.showPart("history");
  assert.match(careView(care), /Full day/);
  care.nextBest(id);
  assert.equal(care.sheet.again, true);
  assert.notEqual(care.sheet.id, "p03");
  await care.confirmBooking();
  assert.equal(network.booking(care.sheet.id).status, "accepted");
});

test("moving and cancelling: the old time is free again, and the provider sees it", async () => {
  const { care, network, visitor } = await setUp();
  await asPatient(care, "asha-demo");
  open(care, "Blue Kite Clinic");
  await care.confirmBooking();
  const { id } = care.sheet;
  const { slotStart: old, doctorId } = network.booking(id);
  care.askMove(id);
  assert.ok(care.sheet.at, "a time is already chosen");
  const next = care.times.find((item) => item.at > old + 60 * 60_000);
  care.chooseSlot(next.at);
  await care.confirmBooking();
  assert.match(shown(care), /successfully moved/);
  assert.equal(network.booking(id).slotStart, next.at);
  assert.ok(network.calendar("p02", { from: old, service: "general", doctorId }).some((item) => item.at === old), "the old time is free");
  care.askCancel(id);
  assert.match(shown(care), /Are you sure you want to cancel this appointment\?/);
  assert.equal(network.booking(id).status, "accepted", "asking changes nothing");
  await care.cancelVisit(id);
  assert.match(shown(care), /successfully cancelled/);
  const kite = await visitor.signedIn("partner", "blue-kite-clinic", DEMO_PASSWORD.partner);
  assert.equal(kite.booking(id).status, "cancelled");
  assert.deepEqual(kite.booking(id).changes.map((item) => item.status), ["accepted", "accepted", "cancelled"]);
});

test("a time that somebody else took is refused in the pop-up, and no pop-up says that it worked", async () => {
  const { care, network, visitor } = await setUp();
  await asPatient(care, "asha-demo");
  open(care, "Dr. Ira Sample"); // Works alone, so one time has one patient.
  const { at } = care.sheet;
  const other = visitor.network("partner"); // The same demo, on another panel.
  await other.do("signIn", { user: "blue-kite-clinic", password: DEMO_PASSWORD.partner });
  const send = network.send;
  network.send = async (...sent) => { // Someone books that time while this request is on its way.
    network.send = send;
    visitor.jar.delete("__Secure-care_patient");
    const second = visitor.network("patient");
    await second.do("register", { ...ACCOUNT, name: "Second Person", age: "40" });
    assert.equal((await second.do("request", { providerId: "p04", service: "general", slotStart: at, travelMin: 5 })).ok, true);
    visitor.jar.set("__Secure-care_patient", mine);
    return send(...[sent[0], { ...sent[1], records: visitor.storage.getItem("care-records-v2") }]);
  };
  const mine = visitor.jar.get("__Secure-care_patient");
  const answer = await care.confirmBooking();
  assert.equal(answer.ok, false);
  assert.equal(care.sheet.name, "book");
  assert.match(care.sheet.problem, /just been taken/);
  assert.equal(care.upcoming.some((item) => item.slotStart === at), false);
});

test("when the website cannot be reached, the pop-up says so and nothing says booked", async () => {
  const { care, network } = await setUp();
  await asPatient(care, "asha-demo");
  open(care, "Blue Kite Clinic");
  network.send = () => Promise.reject(new TypeError("offline"));
  assert.equal((await care.confirmBooking()).ok, false);
  assert.equal(care.sheet.name, "book");
  assert.match(care.sheet.problem, /could not reach the website/);
});

test("advice after a visit: the patient reads it, headquarters does not, and a strange answer is refused", async () => {
  const { care, network, visitor, as, told } = await setUp();
  await asPatient(care, "asha-demo");
  open(care, "Blue Kite Clinic");
  await care.confirmBooking();
  const { id } = care.sheet;
  await as("blue-kite-clinic", "answer", { id, answer: "arrived" });
  const done = { id, answer: "completed", late: "0", advice: "Rest <b>today</b>.", back: "7" };
  assert.equal((await as("blue-kite-clinic", "answer", { ...done, back: "9999" })).field, "back");
  assert.equal((await as("blue-kite-clinic", "answer", done)).ok, true);
  await network.look();
  assert.match(told.at(-1).text, /completed\. Their advice is under My visits/);
  care.closeSheet();
  care.showPart("history");
  assert.match(careView(care), /Rest &lt;b&gt;today&lt;\/b&gt;\.[^]*Come back around <b>Mon 4 Jan<\/b>/);
  const hq = await visitor.signedIn("hq", "hq", DEMO_PASSWORD.hq);
  assert.equal(hq.booking(id).status, "completed");
  assert.doesNotMatch(JSON.stringify(hq.state), /Rest/);
});

test("only a confirmed visit goes into a calendar, and moving it sends a newer entry", async () => {
  const { care, told } = await setUp();
  const files = [];
  care.save = (name, text) => files.push({ name, text });
  await asPatient(care, "asha-demo");
  open(care, "Lantern Hill Hospital");
  await care.confirmBooking();
  assert.doesNotMatch(shown(care), /Add to calendar/);
  assert.equal(care.addToCalendar(care.sheet.id).ok, false);
  open(care, "Blue Kite Clinic");
  care.chooseSlot(care.times[6].at);
  await care.confirmBooking();
  const { id } = care.sheet;
  assert.match(shown(care), /Add to calendar/);
  care.addToCalendar(id);
  assert.match(told.at(-1).text, /calendar file is saved/);
  care.askMove(id);
  care.chooseSlot(care.times[10].at);
  await care.confirmBooking();
  care.addToCalendar(id);
  const [first, second] = files.map(({ text }) => ({ uid: text.match(/UID:(.*)/)[1], turn: Number(text.match(/SEQUENCE:(\d+)/)[1]), start: text.match(/DTSTART:(.*)/)[1] }));
  assert.equal(first.uid, second.uid);
  assert.ok(second.turn > first.turn && second.start !== first.start);
  assert.doesNotMatch(files[0].text, /General doctor|Asha/, "calendars are often shared");
});

test("filters, search words and a full day", async () => {
  const { care } = await setUp();
  const names = () => care.list().soon.map((item) => item.provider.name);
  const all = names();
  care.chooseKind("doctor");
  assert.ok(names().length > 0 && names().every((name) => name.startsWith("Dr. ")));
  care.chooseKind("");
  care.searchFor("sana");
  assert.deepEqual(names(), ["Blue Kite Clinic"], "a doctor's name finds the clinic");
  care.searchFor("nobody at all");
  assert.match(careRows(care), /Nothing matches your search/);
  care.find();
  assert.deepEqual(names(), all);
});

test("one reminder a day before, and one an hour before", async () => {
  const { care, network, visitor, told } = await setUp();
  await asPatient(care, "asha-demo");
  const reminders = () => told.filter((item) => item.tone === "time").length;
  const first = reminders();
  assert.equal(first, 1, "tomorrow's visit of the demo patient");
  care.remind();
  assert.equal(reminders(), first, "not twice");
  await care.saveProfile({ name: "Asha Demo", age: "34" }); // A demo that nobody changed starts new after half a day.
  const [next] = care.upcoming;
  visitor.time.now = next.slotStart - 45 * 60_000;
  await asPatient(care, "asha-demo");
  await network.look();
  assert.equal(reminders(), first + 1);
  assert.match(told.findLast((item) => item.tone === "time").text, /^Reminder: .*Leave by /);
});

test("live location is off: no page asks the browser for it", async () => {
  assert.equal(LIVE_LOCATION, false);
  let asked = 0;
  const { care } = await setUp({ geolocation: { getCurrentPosition: () => { asked += 1; }, watchPosition: () => { asked += 1; } }, live: LIVE_LOCATION });
  assert.equal((await care.useLiveLocation()).ok, false);
  care.follow("on");
  care.choosePlace();
  assert.doesNotMatch(careSheet(care).html, /live location/i);
  assert.equal(asked, 0);
});

test("live location, when it is switched on: allowed, refused, too slow and not possible", async () => {
  const answers = (code) => ({ getCurrentPosition: (yes, no) => (code ? no({ code }) : yes(LONDON)) });
  const { care, saved } = await setUp({ geolocation: answers(0) });
  await care.useLiveLocation();
  assert.deepEqual([care.place.lat, care.place.lon, care.place.source], [51.507, -0.128, "live"], "rounded to about 100 metres");
  assert.equal(saved().source, "live");
  assert.equal(care.sheet.name, "far");
  await care.bringNetwork();
  assert.ok(care.search().matches.length > 0, "the invented network came to London");
  for (const [code, words] of [[1, /did not share/], [2, /could not find/], [3, /too long/]]) {
    const { care: other, told: seen } = await setUp({ geolocation: answers(code) });
    await other.useLiveLocation();
    assert.match(seen.at(-1).text, words);
    assert.equal(other.place.source, "demo");
  }
  assert.match((await new LiveLocation(null).now()).reason, /cannot share/);
});

test("following the visitor keeps an open pop-up, and choosing a place stops it", async () => {
  let move;
  let stopped = 0;
  const { care } = await setUp({ geolocation: { watchPosition: (yes) => { move = yes; return 7; }, clearWatch: () => { stopped += 1; } } });
  care.follow("on");
  care.account();
  move({ coords: { latitude: 17.70001, longitude: 74.01, accuracy: 9 } });
  assert.equal(care.place.lat, 17.7);
  assert.equal(care.sheet.name, "signIn");
  await care.usePin({ pin: "415 001" });
  assert.equal(stopped, 1);
  assert.equal(care.following, false);
  assert.equal((await care.usePin({ pin: "41" })).field, "pin");
  assert.match((await care.usePin({ pin: "999999" })).reason, /can't find/);
});

test("the assistant finds and asks for the same visit as the page", async () => {
  const { care, run, network } = await agentPage();
  const found = await run("find_care", { department: "general" });
  assert.equal(found.providers[0].name, care.search("general").matches[0].provider.name);
  assert.ok(found.say_this.startsWith(found.providers[0].name) && found.say_this.endsWith(`Shall I book ${found.providers[0].name} for you?`), found.say_this);
  assert.match((await run("book_care", {})).say_this, /not signed in/);
  await asPatient(care, "asha-demo");
  const again = await run("find_care", { department: "general" });
  const sent = await run("book_care", {}); // No id and no version: "it" is the last suggestion.
  assert.equal(sent.ok, true, sent.reason);
  const [mine] = care.upcoming.filter((item) => item.id.startsWith("b-"));
  assert.deepEqual([sent.provider, sent.visit_time], [again.providers[0].name, again.providers[0].visit_time], "the time that was suggested");
  assert.equal(sent.status, mine.status === "accepted" ? "booked and confirmed" : "waiting for the provider's answer, not booked yet");
  assert.match(sent.say_this, mine.status === "accepted" ? /is booked and confirmed for/ : /not booked until they accept/);
  assert.equal(network.providerName(network.booking(mine.id)), sent.provider);
});

test("one call books: the nearest or the soonest, with nothing asked before", async () => {
  const { care, run } = await agentPage();
  await asPatient(care, "asha-demo");
  assert.match((await run("book_care", {})).say_this, /What is wrong/);
  const { matches } = care.search("general");
  const nearest = matches.reduce((a, b) => (b.km < a.km ? b : a));
  const sent = await run("book_care", { provider: "nearest", department: "general" });
  assert.deepEqual([sent.ok, sent.provider], [true, nearest.provider.name], sent.reason);
  const near = await run("find_care", { department: "general", by: "nearest" });
  assert.match(near.say_this, /^\S.* is the nearest: it can see you |can see you soonest/);
});

test("the visitor's own word counts when a model leaves out nearest, and the day after tomorrow is a day", async () => {
  const { care, run, page } = await agentPage();
  await asPatient(care, "asha-demo");
  const { matches } = care.search("general");
  page.lastMessage = "Please book the nearest one for my fever";
  assert.equal(planCare(page, { department: "general" }).provider.name, matches.reduce((a, b) => (b.km < a.km ? b : a)).provider.name);
  page.lastMessage = "The soonest, not the nearest";
  assert.equal(planCare(page, { department: "general" }).provider.name, matches[0].provider.name);
  page.lastMessage = "";
  const { times } = await run("find_times", { provider: "Blue Kite Clinic", department: "general", day: "day after tomorrow" });
  assert.ok(times.every((time) => /^Wed 30 Dec/.test(time)), times[0]);
});

test("the assistant cannot invent a provider, or swap the one that the visitor named", async () => {
  const { care, run, page } = await agentPage();
  await asPatient(care, "asha-demo");
  const { providers } = await run("find_care", { department: "general" });
  assert.match((await run("book_care", { provider: "Sunrise Super Hospital" })).reason, /can't find "Sunrise Super Hospital"/);
  assert.equal(care.visits.some((item) => item.id.startsWith("b-")), false);
  page.lastMessage = `Not ${providers[1].name}, please`;
  assert.equal(planCare(page, { provider: providers[0].name }).provider.name, providers[0].name, "a name that they don't want");
  page.lastMessage = `Please ask ${providers[1].name}`;
  assert.equal(planCare(page, { provider: providers[0].name }).provider.name, providers[1].name, "the visitor's own words count");
  const eyes = care.network.providers.find((item) => !item.services.includes("eyes"));
  page.lastMessage = "";
  assert.match(planCare(page, { provider: eyes.name, department: "eyes" }).reason, /does not offer this type of care/);
});

test("what the visitor confirms is what is booked, also when another time is free by then", async () => {
  const { care, run, page } = await agentPage();
  await asPatient(care, "asha-demo");
  const args = { provider: "Blue Kite Clinic", department: "general", day: "tomorrow", time: "10:00" };
  const plan = prepare(page, "book_care", args);
  assert.equal(plan.ok, true, plan.reason);
  const booked = await run("book_care", args);
  assert.deepEqual([booked.ok, booked.visit_time], [true, care.when(plan.slotStart)], booked.reason);
  assert.equal(page.care.plan, null);
  assert.match((await run("book_care", args)).say_this, /^You already have a visit tomorrow at 10:00, so nothing was booked\. The closest free times are .*Which one shall I book\?/);
});

test("the assistant finds times on another day, books one, and moves the visit", async () => {
  const { care, run, page } = await agentPage();
  await asPatient(care, "asha-demo");
  const provider = "Blue Kite Clinic";
  const ask = { provider, department: "general", day: "tomorrow", part: "morning" };
  const tomorrow = await run("find_times", ask);
  assert.ok(tomorrow.times.length > 1 && tomorrow.times.every((time) => /^tomorrow/i.test(time)), JSON.stringify(tomorrow.times));
  assert.match(tomorrow.say_this, /^Blue Kite Clinic is free tomorrow at .* Which time shall I book\?$/);
  assert.match((await run("find_times", { ...ask, day: "soonish" })).reason, /day must be/);
  assert.match((await run("book_care", { ...ask, time: "late" })).reason, /time must be as 16:30/);

  const before = care.upcoming.length;
  const wanted = tomorrow.times.at(-1);
  const booked = await run("book_care", { provider, department: "general", day: "tomorrow", time: wanted.match(/\d\d:\d\d/)[0] });
  assert.deepEqual([booked.ok, booked.visit_time, care.upcoming.length], [true, wanted, before + 1], booked.reason);

  // Two visits with the same clinic: the assistant has to ask which one.
  const same = care.upcoming.filter((item) => care.network.providerName(item) === provider);
  assert.equal(same.length, 2);
  assert.match((await run("find_times", { move_visit: "Blue Kite" })).say_this, /^Which visit do you mean\? You have /);
  assert.match((await run("move_care", { day: "tomorrow" })).say_this, /^Which visit do you mean/);
  for (const item of same) {
    const [clock] = care.when(item.slotStart).match(/\d\d:\d\d/);
    for (const words of [`Blue Kite Clinic ${clock}`, `blue kite, tomorrow at ${clock}`, clock]) assert.equal((await run("find_times", { move_visit: words })).visit_now, care.when(item.slotStart), words);
  }
  assert.match((await run("find_times", { move_visit: "Blue Kite Clinic 03:07" })).reason, /Which visit do you mean/);
  const [next] = care.upcoming;
  const free = await run("find_times", { move_visit: "next", day: "tomorrow", part: "afternoon" });
  // "It" is the visit that the times were for.
  const moved = await run("move_care", { day: "tomorrow", time: free.times[0].match(/\d\d:\d\d/)[0] });
  assert.deepEqual([moved.ok, moved.visit_time], [true, free.times[0]], moved.reason);
  assert.equal(care.upcoming.length, before + 1, "moved, not added");
  assert.equal(care.when(care.network.booking(next.id).slotStart), free.times[0]);
  assert.equal(care.sheet, null, "no pop-up covers the chat");
  assert.equal(page.care, care);
});

test("a plain answer to a suggestion needs no model, and anything else does", async () => {
  const { care, run, page } = await agentPage();
  await asPatient(care, "asha-demo");
  assert.equal(plainAnswer(page, "yes"), null, "nothing was suggested");
  const after = async (text) => { await run("find_care", { department: "general" }); return plainAnswer(page, text); };
  const first = care.search("general").matches[0];
  for (const text of ["yes", "Yes, please book it", "ok go ahead", "Book it for me.", "the soonest one", first.provider.name, `book ${first.provider.name} please`, "हो", "हाँ, बुक करो", "haan book kar do"]) {
    const call = await after(text);
    assert.deepEqual([call?.name, call?.args.provider, call?.args.time], ["website_book_care", first.provider.name, care.clock(first.slotStart)], text);
  }
  const nearest = care.search("general").matches.reduce((a, b) => (b.km < a.km ? b : a));
  for (const text of ["the nearest one", "book the closest please"]) assert.equal((await after(text)).args.provider, nearest.provider.name, text);
  for (const text of ["yes but tomorrow", "yes, and my son has a fever too", "is it far?", "what does it cost?", "book the other one", "ok thanks", "my knee hurts", "yes, 16:30"]) assert.equal(await after(text), null, text);
  assert.match((await after("no thanks")).say, /nothing was booked/);
  assert.equal(plainAnswer(page, "yes"), null, "the no took the suggestion away");
  await after("is it far?");
  assert.equal(plainAnswer(page, "yes"), null, "a later yes may be for something else");

  const { times } = await run("find_times", { provider: "Blue Kite Clinic", department: "general", day: "tomorrow", part: "morning" });
  const clock = times[1].match(/\d\d:\d\d/)[0];
  assert.deepEqual(plainAnswer(page, `${clock} please`).args.time, clock);
  await run("find_times", { provider: "Blue Kite Clinic", department: "general", day: "tomorrow", part: "morning" });
  assert.equal(plainAnswer(page, "03:07"), null, "not one of the times");
});

test("the buttons under an answer hold the same calls, and come once", async () => {
  const { care, run } = await agentPage();
  await asPatient(care, "asha-demo");
  await run("find_care", { department: "general" });
  const buttons = choices(care);
  assert.match(buttons[0].title, /^Book /);
  assert.equal(buttons.at(-1).title, "Show other times");
  assert.deepEqual(choices(care), []);
  const call = JSON.parse(buttons[0].value);
  assert.equal(call.name, "website_book_care");
  const booked = await run("book_care", call.args);
  assert.deepEqual([booked.ok, booked.visit_time], [true, buttons[0].subtitle], booked.reason);
});

test("times in words", () => {
  for (const [text, minutes] of [["16:30", 990], ["4.30 pm", 990], ["4 pm", 960], ["12 am", 0], ["12 pm", 720], ["9", 540], ["", null], ["25:00", undefined], ["13 pm", undefined], ["soon", undefined]]) assert.equal(clockMeant(text), minutes, text);
});

test("after Stop the assistant books nothing, and the emergency action calls nobody", async () => {
  const { care, run, page } = await agentPage();
  await asPatient(care, "asha-demo");
  await run("find_care", { department: "general" });
  const before = care.visits.length;
  let presses = 0;
  // The visitor stops while the pointer is on the last button.
  page.hand = { ...STILL, press: async (selector) => { presses += 1; if (selector.includes("confirmBooking")) throw new Stopped(); } };
  const answer = await run("book_care", {});
  assert.deepEqual([answer.ok, answer.reason], [false, STOPPED]);
  assert.ok(presses > 1);
  assert.equal(care.visits.length, before);
  let shown = 0;
  page.showEmergency = () => { shown += 1; };
  const help = await run("show_emergency_help", {});
  assert.equal(shown, 1);
  assert.match(help.meaning, /Nobody was called/);
});

test("the assistant never gets a name, a phone number or where the visitor is", async () => {
  const { care, run, page } = await agentPage({ geolocation: { getCurrentPosition: (yes) => yes({ coords: { latitude: 17.7012, longitude: 74.0123, accuracy: 5 } }) } });
  care.register();
  await care.saveProfile({ ...ACCOUNT, name: "Zubeida Private", age: "44", language: "Urdu", phone: "9999900000" });
  await care.useLiveLocation();
  const found = await run("find_care", { department: "general" });
  const facts = JSON.stringify([found, await run("book_care", { provider: found.providers[0].name })]);
  for (const word of [ACCOUNT.user, ACCOUNT.password, "Zubeida", "Private", "99999", "17.7", "74.0", "Urdu", "Satara", "\"lat\""]) assert.ok(!facts.includes(word), word);
  assert.match(privateDetail("Any time for Zubeida?", page), /name/);
});

test("a child is sent to a children's doctor first", async () => {
  const { care, run } = await agentPage();
  care.register();
  await care.saveProfile({ ...ACCOUNT, name: "Young Person", age: "9" });
  assert.match((await run("find_care", { department: "skin" })).say_this, /a children's doctor is often the right first choice/);
  const general = await run("find_care", { department: "general" });
  assert.equal(general.type_of_doctor, (await run("find_care", { department: "child" })).type_of_doctor, "general becomes the children's doctor");
  assert.doesNotMatch(general.say_this, /first choice/);
});

test("text from a form can never become part of the page", async () => {
  const { care, visitor } = await setUp();
  const bad = "<img src=x onerror=alert(1)>";
  const hq = await visitor.signedIn("hq", "hq", DEMO_PASSWORD.hq);
  const { id } = await hq.do("saveProvider", { kind: "clinic", name: bad, area: bad, services: ["general"], fee: "1", opens: "00:00", closes: "00:00", slotMin: "15", noticeMin: "0", km: "1", side: "N" });
  for (const stage of ["checking", "verified", "live"]) await hq.do("setStage", { id, stage, checks: ["registration", "address", "services"] });
  care.register();
  await care.saveProfile({ ...ACCOUNT, name: bad, age: "30", language: bad });
  care.find();
  const pages = [careView(care) + careRows(care)];
  care.editProfile();
  pages.push(careSheet(care).html);
  for (const page of pages) assert.ok(page.includes("&lt;img") && !page.includes("<img"));
});

test("signing out takes the patient, their place and their visits off the page", async () => {
  const { care, saved } = await setUp({ geolocation: { getCurrentPosition: (yes) => yes({ coords: { latitude: 17.7012, longitude: 74.0123, accuracy: 5 } }) } });
  let forgotten = 0;
  care.onPerson = () => { forgotten += 1; };
  await asPatient(care, "asha-demo");
  await care.useLiveLocation();
  care.showVisits();
  assert.match(careView(care), /Blue Kite Clinic/);
  await care.signOut();
  assert.deepEqual([care.patient, care.step, care.place.source, saved(), care.visits.length], [null, "find", "demo", null, 0]);
  assert.ok(forgotten >= 2, "the assistant's chat starts again");
  assert.doesNotMatch(careView(care), /Asha/);
});

test("HQ's figures come from the records", async () => {
  const network = new Network({ clock: () => NOON });
  const before = figures(network.state, network.providers, NOON, network.zone);
  assert.equal(before.bookings, network.state.bookings.length);
  assert.equal(before.areas.find((item) => item.name === "North").all, 0);
  await network.setStage("p11", "live");
  const after = figures(network.state, network.providers, NOON, network.zone);
  assert.equal(after.areas.find((item) => item.name === "North").all, 1);
  assert.ok(before.attention.length > after.attention.length);
  await network.setAvailable("p08", false);
  assert.ok(!figures(network.state, network.providers, NOON, network.zone).missing.includes("eyes"), "another provider still sees eyes");
});

test("one tab: no page or script of ours opens another tab or window", () => {
  const files = ["care", "clinic", "shared"].flatMap((site) => readdirSync(new URL(`../web/${site}`, import.meta.url), { recursive: true })
    .filter((name) => /\.(js|html)$/.test(name) && !name.startsWith("lib")).map((name) => `web/${site}/${name}`));
  assert.ok(files.length > 30);
  for (const file of files) assert.ok(!/window\.open\(|target=["']?_blank/.test(read(file)), file);
});

test("the published agents hold the new actions, and one agent only may ask for this visit", () => {
  const { tools } = json("web/care/care20.network.json");
  assert.deepEqual(tools.filter((tool) => tool.tools?.includes("website_book_care")).map((tool) => tool.name), ["care_guide"]);
});

// ---- The ten demo patients, each at an exact place, with drives by the actual roads ----
test("each demo patient starts from their own place, and one press switches to another", async () => {
  const { page, enter } = await sitePage({ patient: null });
  const { care } = page;
  assert.equal(care.place.source, "demo");
  const best = new Set();
  for (const { name, at } of DEMO_PATIENTS) {
    await enter(name);
    assert.deepEqual([care.patient.name, care.place], [name, { lat: at.lat, lon: at.lon, label: at.name, source: "home" }]);
    const { matches } = care.search("general");
    if (matches.length) best.add(`${matches[0].provider.id} ${matches[0].travelMin}`);
    for (const item of matches) assert.ok(item.travelMin >= 1 && item.km > 0, name);
    assert.match(careView(care), /Drives follow the actual roads, with no traffic/);
  }
  assert.ok(best.size >= 5, `the answer depends on the place: ${[...best]}`);
  care.account();
  assert.match(careSheet(care).html, /Switch to another demo patient[\s\S]*Asha Patil[\s\S]*Now at Shelar Road, Satara/);
  assert.ok(!careSheet(care).html.includes('data-value="vihaan-demo"'), "not the one who is signed in");
});

test("a drive by road is never shorter than the straight line, and the visit can still be reached", async () => {
  const { page } = await sitePage({ patient: "Harpreet" });
  const { care } = page;
  care.lookFurther();
  const { matches } = care.search("general");
  assert.ok(matches.length > 0);
  for (const item of matches) {
    const straight = kmBetween(care.place, item.provider);
    assert.ok(item.km >= straight - 0.05, `${item.provider.name}: ${item.km} by road, ${straight} straight`);
    assert.ok(item.slotStart >= care.now + (item.travelMin + CHECK_IN_MIN) * 60_000);
  }
  const [first] = matches;
  care.chooseProvider(first.provider.id);
  assert.equal(care.choice.travelMin, first.travelMin, "the list and the pop-up say the same");
  await care.confirmBooking();
  const visit = care.visits.find((item) => item.id.startsWith("b-"));
  assert.equal(visit.travelMin, first.travelMin);
  assert.equal(care.leaveBy(visit), visit.slotStart - (first.travelMin + CHECK_IN_MIN) * 60_000);
  care.usePoint({ lat: first.provider.lat, lon: first.provider.lon });
  assert.ok(care.leaveBy(visit) > visit.slotStart - 20 * 60_000, "next to the provider, there is no hurry");
});

test("a press on the map and a PIN code move the start, and the own place is one press away", async () => {
  const { page } = await sitePage();
  const { care } = page;
  care.usePoint({ lat: 17.7, lon: 74.02 });
  assert.equal(care.place.source, "map");
  assert.match(care.place.label, /\S/);
  await care.usePin({ pin: "415501" });
  assert.match(care.place.label, /415501$/);
  care.choosePlace();
  assert.match(careSheet(care).html, /Back to Shelar Road, Satara/);
  care.useDemoPlace();
  assert.deepEqual([care.place.label, care.sheet], ["Shelar Road, Satara", null]);
  page.showCare();
  await care.usePin({ pin: "560001" });
  assert.equal(care.sheet.name, "far", "the Book tab offers to move the demo");
});

test("where the drives are not known, the list says that the times are estimates", async () => {
  const { care } = await setUp();
  assert.equal(care.byRoad, false);
  assert.match(careView(care), /estimates from the distance/);
});

test("a provider and headquarters never get a patient's place", async () => {
  const { visitor, page } = await sitePage();
  for (const [role, user] of [["partner", "lantern-hill-hospital"], ["hq", "hq"]]) {
    const other = await visitor.signedIn(role, user, DEMO_PASSWORD[role]);
    assert.ok(other.state.patients.some((item) => item.name === "Asha Patil"));
    assert.ok(!/Shelar|17\.68898|"at":\{/.test(JSON.stringify(other.state)), role);
  }
  assert.equal(page.care.patient.at.name, "Shelar Road, Satara");
});

test("step-free only: the list, the next best provider and the assistant all keep to it, and only the visitor switches it off", async () => {
  const { care, network, visitor, run } = await agentPage();
  const stepFree = (id) => network.provider(id).stepFree;
  const before = care.search().matches.length;
  care.toggleStepFree();
  const { matches, excluded } = care.search();
  assert.ok(matches.length && matches.length < before && matches.every((item) => item.provider.stepFree));
  assert.ok(excluded.some((item) => item.reason === "steps"));
  assert.match(careView(care), /id="f-step-free"[^>]* checked/);
  const found = await run("find_care", { department: "general" });
  assert.ok(found.only_step_free && found.providers.every((item) => stepFree(care.network.providers.find(({ name }) => name === item.name).id)));
  assert.equal(care.stepFree, true, "the assistant did not switch it off");
  assert.match((await run("find_care", { department: "mind" })).say_this, /^Nobody with a step-free entrance within/);
  assert.match(careRows(care), /Few profiles say/);
  care.showEveryone();
  assert.equal(care.search("mind").matches.length + care.search("mind").excluded.filter((item) => item.reason === "full").length, 1);

  // A provider says it in its own profile. Nothing else in a request counts as a yes.
  const partner = await visitor.signedIn("partner", "blue-kite-clinic", DEMO_PASSWORD.partner);
  const profile = { ...network.provider("p02"), fee: "400", slotMin: "15", noticeMin: "10", instant: "true" };
  assert.equal((await partner.do("saveProfile", { ...profile, stepFree: "maybe" })).ok, true);
  await network.look();
  assert.equal(stepFree("p02"), false);
});

test("the Clinics tab says that headquarters has the call-back request only when it does", async () => {
  const { page, visitor } = await sitePage({ patient: "Ananya" });
  const { views } = await import("../web/care/js/views.js");
  const told = [];
  page.care.tell = (text) => told.push(text);
  page.clinicAccess = "allowed";
  Object.assign(page, { slots: [], slotsState: "ready", step: "compare" });
  const text = () => views.compare(page);
  assert.match(text(), /Ask for a call back/);
  const { send } = page.care.network;
  page.care.network.send = async () => { throw new Error("offline"); };
  assert.equal((await page.requestCallback()).ok, false);
  assert.match(told.at(-1), /could not reach/);
  assert.doesNotMatch(text(), /You asked for a call back/);
  page.care.network.send = send;
  assert.equal((await page.requestCallback()).ok, true);
  assert.match(text(), /You asked for a call back\.<\/b> Headquarters has your request/);
  assert.match(page.requestCallback().reason, /already requested/);
  const hq = await visitor.signedIn("hq", "hq", DEMO_PASSWORD.hq);
  await hq.do("answerCallback", { id: hq.state.callbacks[0].id });
  await page.care.network.look();
  assert.match(told.at(-1), /answered your call-back request/);
  assert.match(text(), /answered your last request/);
});
