// The three panels stay apart: own accounts, own sessions, own records. Everything here runs
// against the real server code, and tries what an honest page would never send.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import test from "node:test";
import { DEMO_PASSWORD } from "../server/care/accounts.js";
import { DEMO_PATIENTS } from "../server/demo-patients.js";
import { figures } from "../web/care/js/network/figures.js";
import { KEY } from "../web/care/js/network/panel-network.js";
import { SITE, browser, inDatabase } from "./care-server.mjs";
import { json, read } from "./helpers.mjs";

const NOON = Date.parse("2026-12-28T12:00:00+05:30");
const MINUTE = 60_000;
const DEMO = { patient: "asha-demo", partner: "blue-kite-clinic", hq: "hq" };
const enter = (one, role, user = DEMO[role]) => one.signedIn(role, user, DEMO_PASSWORD[role]);
const DOCTOR = { kind: "doctor", name: "Dr. Test Person", area: "Main road", services: ["skin"], fee: "250", opens: "00:00", closes: "00:00", slotMin: "15", noticeMin: "0", km: "1", side: "N" };
const [MINE, NEW] = [randomUUID(), randomUUID()]; // Passwords for one run.
const ME = { name: "Zubeida Private", age: "44", language: "Urdu", phone: "9999900000", user: "zubeida", password: MINE };
/** Asks a provider for its first free time, as the patient's page does. */
async function ask(patient, providerId = "p02", service = "general") {
  const [slotStart] = patient.timesOf(providerId, { from: patient.clock() + 60 * MINUTE });
  return patient.do("request", { providerId, service, slotStart, travelMin: 10 });
}

test("an account works on its own panel only", async () => {
  for (const [role, user] of Object.entries(DEMO)) {
    for (const other of Object.keys(DEMO)) {
      const network = browser({ now: NOON }).network(other);
      for (const password of new Set([DEMO_PASSWORD[role], DEMO_PASSWORD[other]])) {
        const answer = await network.do("signIn", { user, password });
        assert.equal(answer.ok, role === other && password === DEMO_PASSWORD[role], `${role} on ${other}`);
      }
    }
  }
});

test("the browser sends each cookie to its own panel, and no script can read it", async () => {
  const one = browser({ now: NOON });
  for (const role of Object.keys(DEMO)) await enter(one, role);
  // With a database, one more cookie says which demo it is. It opens no account.
  const shared = one.jar.get("__Secure-care_demo");
  one.jar.delete("__Secure-care_demo");
  assert.equal(Boolean(shared), inDatabase);
  if (shared) assert.match(shared.line, /Path=\/api\/care; HttpOnly; SameSite=Strict; Max-Age=\d+; Secure$/);
  one.jar.delete("__Host-patient_browser"); // With a database, headquarters also reads the requests of the Hospitals tab.
  assert.deepEqual([...one.jar].map(([name, { path }]) => [name, path]), Object.keys(DEMO).map((role) => [`__Secure-care_${role}`, `/api/care/${role}`]));
  for (const [, { line }] of one.jar) assert.match(line, /HttpOnly; SameSite=Strict; Max-Age=1800; Secure$/);
});

test("a cookie that is moved to another panel, browser or name opens nothing", async () => {
  const one = browser({ now: NOON });
  await enter(one, "patient");
  const { value } = one.jar.get("__Secure-care_patient");
  for (const role of ["partner", "hq"]) {
    one.jar.set(`__Secure-care_${role}`, { value, path: `/api/care/${role}` });
    const network = one.network(role);
    await network.look();
    assert.equal(network.session, null, role);
    assert.deepEqual(network.state.bookings, []);
  }
  const two = browser({ now: NOON });
  await two.network("patient").look();
  two.jar.set("__Secure-care_patient", { value, path: "/api/care/patient" });
  const stranger = two.network("patient");
  await stranger.look();
  assert.equal(stranger.session, null, "the session belongs to the other browser's records");
});

test("without a sign-in, a panel shows no people, and every change is refused", async () => {
  const names = { patient: ["saveProfile", "request", "reschedule", "cancel", "changePassword"], partner: ["saveProfile", "setAvailable", "toggleTime", "saveDoctor", "setDoctor", "removeDoctor", "answer", "addNote", "addTask", "setTask", "changePassword"], hq: ["saveProvider", "newPassword", "setStage", "removeProvider", "savePatient", "cancelVisit", "answerRequest", "reset", "changePassword"] };
  for (const [role, actions] of Object.entries(names)) {
    const network = browser({ now: NOON }).network(role);
    await network.look();
    const { patients, notes, tasks, log } = network.state;
    assert.deepEqual([patients, notes, tasks, log].map((list) => list.length), [0, 0, 0, 0], role);
    if (role !== "patient") assert.deepEqual([network.state.providers.length, network.state.bookings.length], [0, 0], role);
    for (const action of actions) assert.match((await network.do(action, { id: "p02", available: false })).reason, /Please sign in again/, `${role} ${action}`);
  }
});

test("a panel has no address for another panel's actions", async () => {
  const one = browser({ now: NOON });
  const wrong = { patient: ["answer", "setStage", "reset", "saveProvider", "newPassword", "addNote", "cancelVisit", "savePatient", "saveDoctor"], partner: ["setStage", "saveProvider", "removeProvider", "newPassword", "reset", "request", "cancel", "cancelVisit", "savePatient", "answerRequest"], hq: ["answer", "addNote", "request", "cancel", "register", "join", "saveDoctor"] };
  for (const [role, actions] of Object.entries(wrong)) {
    const network = await enter(one, role);
    const before = network.state;
    for (const action of [...actions, "constructor", "__proto__", "toString"]) assert.equal((await network.do(action, { id: "p02" })).ok, false, `${role} ${action}`);
    await network.look();
    assert.deepEqual(network.state, before);
  }
});

test("each panel gets only the records that it may see", async () => {
  const one = browser({ now: NOON });
  const patient = one.network("patient");
  assert.equal((await patient.do("register", ME)).ok, true);
  assert.equal((await ask(patient)).ok, true);
  assert.deepEqual(patient.state.patients.map((item) => item.name), [ME.name]);
  assert.deepEqual(Object.keys(patient.booking("busy-0") ?? patient.state.bookings.find((item) => item.id.startsWith("busy"))).sort(), ["doctorId", "id", "providerId", "slotStart", "status"], "other visits are only taken times");
  assert.equal(patient.state.providers.some((item) => item.stage !== "live"), false);

  const asked = await enter(one, "partner");
  assert.deepEqual(asked.state.providers.map((item) => item.id), ["p02"]);
  assert.ok(asked.state.bookings.every((item) => item.providerId === "p02" && item.travelMin === undefined && item.tried === undefined));
  assert.ok(asked.state.patients.some((item) => item.name === ME.name && item.phone === ME.phone));

  const other = await enter(one, "partner", "lantern-hill-hospital");
  assert.deepEqual(other.state.providers.map((item) => item.id), ["p03"]);
  assert.ok(![other.state.patients, other.state.bookings, other.state.notes, other.state.tasks].flat().some((item) => item.name === ME.name || (item.providerId && item.providerId !== "p03")));

  const hq = await enter(one, "hq");
  assert.equal(hq.state.providers.length, 13);
  assert.equal(hq.state.patients.find((item) => item.name === ME.name).user, ME.user, "HQ manages patient records");
  const sent = one.replies.at(-1).text;
  for (const word of ["Prefers a morning call", "Call to book the next check-up", "hash", "sessions", "\"travelMin\"", "\"lat\":17.7"]) assert.ok(!sent.includes(word), `HQ got ${word}`);
});

test("nobody can act for someone else by naming them in the request", async () => {
  const one = browser({ now: NOON });
  const asha = await enter(one, "patient");
  const { id } = await ask(asha);
  await asha.do("signOut");
  assert.match((await asha.do("move", { lat: 51.5, lon: 0, label: "x", zone: "Europe/London" })).reason, /open visit/, "moving the demo would end her visit");
  const rohan = one.network("patient");
  assert.equal((await rohan.do("register", ME)).ok, true);
  assert.equal((await rohan.do("cancel", { id, patientId: "u01", who: "u01" })).ok, false);
  assert.equal((await rohan.do("reschedule", { id, patientId: "u01", slotStart: NOON + 300 * MINUTE })).ok, false);
  const other = await enter(one, "partner", "lantern-hill-hospital");
  assert.equal((await other.do("answer", { id, providerId: "p02", answer: "accepted" })).ok, false);
  assert.equal((await other.do("addNote", { providerId: "p02", patientId: rohan.session.who, text: "x" })).ok, false, "a patient who never asked this provider");
  await other.do("saveProfile", { ...DOCTOR, services: other.state.providers[0].services, id: "p02", stage: "live", km: "0", available: false });
  const hq = await enter(one, "hq");
  assert.equal(hq.provider("p02").name, "Blue Kite Clinic");
  assert.deepEqual([hq.provider("p03").name, hq.provider("p03").east], ["Dr. Test Person", -3.9], "its own profile, but never its place");
});

test("HQ makes an account, sees the password once, and the provider must change it first", async () => {
  const one = browser({ now: NOON });
  const hq = await enter(one, "hq");
  const { id, secret } = await hq.do("saveProvider", DOCTOR);
  assert.equal(secret.user, "dr-test-person");
  assert.match(secret.password, /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
  await hq.look();
  assert.ok(!one.replies.at(-1).text.includes(secret.password));
  const provider = await one.signedIn("partner", secret.user, secret.password);
  assert.equal(provider.session.temporary, true);
  assert.deepEqual(provider.state.providers, []);
  assert.match((await provider.do("setAvailable", { available: false })).reason, /choose your own password/);
  assert.equal((await provider.do("changePassword", { old: "wrong", password: NEW })).field, "old");
  assert.equal((await provider.do("changePassword", { old: secret.password, password: "short" })).field, "password");
  assert.equal((await provider.do("changePassword", { old: secret.password, password: NEW })).ok, true);
  assert.equal(provider.state.providers[0].id, id);
  assert.equal((await hq.do("newPassword", { id })).ok, true);
  await provider.look();
  assert.equal(provider.session, null, "a new password from HQ ends the old session");
  assert.equal((await provider.do("signIn", { user: secret.user, password: NEW })).ok, false);
});

test("signing out, 30 quiet minutes, a removed account and a reset all end a session", async () => {
  const one = browser({ now: NOON });
  const patient = await enter(one, "patient");
  const old = one.jar.get("__Secure-care_patient");
  await patient.do("signOut");
  assert.equal(one.jar.has("__Secure-care_patient"), false);
  one.jar.set("__Secure-care_patient", old);
  await patient.look();
  assert.equal(patient.session, null, "a copy of the old cookie is worth nothing");

  await patient.do("signIn", { user: "asha-demo", password: DEMO_PASSWORD.patient });
  one.time.now += 29 * MINUTE;
  await patient.look();
  assert.ok(patient.session, "still inside the 30 minutes");
  one.time.now += 2 * MINUTE;
  await patient.tick();
  assert.equal(patient.session, null, "looking by itself did not keep it alive");
  assert.deepEqual(patient.state.patients, [], "and nothing about the patient stays on the page");

  const hq = await enter(one, "hq");
  const { secret } = await hq.do("saveProvider", DOCTOR);
  const doctor = await one.signedIn("partner", secret.user, secret.password);
  assert.equal((await hq.do("removeProvider", { id: hq.state.providers.at(-1).id })).ok, true);
  await doctor.look();
  assert.equal(doctor.session, null);
  assert.equal((await hq.do("reset")).ok, true);
  assert.equal(hq.session, null);
});

test("five wrong passwords lock that account for five minutes", async () => {
  const one = browser({ now: NOON });
  const hq = one.network("hq");
  const attempt = (password) => hq.do("signIn", { user: "hq", password });
  for (let i = 0; i < 5; i += 1) assert.match((await attempt("wrong")).reason, /name or the password is wrong/);
  assert.match((await attempt(DEMO_PASSWORD.hq)).reason, /wait 5 minutes/);
  one.time.now += 5 * MINUTE;
  assert.equal((await attempt(DEMO_PASSWORD.hq)).ok, true);
  assert.match((await one.network("partner").do("signIn", { user: "nobody", password: "wrong" })).reason, /name or the password is wrong/, "the same words for an unknown name");
});

test("a new account needs a free name and a real password", async () => {
  const patient = browser({ now: NOON }).network("patient");
  const field = async (change) => (await patient.do("register", { ...ME, ...change })).field;
  assert.equal(await field({ user: "asha-demo" }), "user");
  assert.equal(await field({ user: "<b>" }), "user");
  assert.equal(await field({ password: "short" }), "password");
  const twice = "zubeida1";
  assert.equal(await field({ user: twice, password: twice }), "password", "the name is not a password");
  assert.equal(await field({ age: "x" }), "age");
  assert.equal(patient.session, null);
});

test("what the browser keeps is unreadable, and a changed copy is not accepted", { skip: inDatabase && "the browser keeps nothing" }, async () => {
  const one = browser({ now: NOON });
  const patient = one.network("patient");
  await patient.do("register", ME);
  const records = one.kept.get(KEY);
  const text = records + Buffer.from(records, "base64").toString("latin1");
  for (const word of ["Zubeida", "Asha", "zubeida", "secret", "providers"]) assert.ok(!text.includes(word), word);
  const bytes = Buffer.from(records, "base64");
  bytes[100] ^= 1;
  one.kept.set(KEY, bytes.toString("base64"));
  await patient.look();
  assert.equal(patient.session, null, "the server starts a new demo instead");
});

test("other websites, other methods, a missing key and broken requests are refused", async () => {
  const one = browser({ now: NOON });
  for (const role of Object.keys(DEMO)) {
    const path = `/api/care/${role}`;
    assert.equal((await one.call(path, { do: "look" }, { origin: "https://evil.test" })).status, 403);
    assert.equal((await one.call(path, null, { method: "GET" })).status, 404);
    for (const body of ["{", "[]", "null", "7"]) assert.equal((await one.call(path, body)).status, 400);
    assert.equal((await one.call(path, { do: "look", records: "x".repeat(500_000) })).status, 413);
    const response = await browser({ now: NOON, env: {} }).call(path, { do: "look" });
    assert.equal(response.status, 503, "there is no silent fallback to a public key");
  }
  assert.ok(SITE);
});

test("two tabs that change records at once keep both changes", async () => {
  const one = browser({ now: NOON });
  const kite = await enter(one, "partner");
  const hq = await enter(one, "hq");
  await kite.do("setAvailable", { available: false });
  await hq.do("setStage", { id: "p11", stage: "live" });
  await hq.look();
  assert.deepEqual([hq.provider("p02").available, hq.provider("p11").stage], [false, "live"]);
});

test("requests to listed hospitals are answered at HQ, and nowhere else", async () => {
  const one = browser({ now: NOON });
  const { demo_patients: [person] } = await (await one.call("/api/patient?do=me", null, { method: "GET" })).json();
  const { demo_code: code } = await (await one.call("/api/patient?do=start", { id: person.id })).json();
  const { today } = await (await one.call("/api/patient?do=verify", { code })).json();
  await one.call("/api/patient?do=request", { hospital: { id: "n1", name: "A hospital" }, department: "general", day: today, part: "morning" });
  for (const action of ["desk", "answer"]) assert.equal((await one.call(`/api/patient?do=${action}`, {})).status, 404, "the patient's address has no desk");

  const kite = await enter(one, "partner");
  assert.equal(kite.state.desk, undefined);
  const hq = await enter(one, "hq");
  assert.equal(hq.state.desk.length, 1);
  const [{ id }] = hq.state.desk;
  assert.equal((await hq.do("answerRequest", { id, answer: "booked", time: "9" })).ok, false);
  assert.equal((await hq.do("answerRequest", { id, answer: "booked", time: "09:30" })).ok, true);
  assert.equal(hq.state.desk[0].status, "booked");
  const me = await (await one.call("/api/patient?do=me", null, { method: "GET" })).json();
  assert.equal(me.requests[0].time, "09:30", "the patient gets the answer");
});

test("ten patients, two providers in different places and one administrator have a demo account", async () => {
  const one = browser({ now: NOON });
  const shown = {};
  for (const role of Object.keys(DEMO)) {
    const network = one.network(role);
    await network.look();
    shown[role] = network.demo.map((item) => item.user);
  }
  assert.deepEqual(shown, { patient: DEMO_PATIENTS.map((item) => item.user), partner: ["lantern-hill-hospital", "blue-kite-clinic"], hq: ["hq"] });
  const kite = await enter(one, "partner");
  const hill = await enter(one, "partner", "lantern-hill-hospital");
  for (const panel of [kite, hill]) {
    assert.ok(panel.state.bookings.length >= 10 && panel.state.patients.length >= 5 && panel.state.providers[0].doctors.length >= 2);
    assert.ok(panel.state.bookings.every((item) => panel.patient(item.patientId)), "every visit has its patient");
  }
  assert.ok(kite.patientsOf("p02").some((item) => item.name === "Asha Patil") && hill.patientsOf("p03").some((item) => item.name === "Asha Patil"));
});

test("a visit from the patient's booking to HQ's figures: each panel shows the same status", async () => {
  const one = browser({ now: NOON });
  const asha = await enter(one, "patient");
  const hill = await enter(one, "partner", "lantern-hill-hospital");
  const hq = await enter(one, "hq");
  const { id, status } = await ask(asha, "p03");
  const everywhere = async () => { await Promise.all([asha, hill, hq].map((panel) => panel.look())); return [asha, hill, hq].map((panel) => panel.booking(id).status); };
  assert.equal(status, "requested");
  assert.deepEqual(await everywhere(), ["requested", "requested", "requested"]);
  await hill.do("answer", { id, answer: "accepted" });
  assert.deepEqual(await everywhere(), ["accepted", "accepted", "accepted"]);
  const [, , later] = asha.timesOf("p03", { from: asha.booking(id).slotStart });
  assert.equal((await asha.do("reschedule", { id, slotStart: later })).ok, true);
  await everywhere();
  assert.deepEqual([hill, hq].map((panel) => panel.booking(id).slotStart), [later, later]);
  await asha.do("cancel", { id });
  assert.deepEqual(await everywhere(), ["cancelled", "cancelled", "cancelled"]);
  assert.match((await hill.do("answer", { id, answer: "accepted" })).reason, /has changed/, "nobody can accept a cancelled visit");
  const second = await ask(asha, "p02");
  await hq.do("cancelVisit", { id: second.id, reason: "The clinic is closed" });
  await asha.look();
  assert.deepEqual([asha.booking(second.id).status, asha.booking(second.id).reason], ["cancelled", "The clinic is closed"]);
});

test("no panel's page links to another panel, and only the server holds passwords and seed records", () => {
  const files = readdirSync(new URL("../web/care", import.meta.url), { recursive: true }).filter((name) => /\.(js|html)$/.test(name));
  for (const name of files) {
    const text = read(`web/care/${name}`);
    assert.doesNotMatch(text, /href=["'`](?:partner|hq|index)\.html/, name);
    for (const word of [...Object.values(DEMO_PASSWORD), "Prefers a morning call"]) assert.ok(!text.includes(word), `${name} holds ${word}`);
  }
  const rule = json("vercel.json").headers.at(-1);
  assert.match("/hq.html", new RegExp(`^${rule.source}$`));
  assert.match(rule.headers[0].value, /connect-src 'self';.*frame-ancestors 'none'/);
});

test("a call-back request goes to headquarters only, turns late after ten minutes, and is answered once", async () => {
  const one = browser({ now: NOON });
  const [patient, other, partner, hq] = [await enter(one, "patient"), await enter(browser({ now: NOON }), "patient", "kavya-demo"), await enter(one, "partner"), await enter(one, "hq")];
  assert.equal((await one.network("patient").do("askCallback", {})).ok, true, "the session decides who asks");
  assert.match((await patient.do("askCallback", { patientId: "u02" })).reason, /already requested/);
  await Promise.all([patient.look(), other.look(), partner.look(), hq.look()]);
  const [call] = hq.state.callbacks;
  assert.deepEqual([hq.state.callbacks.length, call.patientId, call.status, call.callBy - call.askedAt], [1, "u01", "waiting", 10 * MINUTE]);
  assert.deepEqual([patient.state.callbacks.length, other.state.callbacks.length, partner.state.callbacks.length], [1, 0, 0]);

  const late = (now) => figures(hq.state, hq.providers, now, hq.zone).calls.map((item) => item.late);
  assert.deepEqual([late(NOON + 9 * MINUTE), late(NOON + 11 * MINUTE)], [[false], [true]]);
  for (const network of [patient, partner]) assert.equal((await network.do("answerCallback", { id: call.id })).ok, false, "only headquarters answers");
  assert.equal((await hq.do("answerCallback", { id: call.id })).ok, true);
  assert.match((await hq.do("answerCallback", { id: call.id })).reason, /answered already/);
  assert.deepEqual(late(NOON + 11 * MINUTE), []);
  await patient.look();
  assert.equal(patient.state.callbacks[0].status, "answered");
  assert.equal((await patient.do("askCallback")).ok, true, "and the patient can ask again");
});
