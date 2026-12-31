// The Hospitals tab without a browser: PIN codes, hospitals, requests and the assistant's two
// actions. The server's own code answers, and the files are the ones that the site publishes.
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import test from "node:test";
import { DEMO_PATIENTS } from "../server/demo-patients.js";
import { patients } from "../server/patients.js";
import { json, runAction } from "./helpers.mjs";

const { India, kmBetween, whyListed } = await import("../web/care/js/india.js");
const { HospitalVisit } = await import("../web/care/js/hospital-visit.js");
const { careActions, checkRequest } = await import("../web/care/site-actions.js");
const { DEPARTMENTS } = await import("../web/shared/departments.js");
const { holdsLongNumber } = await import("../web/care/js/safety.js");

const read = async (name) => (existsSync(`web/care/data/india/${name}`) ? json(`web/care/data/india/${name}`) : null);
const india = new India(read);
const about = json("web/care/data/india/about.json");

/** A visit whose server is the real code, with its own cookies. */
function newVisit(options = {}) {
  const jar = new Map();
  const sent = [];
  const call = async (action, body) => {
    sent.push([action, body]);
    const response = await patients(new Request(`http://care.test/api/patient?do=${action}`, {
      method: body ? "POST" : "GET", headers: { host: "care.test", origin: "http://care.test", "x-real-ip": Math.random().toString(), cookie: [...jar].map((pair) => pair.join("=")).join("; ") },
      ...(body && { body: JSON.stringify(body) }),
    }), {});
    for (const cookie of response.headers.getSetCookie()) { const [, name, value] = cookie.match(/^([^=]+)=([^;]*)/); jar.set(name, value); }
    return response.ok ? { ok: true, ...(await response.json()) } : { ok: false, status: response.status, reason: await response.text() };
  };
  const visit = new HospitalVisit(() => {}, { call, india, ...options });
  const page = { hospitals: visit, step: "area", showHospitals() { this.step = "hospitals"; return visit.open(); } };
  const actions = Object.fromEntries(careActions(page).map((action) => [action.name, action]));
  return { visit, page, sent, jar, run: (name, args) => runAction(actions[name], args) };
}
async function signedIn(patient = DEMO_PATIENTS[0]) {
  const made = newVisit();
  await made.visit.open();
  await made.visit.start({ id: patient.id });
  await made.visit.useDemoCode();
  return made;
}

test("the India files hold every PIN code once, inside India, and only named hospitals", () => {
  const pins = readdirSync("web/care/data/india/pins").flatMap((name) => Object.entries(json(`web/care/data/india/pins/${name}`)));
  assert.equal(pins.length, about.pins);
  assert.equal(new Set(pins.map(([pin]) => pin)).size, pins.length);
  for (const [pin, [lat, lon, office, , state, steps]] of pins) {
    assert.ok(/^[1-9]\d{5}$/.test(pin) && lat > 6 && lat < 36 && lon > 68 && lon < 98 && office && state && steps.length >= 6, pin);
  }
  const hospitals = about.squares.flatMap((name) => json(`web/care/data/india/hospitals/${name}.json`));
  assert.equal(hospitals.length, about.hospitals);
  assert.equal(new Set(hospitals.map(([id]) => id)).size, hospitals.length);
  const known = new Set(DEPARTMENTS.map((item) => item.id));
  for (const [id, name, , , departments, phone] of hospitals) {
    assert.ok(/^[nwr]\d+$/.test(id) && name.length > 2 && departments.every((item) => known.has(item)), id);
    assert.ok(phone === "" || /^\+?[\d\s()-]{8,20}$/.test(phone), phone);
    assert.ok(!/veterinary/i.test(name), name);
  }
});

test("well-known PIN codes are in the right place", async () => {
  const places = { 415001: [17.68, 74.0, "Maharashtra"], 110001: [28.63, 77.22, "Delhi"], 560001: [12.98, 77.6, "Karnataka"], 700001: [22.57, 88.35, "West Bengal"], 600001: [13.09, 80.29, "Tamil Nadu"], 781001: [26.19, 91.75, "Assam"] };
  for (const [pin, [lat, lon, state]] of Object.entries(places)) {
    const place = await india.place(pin);
    assert.ok(kmBetween(place, { lat, lon }) < 4, `${pin} is ${kmBetween(place, { lat, lon }).toFixed(1)} km away`);
    assert.equal(place.state, state);
  }
  for (const pin of ["999999", "012345", "41500", "", "415001x"]) assert.equal(await india.place(pin), null, pin);
});

test("hospitals come nearest first, all inside the circle, for every demo patient's home", async () => {
  for (const { pin, name } of DEMO_PATIENTS) {
    const { hospitals, radius } = await india.hospitals(await india.place(pin));
    assert.ok(hospitals.length >= 3, `${name} ${pin}: ${hospitals.length}`);
    assert.deepEqual(hospitals.map(({ km }) => km), hospitals.map(({ km }) => km).toSorted((a, b) => a - b));
    assert.ok(hospitals.at(-1).km <= radius);
  }
});

test("near the edge of a square degree, hospitals of the next square are found too", async () => {
  const place = { lat: 18.999, lon: 72.999 };
  const { hospitals } = await india.hospitals(place);
  assert.equal(new Set(hospitals.map(({ lat, lon }) => `${Math.floor(lat)}_${Math.floor(lon)}`)).size, 4);
});

test("a type of doctor puts hospitals that name it first, and leaves other specialists out", async () => {
  const place = await india.place("560001");
  const { hospitals } = await india.hospitals(place, "eyes");
  const matching = hospitals.filter((item) => item.fit === 2);
  assert.ok(matching.length > 5 && hospitals.slice(0, matching.length).every((item) => item.departments.includes("eyes")));
  assert.ok(!hospitals.some((item) => item.departments.length && !item.departments.includes("eyes") && !item.departments.includes("general")));
  assert.match(whyListed(matching[0], "eyes"), /matches: eye doctor/);
  assert.match(whyListed(hospitals.at(-1), "eyes"), /Please ask/);
});

test("far from any town, the search goes further, and says how far", async () => {
  const { radius } = await india.hospitals(await india.place("194101"));
  assert.ok([20, 50, 100].includes(radius));
  const empty = new India(async (name) => (name === "about.json" ? { squares: [] } : null));
  assert.deepEqual(await empty.hospitals({ lat: 20, lon: 80 }), { radius: 100, hospitals: [] });
});

test("nothing is shown before sign-in, and an Aadhaar number never leaves the page", async () => {
  const { visit, sent } = newVisit();
  await visit.open();
  assert.equal(visit.step, "id");
  assert.deepEqual(visit.demoPatients.map((item) => item.name), DEMO_PATIENTS.map((item) => item.name), "all ten are shown");
  assert.match((await visit.lookAround("415001")).reason, /not signed in/);
  assert.match((await visit.start({ id: "2345 6789 0123" })).reason, /Aadhaar/);
  assert.ok(!JSON.stringify(sent).includes("2345"));
  assert.equal(visit.draft.id, "");
});

test("the whole visit: sign in, PIN code, hospital, request, withdraw, sign out", async () => {
  const { visit } = await signedIn();
  assert.equal(visit.step, "pin");
  assert.match((await visit.choosePin({ pin: "999999" })).reason, /can't find that PIN code/);
  assert.match((await visit.choosePin({ pin: "41" })).reason, /6 digits/);
  await visit.choosePin({ pin: "415 001" });
  assert.equal(visit.step, "list");
  visit.searchFor("civil");
  assert.ok(visit.matching.every(({ name }) => /civil/i.test(name)));
  visit.searchFor("");
  const [hospital] = visit.matching;
  assert.match(visit.askAbout("n0").reason, /not in the list/);
  visit.askAbout(hospital.id);
  const emergency = await visit.sendRequest({ department: "general", day: visit.today, part: "morning", note: "severe chest pain" });
  assert.equal(emergency.emergency, true);
  assert.equal(visit.requests.length, 0);
  await visit.sendRequest({ department: "general", day: visit.today, part: "morning", note: "" });
  assert.deepEqual([visit.step, visit.requests[0].status, visit.requests[0].hospital.name], ["visits", "waiting", hospital.name]);
  await visit.withdraw(visit.requests[0].id);
  assert.equal(visit.requests[0].status, "withdrawn");
  await visit.signOut();
  await visit.open();
  assert.deepEqual([visit.step, visit.patient, visit.place, visit.requests.length], ["id", null, null, 0]);
});

test("when the session ends, the page clears the patient and asks to sign in again", async () => {
  const { visit, jar } = await signedIn();
  await visit.choosePin({ pin: "415001" });
  visit.askAbout(visit.matching[0].id);
  jar.delete("patient_session");
  await visit.sendRequest({ department: "general", day: visit.today, part: "morning" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual([visit.step, visit.patient], ["id", null]);
  assert.match(visit.notice, /session has ended/);
});

test("server or data trouble gives a plain message, and trying again works", async (t) => {
  t.mock.method(console, "error", () => {});
  let up = false;
  const flaky = new India(async (name) => { if (!up) throw new Error("offline"); return read(name); });
  const { visit } = newVisit({ india: flaky });
  visit.patient = { pin: "415001" };
  assert.match((await visit.choosePin({ pin: "415001" })).reason, /didn't load/);
  up = true;
  assert.equal((await visit.choosePin({ pin: "415001" })).ok, true);
  const down = newVisit({ call: async () => ({ ok: false, reason: "Not now." }) }).visit;
  await down.open();
  assert.equal(down.step, "offline");
});

test("the assistant: type of doctor first, and hospitals only after sign-in", async () => {
  const before = newVisit();
  const answer = await before.run("find_doctor", { department: "bones" });
  assert.deepEqual([answer.ok, answer.type_of_doctor], [false, "Bones and joints"]);
  assert.match(answer.reason, /press "Sign in"/);
  const { run, page } = await signedIn();
  const found = await run("find_doctor", { department: "bones" });
  assert.equal(found.hospitals.length, 5);
  assert.match(found.near, /^415001/);
  assert.match(found.say_this, /^For this, people usually see: Bones and joints\. The closest that may fit are .+ km.*\)\. Please call before you go\. If you want a visit there, tell me which hospital, which day and what time of day\.$/);
  assert.match(found.not_known, /Never call one the best/);
  assert.match((await run("find_doctor", { department: "eyes", pin_code: "560001" })).near, /^560001/);
  assert.deepEqual([page.step, page.hospitals.step, page.hospitals.place.pin], ["hospitals", "list", "560001"], "the visitor sees the same list");
  page.hospitals.step = "ask";
  await run("find_doctor", { department: "skin", pin_code: "415001" });
  assert.deepEqual([page.hospitals.step, page.hospitals.place.pin], ["ask", "560001"], "a request that the visitor writes stays as it is");
});

test("the assistant never gets the patient's name, ID or health record", async () => {
  for (const patient of DEMO_PATIENTS) {
    const { run } = await signedIn(patient);
    const text = JSON.stringify(await run("find_doctor", { department: "general" }));
    for (const word of [patient.name, patient.id, patient.id.replaceAll("-", ""), patient.blood_group, ...[patient.allergies, patient.conditions].filter((item) => item !== "None")]) {
      assert.ok(!text.includes(`"${word}"`) && (word.length < 4 || !text.includes(word)), `${patient.name}: ${word}`);
    }
  }
});

test("the assistant is told when the patient is a child", async () => {
  const { run } = await signedIn(DEMO_PATIENTS.at(-1));
  assert.equal((await run("find_doctor", { department: "general" })).type_of_doctor, (await run("find_doctor", { department: "child" })).type_of_doctor, "general becomes the children's doctor");
  assert.match((await run("find_doctor", { department: "skin" })).child, /children's doctor/);
  assert.equal((await run("find_doctor", { department: "child" })).child, undefined);
});

test("the assistant can send a request only to a hospital from its last list, on a possible day", async () => {
  const { run, page, visit } = await signedIn();
  const args = { hospital: "Dream Hospital", department: "bones", day: "today", part: "morning" };
  assert.match(checkRequest(page, args).reason, /know no hospital/);
  const { hospitals } = await run("find_doctor", { department: "bones" });
  assert.match(checkRequest(page, args).say_this, /"Dream Hospital" is not in the list of hospitals near you\. Do you want /);
  const good = { ...args, hospital: hospitals[0].name };
  assert.match(checkRequest(page, { ...good, day: "2020-01-01" }).reason, /The day must be in the next two weeks/);
  assert.match(checkRequest(page, { department: "bones", hospital: "nearest" }).say_this, /^Which day and what time of day do you want at /);
  assert.match(checkRequest(page, { department: "bones", day: "today", part: "morning" }).say_this, /^Which hospital shall I ask/);
  const tomorrow = new Date(Date.parse(visit.today) + 86_400_000).toISOString().slice(0, 10);
  assert.equal(checkRequest(page, { ...good, day: "tomorrow" }).day, tomorrow);
  page.lastMessage = `Ask ${hospitals[1].name} please`;
  assert.equal(checkRequest(page, good).hospital.name, hospitals[1].name, "the visitor's own words count");
  page.lastMessage = "The closest one, tomorrow morning";
  assert.equal(checkRequest(page, { ...good, hospital: "" }).ok, true);
  page.lastMessage = "";
  assert.equal(visit.requests.length, 0);
  const sent = await run("request_visit", good);
  assert.deepEqual([sent.ok, sent.status, sent.hospital], [true, "waiting for the hospital", hospitals[0].name]);
  assert.match(sent.meaning, /NOT booked/);
  assert.match(sent.say_this, /^Your request is waiting for .+\. It is not booked until the hospital accepts\./);
  assert.deepEqual([page.step, visit.step, visit.place.pin], ["hospitals", "visits", "415001"]);
  assert.match((await run("request_visit", good)).reason, /already asked/);
});

test("long numbers are kept out of the chat, and ordinary questions are not", () => {
  for (const text of ["my id is 00-2026-0107-9199", "2345 6789 0123", "call me on 9822012345"]) assert.ok(holdsLongNumber(text), text);
  for (const text of ["PIN 415001", "fever of 101 for 3 days", "at 10:30 on 28 December 2026"]) assert.ok(!holdsLongNumber(text), text);
});
