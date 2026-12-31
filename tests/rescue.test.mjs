// Something breaks at a hospital, and every visit gets a new place: the plan, and each person's yes.
// The scan centres here are the real server code, behind a stand-in for the internet.
import assert from "node:assert/strict";
import test from "node:test";
import { DEMO_PASSWORD } from "../server/care/accounts.js";
import { ledger, makePass, publicKey, readPass } from "../server/care/ledger.js";
import { scans } from "../server/scans/desk.js";
import { balance, standings } from "../web/care/js/network/help.js";
import { ANSWER_FIRST_MIN, needOf, needsCall, plan, summary, totals } from "../web/care/js/network/rescue.js";
import { KEY, PanelNetwork } from "../web/care/js/network/panel-network.js";
import { compared } from "../web/care/js/rescue-desk.js";
import { MINUTE } from "../web/shared/time.js";
import { ENV, browser } from "./care-server.mjs";

const NOW = Date.parse("2026-12-28T10:00:00+05:30");
const HOUR = 60 * MINUTE;
const HOME = { lat: 17.6805, lon: 74.0183 };
const place = (id, more = {}) => ({ id, ...HOME, contrast: true, stepFree: true, ...more });
const visit = (id, hours, more = {}) => ({ id, from: HOME, slotStart: NOW + hours * HOUR, service: "scan", contrast: false, stepFree: false, before: 0, urgent: false, busy: [], ...more });
const at = (where, ...hours) => hours.map((hour) => ({ place: where, at: NOW + hour * HOUR, services: ["scan"] }));

/* ---- The plan ---- */
test("a place for everyone comes before the nicest place for one", () => {
  // The first visit fits both times, the second one only the early one.
  const answers = plan({ now: NOW, times: at(place("a"), 3, 9), visits: [visit("x", 3), visit("y", 3, { before: NOW + 5 * HOUR })] });
  assert.deepEqual(answers.map((item) => (item.time.at - NOW) / HOUR), [9, 3]);
});

test("needs, dates and the time to get there are never bent, and the reason names the rule", () => {
  const one = (more, times) => plan({ now: NOW, times, visits: [visit("x", 3, more)] })[0].why;
  assert.equal(one({ contrast: true }, at(place("a", { contrast: false }), 3)), "contrast");
  assert.equal(one({ stepFree: true }, at(place("a", { stepFree: false }), 3)), "steps");
  assert.equal(one({ before: NOW + 2 * HOUR }, at(place("a"), 3)), "before");
  assert.equal(one({ urgent: true }, at(place("a"), 3)), "urgent");
  assert.equal(one({}, at(place("a"), (ANSWER_FIRST_MIN - 5) / 60)), "full");
  assert.equal(one({ busy: [NOW + 3 * HOUR] }, at(place("a"), 3)), "full");
  assert.equal(one({}, []), "full");
});

test("a centre never gets more patients than it takes, and no time is used twice", () => {
  const visits = [2, 3, 4, 5, 6, 7].map((hour) => visit(`v${hour}`, hour));
  const answers = plan({ now: NOW, visits, times: [...at(place("a", { left: 2 }), 2, 3, 4, 5, 6, 7), ...at(place("b", { left: 3 }), 20, 21, 22, 23)] });
  const given = answers.filter((item) => item.time).map(({ time }) => `${time.place.id} ${time.at}`);
  assert.equal(new Set(given).size, 5);
  assert.equal(given.filter((item) => item.startsWith("a")).length, 2);
  assert.deepEqual(answers.filter((item) => !item.time).map((item) => item.why), ["full"]);
});

/* ---- The whole way, through the real servers ---- */
const HOSTS = { "https://pine.test": "pine", "https://kettle.test": "kettle", "https://harbour.test": "harbour" };
const env = { ...ENV, SCAN_URLS: Object.keys(HOSTS).join(", ") };
const SCAN_KEY = Buffer.alloc(32, "a scan key for tests").toString("base64");
const LEDGER = "https://care.test";
const centre = { ledger: LEDGER, now: NOW, down: new Set(), sent: [] };
globalThis.fetch = async (address, init) => {
  const { origin } = new URL(address);
  if (origin === LEDGER) return centre.down.has(origin) ? new Response("", { status: 503 }) : ledger(new Request(address), ENV);
  if (!HOSTS[origin] || centre.down.has(origin)) throw new TypeError("fetch failed");
  centre.sent.push(init.body);
  return scans(new Request(address, init), { SCAN_CENTRE: HOSTS[origin], SCAN_KEY, LEDGER_URL: centre.ledger }, centre.now);
};
const start = async () => {
  Object.assign(centre, { ledger: LEDGER, now: NOW, down: new Set(), sent: [] });
  const one = browser({ now: NOW, env });
  return { one, lantern: await one.signedIn("partner", "lantern-hill-hospital", DEMO_PASSWORD.partner), go: (now) => { one.time.now = now; centre.now = now; } };
};
const patientOf = async (one, lantern, id) => {
  const user = `${lantern.patient(id).name.toLowerCase().split(" ")[0]}-demo`;
  const network = one.network("patient");
  await network.look();
  const known = network.demo.find((item) => item.user === user);
  return known ? one.signedIn("patient", user, DEMO_PASSWORD.patient) : null;
};
const sessions = async (one, items, lantern) => {
  for (const item of items) {
    const network = await patientOf(one, lantern, item.patientId);
    if (network) return { item, network };
  }
  throw new Error("No demo patient has an offer");
};

test("the scanner breaks: a plan, the manager's yes, the patient's yes", async () => {
  const { one, lantern } = await start();
  const before = lantern.state.bookings.filter((item) => item.service === "scan").map((item) => [item.id, item.slotStart, item.status]);
  assert.equal(before.length, 11);
  assert.ok((await lantern.do("reportBroken", { id: "p03-ct", until: "tomorrow" })).ok);
  let [rescue] = lantern.state.rescues;
  assert.equal(rescue.status, "planned");
  assert.equal(rescue.items.length, 11);
  assert.equal(rescue.asked.length, 3);
  assert.ok(rescue.items.filter((item) => item.status === "proposed").length >= 8, JSON.stringify(summary(rescue, NOW)));
  assert.equal(rescue.items.find((item) => lantern.booking(item.bookingId).urgent).why, "urgent");
  assert.equal(new Set(rescue.items.filter((item) => item.place).map((item) => item.place.id)).size > 1, true);
  // A plan alone changes no visit, and keeps no time at a centre.
  assert.deepEqual(lantern.state.bookings.filter((item) => item.service === "scan").map((item) => [item.id, item.slotStart, item.status]), before);
  assert.ok(centre.sent.every((body) => JSON.parse(body).do === "look"));
  // The hospital does not learn how far a patient lives, and the centres get no person at all.
  assert.ok(!JSON.stringify(rescue).includes("travelMin"));
  assert.equal((await lantern.do("reportBroken", { id: "p03-ct", until: "tomorrow" })).ok, false);

  const skip = rescue.items.find((item) => item.status === "proposed").bookingId;
  assert.ok((await lantern.do("approvePlan", { id: rescue.id, call: [skip] })).ok);
  assert.ok(!/Demo|u0\d|patient|name/i.test(centre.sent.map((body) => JSON.stringify({ ...JSON.parse(body), record: "" })).join()));
  [rescue] = lantern.state.rescues;
  assert.equal(rescue.items.find((item) => item.bookingId === skip).why, "chosen");
  const offered = rescue.items.filter((item) => item.status === "offered");
  assert.ok(offered.length >= 7);

  const { item, network } = await sessions(one, offered, lantern);
  const [offer] = network.state.offers;
  assert.equal(offer.by, lantern.provider("p03").name);
  assert.equal(offer.slotStart, item.slotStart);
  assert.equal(network.booking(item.bookingId).status, "accepted"); // Still the old visit.
  const said = await network.do("answerOffer", { id: item.bookingId, yes: true });
  assert.ok(said.moved, said.reason);
  assert.equal(network.booking(item.bookingId).status, "moved");
  const moved = network.booking(said.id);
  assert.equal(moved.status, "accepted");
  assert.match(moved.reference, /^(PINE|KETTLE|HARBOUR)-/);
  assert.equal(moved.keptId, undefined);
  assert.equal((await network.do("answerOffer", { id: item.bookingId, yes: true })).ok, false);

  // Cancelling gives the centre its time back.
  centre.sent = [];
  assert.ok((await network.do("cancel", { id: said.id })).ok);
  assert.equal(JSON.parse(centre.sent[0]).do, "release");
  await lantern.look();
  assert.equal(lantern.state.rescues[0].items.find((one) => one.bookingId === item.bookingId).status, "accepted");
});

test("no is a real answer, silence is not a yes, and working again keeps the old visits", async () => {
  const { one, lantern, go } = await start();
  await lantern.do("reportBroken", { id: "p03-ct", until: "tomorrow" });
  const { id } = lantern.state.rescues[0];
  await lantern.do("approvePlan", { id });
  const offered = lantern.state.rescues[0].items.filter((item) => item.status === "offered");
  const { item, network } = await sessions(one, offered, lantern);
  assert.equal((await network.do("answerOffer", { id: item.bookingId, yes: false })).moved, false);
  await lantern.look();
  const now = () => lantern.state.rescues[0].items.find((other) => other.bookingId === item.bookingId);
  assert.equal(now().why, "refused");
  assert.equal((await lantern.do("settleCall", { id, bookingId: item.bookingId })).ok, true);
  assert.equal(now().status, "called");
  assert.equal((await lantern.do("settleCall", { id, bookingId: item.bookingId })).ok, false);

  const silent = offered.find((other) => other !== item);
  go(NOW + 25 * MINUTE);
  await lantern.look();
  assert.ok((await lantern.do("worksAgain", { id })).ok);
  assert.equal(lantern.state.rescues[0].status, "closed");
  assert.equal(lantern.booking(silent.bookingId).status, "accepted");
  assert.equal(lantern.booking(silent.bookingId).slotStart, silent.from);
  assert.equal(lantern.provider("p03").things.find((thing) => thing.id === "p03-ct").down, false);
});

test("an answer that comes too late moves nothing, and the hospital has to call", async () => {
  const { one, lantern, go } = await start();
  await lantern.do("reportBroken", { id: "p03-ct", until: "tomorrow" });
  await lantern.do("approvePlan", { id: lantern.state.rescues[0].id });
  const { item, network } = await sessions(one, lantern.state.rescues[0].items.filter((other) => other.status === "offered"), lantern);
  go(item.keptUntil + MINUTE);
  const late = await network.do("answerOffer", { id: item.bookingId, yes: true });
  // The session can be over by then. In both cases nothing moved.
  assert.equal(late.ok, false);
  assert.ok(needsCall(item, item.keptUntil + MINUTE));
});

test("centres that do not answer: the others still help, and nobody is told that it worked", async () => {
  const { one, lantern } = await start();
  centre.down.add("https://pine.test");
  await lantern.do("reportBroken", { id: "p03-ct", until: "tomorrow" });
  let [rescue] = lantern.state.rescues;
  assert.deepEqual(rescue.silent, ["pine.test"]);
  assert.ok(rescue.items.some((item) => item.status === "proposed"));
  Object.keys(HOSTS).forEach((host) => centre.down.add(host));
  const no = await lantern.do("approvePlan", { id: rescue.id });
  assert.equal(no.ok, false);
  assert.equal(lantern.state.rescues[0].status, "planned");
  centre.down.clear();
  await lantern.do("approvePlan", { id: rescue.id });
  const { item, network } = await sessions(one, lantern.state.rescues[0].items.filter((other) => other.status === "offered"), lantern);
  Object.keys(HOSTS).forEach((host) => centre.down.add(host));
  assert.match((await network.do("answerOffer", { id: item.bookingId, yes: true })).reason, /did not answer, so nothing was moved/);
  assert.equal(network.booking(item.bookingId).status, "accepted");
  centre.down.clear();
  assert.ok((await network.do("answerOffer", { id: item.bookingId, yes: true })).moved);
});

test("a doctor is away: the visits go to other doctors, and the doctor comes back afterwards", async () => {
  const { lantern } = await start();
  const doctor = lantern.provider("p03").doctors.find((item) => lantern.state.bookings.some((one) => one.doctorId === item.id && one.slotStart > NOW && ["requested", "accepted"].includes(one.status)));
  assert.ok(doctor, "a doctor with a visit");
  assert.ok((await lantern.do("reportBroken", { id: doctor.id, until: "unknown" })).ok);
  const [rescue] = lantern.state.rescues;
  assert.equal(centre.sent.length, 0); // No scan, so no scan centre is asked.
  assert.equal(lantern.provider("p03").doctors.find((item) => item.id === doctor.id).active, false);
  assert.ok(rescue.items.length > 0);
  assert.ok(rescue.items.every((item) => item.status === "person" || (item.place.kind === "provider" && item.doctorName !== doctor.name)));
  assert.ok((await lantern.do("approvePlan", { id: rescue.id })).ok);
  assert.ok((await lantern.do("worksAgain", { id: rescue.id })).ok);
  assert.equal(lantern.provider("p03").doctors.find((item) => item.id === doctor.id).active, true);
});

test("one hospital cannot touch another hospital's plan, and a patient only answers their own", async () => {
  const { one, lantern } = await start();
  await lantern.do("reportBroken", { id: "p03-ct", until: "tomorrow" });
  const { id } = lantern.state.rescues[0];
  await lantern.do("approvePlan", { id });
  const items = lantern.state.rescues[0].items;
  const { item, network } = await sessions(one, items.filter((other) => other.status === "offered"), lantern);
  const other = items.find((one) => one.patientId !== item.patientId && one.status === "offered");
  assert.equal((await network.do("answerOffer", { id: other.bookingId, yes: true })).ok, false);
  assert.ok(network.state.offers.every((offer) => network.booking(offer.bookingId)));
  assert.equal(network.state.rescues.length, 0);
  const kite = await one.signedIn("partner", "blue-kite-clinic", DEMO_PASSWORD.partner);
  assert.equal(kite.state.rescues.length, 0);
  for (const [name, body] of [["reportBroken", { id: "p03-ct", until: "soon" }], ["approvePlan", { id }], ["worksAgain", { id }], ["settleCall", { id, bookingId: other.bookingId }]]) assert.equal((await kite.do(name, body)).ok, false, name);
});

/* ---- The guided demo ---- */
test("the guided demo takes the real steps without a sign-in, and leaves the visitor's own demo alone", async () => {
  const { one, lantern } = await start();
  const cookies = one.jar.size;
  const memory = browser({ now: NOW }).storage;
  const tour = new PanelNetwork("tour", { storage: memory, send: one.call, now: () => one.time.now, locks: null });
  assert.match((await tour.do("reportBroken")).reason, /start it again/, "no step without a start");
  assert.ok((await tour.do("start")).ok);
  assert.equal(tour.state.rescues.length, 0);
  assert.equal((await tour.do("answerOffer", { yes: true })).ok, false, "nobody was asked yet");
  // Whatever a visitor sends, it is this hospital's scanner.
  assert.ok((await tour.do("reportBroken", { id: "p02-r1", until: "soon" })).ok);
  assert.deepEqual([tour.state.rescues[0].thingId, tour.state.rescues[0].items.length, tour.state.guest], ["p03-ct", 11, null]);
  assert.ok(centre.sent.every((body) => JSON.parse(body).do === "look"), "a plan keeps no time at a centre");
  assert.ok((await tour.do("approvePlan")).ok);
  const { guest } = tour.state;
  assert.equal(guest.name, "Rohan Deshmukh");
  assert.deepEqual(tour.state.offers.map((item) => item.bookingId), [guest.bookingId], "one patient's question only");
  assert.ok((await tour.do("answerOffer", { yes: true })).moved);
  assert.equal(tour.state.guest.status, "accepted");
  const items = tour.state.rescues[0].items;
  assert.match(items.find((item) => item.bookingId === guest.bookingId).reference, /^(PINE|KETTLE|HARBOUR)-/);
  assert.equal(items.filter((item) => item.status === "accepted").length, 1, "nobody else moved");
  assert.equal((await tour.do("answerOffer", { yes: false })).ok, false, "one answer only");

  // The visitor's own demo and sign-ins: nothing changed, and neither kind of record opens as the other.
  assert.equal(one.jar.size, cookies);
  assert.ok(!one.replies.some(({ path, text }) => path.endsWith("/tour") && /password|account/i.test(text)));
  await lantern.look();
  assert.deepEqual([lantern.session.who, lantern.state.rescues.length], ["p03", 0]);
  const mixed = await (await one.call("/api/care/tour", { do: "approvePlan", records: one.kept.get(KEY) ?? "" })).json();
  assert.match(mixed.answer.reason, /start it again/);
  for (const name of ["signIn", "saveProfile", "constructor"]) assert.equal((await one.call("/api/care/tour", { do: name })).status, 404, name);
  assert.equal((await one.call("/api/care/tour", { do: "start" }, { origin: "https://other.test" })).status, 403);
});

test("in the guided demo, no is a real answer too", async () => {
  const { one } = await start();
  const tour = new PanelNetwork("tour", { storage: browser({ now: NOW }).storage, send: one.call, now: () => one.time.now, locks: null });
  for (const step of ["start", "reportBroken", "approvePlan"]) assert.ok((await tour.do(step)).ok, step);
  assert.equal((await tour.do("answerOffer", { yes: false })).moved, false);
  assert.equal(tour.state.guest.status, "refused");
  assert.equal(tour.booking(tour.state.guest.bookingId).status, "accepted", "the old visit is still in the list");
});

/* ---- The centres' group offers ---- */
async function offersFor(rescue, need) {
  const offers = {};
  for (const [origin, id] of Object.entries(HOSTS)) {
    const reply = await scans(new Request(`${origin}/api/scans?${new URLSearchParams({ patients: need.patients, from: need.from, to: need.to })}`), { SCAN_CENTRE: id, SCAN_KEY }, centre.now);
    offers[origin] = (await reply.json()).answer.code;
  }
  return offers;
}

test("group offers: the plans are compared, the manager takes the better one, and approves it", async () => {
  const { one, lantern } = await start();
  await lantern.do("reportBroken", { id: "p03-ct", until: "tomorrow" });
  const { id } = lantern.state.rescues[0];
  const first = JSON.stringify(lantern.state.rescues[0]);
  const need = needOf(lantern.state.rescues[0], (one) => lantern.booking(one), NOW);
  assert.equal(need.patients, 10); // Not the urgent one: a person calls them.
  assert.ok(lantern.state.patients.every(({ name }) => !JSON.stringify(need).includes(name)));
  const offers = await offersFor(lantern.state.rescues[0], need);

  const answer = await lantern.do("compareOffers", { id, offers });
  assert.ok(answer.ok, answer.reason);
  assert.equal(JSON.stringify(lantern.state.rescues[0]), first, "comparing changes nothing");
  assert.ok(answer.after.placed >= answer.before.placed && answer.after.shift < answer.before.shift && answer.after.fee < answer.before.fee, JSON.stringify(answer));
  const words = compared(answer);
  assert.equal(words.better, true);
  assert.match(words.say_this, new RegExp(`₹${answer.after.fee} each\\. The plan now: .*₹${answer.before.fee} each`));

  assert.ok((await lantern.do("useOffers", { id, offers })).ok);
  let [rescue] = lantern.state.rescues;
  assert.deepEqual([rescue.status, rescue.deals.length], ["planned", 3]);
  assert.ok(!JSON.stringify(rescue).includes(offers["https://pine.test"]), "the sealed offers stay on the server");
  assert.ok((await lantern.do("approvePlan", { id })).ok);
  [rescue] = lantern.state.rescues;
  assert.equal(rescue.items.filter((item) => item.status === "offered").length, answer.after.placed, "every time of the offers could be kept");
  const { item, network } = await sessions(one, rescue.items.filter((item) => item.status === "offered"), lantern);
  const said = await network.do("answerOffer", { id: item.bookingId, yes: true });
  assert.ok(said.moved, said.reason);
  assert.equal(network.booking(said.id).fee, item.place.fee);
});

test("a wrong or late offer never gets into a plan, and the manager can go back", async () => {
  const { lantern, go } = await start();
  await lantern.do("reportBroken", { id: "p03-ct", until: "tomorrow" });
  const { id, items } = lantern.state.rescues[0];
  const offers = await offersFor(lantern.state.rescues[0], needOf(lantern.state.rescues[0], (one) => lantern.booking(one), NOW));
  const wrong = await lantern.do("useOffers", { id, offers: { "https://pine.test": "made-up", "https://other.test": offers["https://pine.test"] } });
  assert.equal(wrong.ok, false);
  assert.deepEqual(lantern.state.rescues[0].items, items);
  await lantern.do("useOffers", { id, offers });
  assert.ok((await lantern.do("useOffers", { id, offers: {} })).ok);
  assert.deepEqual([lantern.state.rescues[0].items, lantern.state.rescues[0].deals], [items, []]);
  await lantern.do("useOffers", { id, offers });
  for (let i = 1; i <= 5; i += 1) { go(NOW + i * 25 * MINUTE); await lantern.do("setAvailable", { available: true }); } // Keeps the session open for two hours.
  const late = await lantern.do("approvePlan", { id });
  assert.match(late.reason, /group offer in this plan is over/);
  assert.equal(lantern.state.rescues[0].status, "planned");
});

test("a shorter drive counts when two plans are compared, and the words say both", () => {
  const row = (away, travelMin, fee) => ({ status: "proposed", from: NOW, slotStart: NOW + away * 60_000, travelMin, place: { fee } });
  const before = totals([row(0, 40, 3200), row(6, 30, 3220)]);
  const after = totals([row(10, 20, 2900), row(2, 20, 3060)]);
  assert.deepEqual([before.shift, before.drive, before.minutes, after.shift, after.drive, after.minutes], [3, 35, 38, 6, 20, 26]);
  const answer = compared({ before, after, deals: [] });
  assert.equal(answer.better, true, "3 minutes later, but 15 minutes less on the road");
  assert.match(answer.plan_with_offers, /6 min away from the old one, with a drive of 20 min, for ₹2980 each/);
  assert.equal(compared({ before, after: { ...after, fee: before.fee + 1 }, deals: [] }).better, false, "a higher fee is for the manager to weigh");
});

/* ---- The help ledger ---- */
const line = (by, of, days = 1, more = {}) => ({ id: `${by}${of}${days}`, at: NOW - days * 24 * HOUR, by: { id: by, name: by }, of: { id: of, name: of }, ...more });

test("the ledger: help gives points, passing a patient on takes them away, and old or cancelled help counts for nothing", () => {
  assert.deepEqual(balance([line("a", "h"), line("a", "h", 2), line("b", "a")], "a", NOW), { gave: 2, got: 1, points: 1, places: 1 });
  assert.deepEqual(balance([line("a", "h", 91), line("a", "h", 1, { over: true })], "a", NOW), { gave: 0, got: 0, points: 0, places: 0 });
  assert.equal(balance([line("b", "a")], "a", NOW).places, 0, "whoever only took help has no extra places, and no fine");
  assert.equal(balance(Array.from({ length: 30 }, () => line("a", "h")), "a", NOW).places, 5);
  assert.deepEqual(standings([line("a", "h"), line("b", "a")], NOW).map(({ id, points }) => [id, points]), [["b", 1], ["a", 0], ["h", -1]]);
});

test("a pass counts only with the ledger's own signature, and only for two hours", () => {
  const key = publicKey(ENV);
  const pass = makePass(ENV, { id: "centre:kettle", name: "Copper Kettle Imaging", places: 3 }, NOW);
  assert.equal(readPass(pass, key, NOW).places, 3);
  assert.equal(readPass(pass, key, NOW + 2 * HOUR), null);
  const [body, signature] = pass.split(".");
  const more = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url")), places: 5 })).toString("base64url");
  const other = publicKey({ PATIENT_DATA_KEY: Buffer.alloc(32, "another key").toString("base64") });
  for (const [text, by] of [[`${more}.${signature}`, key], [pass, other], [`${pass}.x`, key], ["", key], ["a.b", key]]) assert.equal(readPass(text, by, NOW), null);
  assert.equal(makePass(ENV, { id: "p03", name: "Lantern Hill Hospital", places: 0 }, NOW), "");
});

/** The scanner broke, the plan is approved, and one demo patient's visit moved to a centre. */
async function moved() {
  const all = await start();
  const { one, lantern } = all;
  await lantern.do("reportBroken", { id: "p03-ct", until: "tomorrow" });
  const { id } = lantern.state.rescues[0];
  await lantern.do("approvePlan", { id });
  const count = new Map();
  const offered = lantern.state.rescues[0].items.filter((item) => item.status === "offered");
  for (const item of offered) count.set(item.place.id, (count.get(item.place.id) ?? 0) + 1);
  const [busiest] = [...count].sort((a, b) => b[1] - a[1])[0];
  const { item, network } = await sessions(one, offered.filter((item) => item.place.id === busiest), lantern);
  const answer = await network.do("answerOffer", { id: item.bookingId, yes: true });
  await lantern.look();
  return { ...all, id, item, network, visit: answer.id, busiest };
}

test("a yes is one line in the ledger, without the patient, and cancelling takes it out", async () => {
  const { lantern, network, item, visit } = await moved();
  const { standings: all, lines } = lantern.state.help;
  assert.deepEqual([lines.at(-1).by, lines.at(-1).of], [item.place.name, "Lantern Hill Hospital"]);
  assert.ok(lantern.state.patients.every(({ name, id }) => !JSON.stringify(lantern.state.help).includes(name) && !JSON.stringify(lantern.state.help).includes(id)));
  const before = all.find((one) => one.name === item.place.name).points;
  assert.ok((await network.do("cancel", { id: visit })).ok);
  assert.equal(network.state.help.lines.length, 0, "a patient's page gets no ledger");
  await lantern.look();
  assert.equal(lantern.state.help.standings.find((one) => one.name === item.place.name).points, before - 1);
});

/* ---- A second breakdown ---- */
test("a centre that took patients breaks down: they get a new plan, and its own help opens more times", async () => {
  const { lantern, network, item, id, visit, busiest } = await moved();
  const there = lantern.state.rescues[0].items.filter((one) => one.place?.id === busiest && ["offered", "accepted"].includes(one.status));
  const asked = await lantern.do("centreBreaks", { id });
  assert.ok(asked.ok, asked.reason);
  const [first, second] = lantern.state.rescues;
  assert.equal(second.centre.name, item.place.name);
  assert.equal(second.items.length, there.length);
  assert.ok(second.items.some((one) => one.bookingId === visit), "the patient who said yes needs a third place");
  assert.ok(second.items.every((one) => one.place?.id !== busiest));
  assert.ok(second.asked.every((one) => one.id !== busiest));
  assert.equal(first.items.filter((one) => one.status === "again").length, there.length, "nobody is on two lists");
  assert.ok(second.priority.places > 0 && second.priority.times > 0, JSON.stringify(second.priority));
  const now = totals(second.items.map((one) => ({ ...one, travelMin: 0 })));
  assert.ok(now.placed >= second.priority.without.placed);
  assert.equal((await lantern.do("centreBreaks", { id })).ok, false, "one at a time");
  assert.equal((await lantern.do("worksAgain", { id: second.id })).ok, false, "not before everyone has an answer");

  // Nothing moves without the manager's yes and the patient's yes.
  assert.equal(network.booking(visit).status, "accepted");
  assert.ok((await lantern.do("approvePlan", { id: second.id })).ok);
  const line = lantern.state.rescues[1].items.find((one) => one.bookingId === visit);
  if (line.status !== "offered") return;
  await network.look();
  const offer = network.state.offers.find((one) => one.bookingId === visit);
  assert.equal(offer.broke.again, item.place.name);
  const said = await network.do("answerOffer", { id: visit, yes: true });
  assert.ok(said.moved, said.reason);
  assert.equal(network.booking(visit).status, "moved");
  assert.equal(network.booking(said.id).providerName, line.place.name);
  await lantern.look();
  assert.deepEqual([lantern.state.help.lines.at(-1).by, lantern.state.help.lines.at(-1).of], [line.place.name, item.place.name]);
});

test("extra times need a pass that the centre could check itself", async () => {
  for (const [ledgerUrl, silent] of [["", false], [LEDGER, true]]) {
    const { lantern, id } = await moved();
    centre.ledger = ledgerUrl;
    if (silent) { centre.down.add(LEDGER); centre.now += 11 * MINUTE; } // The key that the centre remembers is too old.
    assert.ok((await lantern.do("centreBreaks", { id })).ok);
    assert.equal(lantern.state.rescues[1].priority.times, 0);
  }
});

test("a centre that does not answer breaks nothing here", async () => {
  const { lantern, id } = await moved();
  Object.keys(HOSTS).forEach((host) => centre.down.add(host));
  assert.match((await lantern.do("centreBreaks", { id })).reason, /did not answer/);
  assert.equal(lantern.state.rescues.length, 1);
});
