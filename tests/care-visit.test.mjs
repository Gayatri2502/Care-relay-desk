// The Book tab: who, where, which provider, and the assistant's two actions for it.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import test from "node:test";
import { careActions } from "../web/care/site-actions.js";
import { careSheet, careView } from "../web/care/js/care-views.js";
import { CareVisit } from "../web/care/js/care-visit.js";
import { LiveLocation } from "../web/care/js/location.js";
import { privateDetail } from "../web/care/js/safety.js";
import { figures } from "../web/care/js/network/figures.js";
import { Network } from "../web/care/js/network/store.js";
import { json, read } from "./helpers.mjs";

const NOON = Date.parse("2026-12-28T12:00:00+05:30");
const LONDON = { coords: { latitude: 51.50737, longitude: -0.12776, accuracy: 20 } };
const memory = () => { const map = new Map(); return { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: (key) => map.delete(key) }; };

function setUp({ geolocation, now = NOON } = {}) {
  const clock = { now };
  const network = new Network({ storage: memory(), clock: () => clock.now });
  let place = null;
  const care = new CareVisit(() => {}, {
    network, location: new LiveLocation(geolocation), places: { read: () => place, write: (value) => { place = value; } },
    india: { place: async (pin) => (pin === "415001" ? { lat: 17.69, lon: 74.0, office: "Satara", pin } : null) },
  });
  return { care, network, clock, saved: () => place };
}
/** A page with only what the two actions read. */
function agentPage(options) {
  const all = setUp(options);
  const page = { care: all.care, step: "care", showCare: () => {}, data: { instruction: { patient: "Zed", doctor: "Dr. Zed", registration: "ZZZ" }, areas: [] }, demoCode: "ZZZZZZ" };
  const actions = Object.fromEntries(careActions(page).map((action) => [action.name, action.execute]));
  return { ...all, page, run: (name, args) => actions[name](args) };
}

test("a visitor registers, asks for the soonest time, is refused and gets the next best", async () => {
  const { care, network } = setUp();
  care.find();
  const [best] = care.search().matches;
  care.chooseTime(`${best.provider.id} ${best.slotStart}`);
  assert.equal(care.sheet.name, "people", "asks who it is for first");
  care.register();
  assert.equal((await care.saveProfile({ name: "T", age: "30" })).field, "name");
  assert.equal(care.sheet.problem.length > 0, true);
  await care.saveProfile({ name: "Test Person", age: "30" });
  assert.equal(care.sheet.name, "confirm", "goes on with the time that was chosen");
  assert.match(careSheet(care).html, /Test Person/);
  assert.equal(network.bookingsOf("patientId", care.patientId).length, 0, "nothing is sent before the yes");
  await care.sendRequest();
  assert.equal(care.step, "visits");
  await network.answer(care.newest, best.provider.id, "declined", { reason: "Full day" });
  assert.match(careView(care), /Full day/);
  care.nextBest(care.newest);
  assert.equal(care.sheet.again, true);
  assert.notEqual(care.sheet.id, best.provider.id);
  await care.sendRequest();
  assert.equal(care.visits.length, 2);
});

test("live location: allowed, refused, too slow and not possible", async () => {
  const answers = (code) => ({ getCurrentPosition: (yes, no) => (code ? no({ code }) : yes(LONDON)) });
  const { care, saved } = setUp({ geolocation: answers(0) });
  await care.useLiveLocation();
  assert.deepEqual([care.place.lat, care.place.lon, care.place.source], [51.507, -0.128, "live"], "rounded to about 100 metres");
  assert.equal(saved().source, "live");
  assert.equal(care.sheet.name, "far");
  await care.bringNetwork();
  assert.ok(care.search().matches.length > 0, "the invented network came to London");
  for (const [code, words] of [[1, /did not share/], [2, /could not find/], [3, /too long/]]) {
    const other = setUp({ geolocation: answers(code) }).care;
    await other.useLiveLocation();
    assert.match(other.notice, words);
    assert.equal(other.place.source, "demo");
  }
  assert.match((await new LiveLocation(null).now()).reason, /cannot share/);
});

test("following the visitor keeps an open pop-up, and choosing a place stops it", async () => {
  let move;
  let stopped = 0;
  const { care } = setUp({ geolocation: { watchPosition: (yes) => { move = yes; return 7; }, clearWatch: () => { stopped += 1; } } });
  care.follow("on");
  care.choosePerson();
  move({ coords: { latitude: 17.70001, longitude: 74.01, accuracy: 9 } });
  assert.equal(care.place.lat, 17.7);
  assert.equal(care.sheet.name, "people");
  await care.usePin({ pin: "415 001" });
  assert.equal(stopped, 1);
  assert.equal(care.following, false);
  assert.equal((await care.usePin({ pin: "41" })).field, "pin");
  assert.match((await care.usePin({ pin: "999999" })).reason, /can't find/);
});

test("the assistant finds and asks for the same visit as the page", async () => {
  const { care, run, network } = agentPage();
  const found = run("find_care", { department: "general" });
  assert.equal(found.providers[0].name, care.search("general").matches[0].provider.name);
  assert.ok(found.say_this.startsWith(found.providers[0].name));
  const ask = { provider_id: found.providers[0].provider_id, version: found.version };
  assert.match((await run("book_care", ask)).reason, /who the visit is for/);
  care.usePerson("u01");
  assert.match((await run("book_care", ask)).reason, /changed after that answer/);
  const again = run("find_care", { department: "general" });
  const sent = await run("book_care", { ...ask, version: again.version });
  assert.equal(sent.ok, true);
  assert.match(sent.status, /not booked yet/);
  assert.equal(network.booking(care.newest).status, "requested");
});

test("the assistant cannot invent a provider, or swap the one that the visitor named", async () => {
  const { care, run, page } = agentPage();
  care.usePerson("u01");
  const { providers, version } = run("find_care", { department: "general" });
  assert.match((await run("book_care", { provider_id: "p99", version })).reason, /not in the last list/);
  page.lastMessage = `Please ask ${providers[1].name}`;
  assert.match((await run("book_care", { provider_id: providers[0].provider_id, version })).reason, /another provider/);
  assert.equal(care.visits.filter((item) => item.status === "requested").length, 0);
});

test("the assistant never gets a name, a phone number or where the visitor is", async () => {
  const { care, run, page } = agentPage({ geolocation: { getCurrentPosition: (yes) => yes({ coords: { latitude: 17.7012, longitude: 74.0123, accuracy: 5 } }) } });
  care.register();
  await care.saveProfile({ name: "Zubeida Private", age: "44", language: "Urdu", phone: "9999900000" });
  await care.useLiveLocation();
  const found = run("find_care", { department: "general" });
  const facts = JSON.stringify([found, await run("book_care", { provider_id: found.providers[0].provider_id, version: found.version })]);
  for (const word of ["Zubeida", "Private", "99999", "17.7", "74.0", "Urdu", "Satara", "\"lat\""]) assert.ok(!facts.includes(word), word);
  assert.match(privateDetail("Any time for Zubeida?", page), /name/);
});

test("a child is sent to a children's doctor first", () => {
  const { care, run } = agentPage();
  care.usePerson("u05");
  assert.match(run("find_care", { department: "skin" }).child, /department child/);
  assert.equal(run("find_care", { department: "child" }).child, undefined);
});

test("text from a form can never become part of the page", async () => {
  const { care, network } = setUp();
  const bad = "<img src=x onerror=alert(1)>";
  care.register();
  await care.saveProfile({ name: bad, age: "30", language: bad });
  await network.saveProvider({ kind: "clinic", name: bad, area: bad, services: ["general"], fee: "1", opens: "00:00", closes: "00:00", slotMin: "15", noticeMin: "0" });
  const { provider } = { provider: network.providers.at(-1) };
  for (const stage of ["checking", "verified", "live"]) await network.setStage(provider.id, stage, ["registration", "address", "services"]);
  care.find();
  const pages = [careView(care)];
  care.choosePerson();
  pages.push(careSheet(care).html);
  assert.ok(pages[0].includes("&lt;img"));
  for (const page of pages) assert.ok(!page.includes("<img"));
});

test("HQ's figures come from the records", async () => {
  const { network } = setUp();
  const before = figures(network.state, network.providers, NOON);
  assert.equal(before.bookings, network.state.bookings.length);
  assert.equal(before.areas.find((item) => item.name === "North").all, 0);
  await network.setStage("p11", "live");
  const after = figures(network.state, network.providers, NOON);
  assert.equal(after.areas.find((item) => item.name === "North").all, 1);
  assert.ok(before.attention.length > after.attention.length);
  await network.setAvailable("p08", false);
  assert.ok(!figures(network.state, network.providers, NOON).missing.includes("eyes"), "another provider still sees eyes");
});

test("one tab: no page or script of ours opens another tab or window", () => {
  const files = ["care", "clinic", "shared"].flatMap((site) => readdirSync(new URL(`../web/${site}`, import.meta.url), { recursive: true })
    .filter((name) => /\.(js|html)$/.test(name) && !name.startsWith("lib")).map((name) => `web/${site}/${name}`));
  assert.ok(files.length > 30);
  for (const file of files) assert.ok(!/window\.open\(|target=["']?_blank/.test(read(file)), file);
});

test("the published agents hold the new actions, and one agent only may ask for this visit", () => {
  const { tools } = json("web/care/care20.network.json");
  assert.deepEqual(tools.filter((tool) => tool.tools?.includes("website_book_care")).map((tool) => tool.name), ["care_matcher"]);
});
