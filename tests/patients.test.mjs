// Sign-in, visit requests and the hospital desk. The same tests run on the browser's encrypted
// cookie and, when TEST_DATABASE_URL is set, on PostgreSQL.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { DEMO_PATIENTS } from "../server/demo-patients.js";
import { cleanId, desk, patients, today } from "../server/patients.js";
import { Vault } from "../server/vault.js";

const [asha, rohan] = DEMO_PATIENTS;
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const KEY = Buffer.alloc(32, 7).toString("base64");
const STORES = { cookie: {}, ...(DATABASE_URL && { database: { DATABASE_URL, PATIENT_DATA_KEY: KEY } }) };
const START = Date.now();
const HOSPITAL = { id: "n1", name: "City Hospital", phone: "", distance_km: 2.1 };

/** One browser, which keeps its cookies. */
class Browser {
  constructor(env, address = randomBytes(6).toString("hex")) { Object.assign(this, { env, address, jar: new Map(), now: START }); }

  async call(method, action, body, headers = {}) {
    const response = await patients(new Request(`https://care.test/api/patient?do=${action}`, {
      method, headers: { host: "care.test", origin: "https://care.test", "x-real-ip": this.address, cookie: [...this.jar].map((pair) => pair.join("=")).join("; "), ...headers },
      ...(body && { body: JSON.stringify(body) }),
    }), this.env, this.now);
    this.lastCookies = response.headers.getSetCookie();
    for (const cookie of this.lastCookies) {
      const [, name, value] = cookie.match(/^([^=]+)=([^;]*)/);
      if (value) this.jar.set(name, value); else this.jar.delete(name);
    }
    const text = await response.text();
    return { status: response.status, ...(response.ok ? JSON.parse(text) : { reason: text }) };
  }

  /** The hospital desk. In the site, care/panels.js calls it after the desk's own sign-in. */
  async desk(action = "desk", body = {}) {
    const { cookies, ...answer } = await desk(new Request("https://care.test/api/care/partner", { headers: { cookie: [...this.jar].map((pair) => pair.join("=")).join("; ") } }), this.env, action, body);
    for (const cookie of cookies) this.jar.set(...cookie.match(/^([^=]+)=([^;]*)/).slice(1));
    return answer;
  }

  get(action) { return this.call("GET", action); }
  post(action, body = {}) { return this.call("POST", action, body); }
  async signIn(patient) {
    const { demo_code: code } = await this.post("start", { id: patient.id });
    return this.post("verify", { code });
  }
  ask(more = {}) { return this.post("request", { hospital: HOSPITAL, department: "general", day: today(this.now), part: "morning", ...more }); }
}

test("ID numbers: spaces and dashes are fine, and mistakes are named", () => {
  assert.equal(cleanId(" 00 2026-0107 9199 "), "00202601079199");
  assert.throws(() => cleanId("00-2026-0107-9198"), /One of the digits is wrong/);
  assert.throws(() => cleanId("123"), /14 digits/);
  assert.throws(() => cleanId("2345 6789 0123"), /Aadhaar.*don't enter it here/);
  assert.equal(new Set(DEMO_PATIENTS.map((item) => cleanId(item.id))).size, 10);
});

test("locked text opens only with the right key, in the right place, unchanged", () => {
  const vault = new Vault(KEY);
  const locked = vault.lock({ name: "Asha" }, "patient 1");
  assert.ok(!locked.toString("latin1").includes("Asha"));
  assert.deepEqual(vault.unlock(locked, "patient 1"), { name: "Asha" });
  assert.equal(vault.unlock(locked, "patient 2"), null);
  assert.equal(new Vault(randomBytes(32).toString("base64")).unlock(locked, "patient 1"), null);
  locked[14] ^= 1;
  assert.equal(vault.unlock(locked, "patient 1"), null);
  assert.throws(() => new Vault("short"), /32 bytes/);
});

test("a database without a key is refused, so nothing is ever stored in the open", async () => {
  const answer = await new Browser({ DATABASE_URL: "postgres://127.0.0.1:1/none" }).get("me");
  assert.equal(answer.status, 503);
  assert.match(answer.reason, /PATIENT_DATA_KEY is missing/);
});

for (const [name, env] of Object.entries(STORES)) {
  test(`${name}: all ten demo patients can sign in, and each sees only their own record`, async () => {
    for (const patient of DEMO_PATIENTS) {
      const browser = new Browser(env);
      assert.equal((await browser.get("me")).signed_in, false);
      const me = await browser.signIn(patient);
      assert.equal(me.patient.name, patient.name);
      assert.equal(me.patient.pin, patient.pin);
      assert.deepEqual(me.patient.at, patient.at);
      assert.equal(me.demo_patients.length, 10);
      const { demo_patients: _, ...own } = me; // The list of demo IDs is for everybody.
      assert.ok(!JSON.stringify(own).replaceAll(/[\s-]/g, "").includes(patient.id.replaceAll("-", "")), "the ID number is never sent back");
      assert.equal((await browser.get("me")).patient.name, patient.name);
    }
  });

  test(`${name}: one press opens a demo patient, and another press switches`, async () => {
    const browser = new Browser(env);
    for (const patient of [...DEMO_PATIENTS, asha]) {
      const me = await browser.post("demo", { id: patient.id });
      assert.deepEqual([me.signed_in, me.patient.name], [true, patient.name]);
      assert.equal((await browser.get("me")).patient.name, patient.name);
      for (const cookie of browser.lastCookies) assert.match(cookie, /HttpOnly; SameSite=Strict/);
    }
    await browser.ask({ note: "Knee pain" });
    await browser.post("demo", { id: rohan.id });
    assert.deepEqual((await browser.get("me")).requests, [], "the next patient does not see her visit");
    await browser.post("demo", { id: asha.id });
    assert.equal((await browser.get("me")).requests.length, 1);
    assert.equal((await browser.post("demo", { id: "00-2026-0107-9207" })).status, 403, "an unknown ID opens nobody");
    assert.equal((await browser.post("demo", {})).status, 400);
    assert.equal((await browser.get("me")).patient.name, asha.name);
    assert.equal((await browser.call("POST", "demo", { id: asha.id }, { origin: "https://evil.test" })).status, 403);
  });

  test(`${name}: cookies cannot be read by scripts or sent by other sites`, async () => {
    const browser = new Browser(env);
    await browser.signIn(asha);
    for (const cookie of browser.lastCookies) assert.match(cookie, /^__Host-patient_\w+=.*Path=\/; HttpOnly; SameSite=Strict;.*Secure$/);
    assert.ok(![...browser.jar.values()].join().includes("Asha"));
  });

  test(`${name}: nobody gets in without the right code`, async () => {
    const browser = new Browser(env);
    assert.equal((await browser.post("start", { id: "00-2026-0107-9207" })).status, 404);
    const { demo_code: code } = await browser.post("start", { id: asha.id });
    assert.equal((await browser.get("me")).signed_in, false);
    const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, "0");
    for (let i = 0; i < 5; i += 1) assert.match((await browser.post("verify", { code: wrong })).reason, /not right/);
    assert.match((await browser.post("verify", { code })).reason, /Too many wrong codes/);
    assert.match((await browser.post("verify", { code })).reason, /expired/);
  });

  test(`${name}: a code ends after 5 minutes, and a session after 30 minutes without use`, async () => {
    const browser = new Browser(env);
    const { demo_code: code } = await browser.post("start", { id: asha.id });
    browser.now += 5 * 60_000 + 1;
    assert.match((await browser.post("verify", { code })).reason, /expired/);
    browser.now = START;
    await browser.signIn(asha);
    browser.now += 29 * 60_000;
    assert.equal((await browser.get("me")).signed_in, true);
    browser.now += 29 * 60_000;
    assert.equal((await browser.get("me")).signed_in, true, "use keeps it open");
    browser.now += 31 * 60_000;
    assert.equal((await browser.get("me")).signed_in, false);
    assert.match((await browser.ask()).reason, /session has ended/);
  });

  test(`${name}: signing out ends the session, and a changed cookie is worth nothing`, async () => {
    const browser = new Browser(env);
    await browser.signIn(asha);
    const [cookie, value] = [...browser.jar].find(([key]) => key.includes("session"));
    // Always a different character. A fixed ending is sometimes the cookie's own, and then nothing changed.
    browser.jar.set(cookie, `${value.slice(0, -2)}${value.at(-2) === "A" ? "B" : "A"}${value.at(-1)}`);
    assert.equal((await browser.get("me")).signed_in, false);
    await browser.signIn(asha);
    await browser.post("signout");
    assert.equal((await browser.get("me")).signed_in, false);
  });

  test(`${name}: too many tries from one place are stopped`, async () => {
    const browser = new Browser(env);
    for (let i = 0; i < 20; i += 1) await browser.post("start", { id: "00-2026-0107-9207" });
    assert.equal((await browser.post("start", { id: rohan.id })).status, 429);
  });

  test(`${name}: another site cannot use the address`, async () => {
    assert.equal((await new Browser(env).call("POST", "start", { id: asha.id }, { origin: "https://evil.test" })).status, 403);
    for (const action of ["everything", "desk"]) assert.equal((await new Browser(env).get(action)).status, 404);
    assert.equal((await new Browser(env).post("answer", { id: "x" })).status, 404, "the patient's address has no hospital desk");
  });

  test(`${name}: a request waits until the hospital desk answers`, async () => {
    const browser = new Browser(env);
    assert.match((await browser.ask()).reason, /sign in/);
    await browser.signIn(asha);
    const { request } = await browser.ask({ note: "Knee pain" });
    assert.equal(request.status, "waiting");
    const [seen] = (await browser.desk()).requests;
    assert.deepEqual([seen.patient_name, seen.note, seen.status], ["Asha Patil", "Knee pain", "waiting"]);
    assert.match((await browser.desk("answer", { id: request.id, answer: "booked", time: "25:00" })).reason, /choose a time/);
    await browser.desk("answer", { id: request.id, answer: "booked", time: "10:30" });
    const [mine] = (await browser.get("me")).requests;
    assert.deepEqual([mine.status, mine.time], ["booked", "10:30"]);
    assert.equal((await browser.desk("answer", { id: request.id, answer: "declined" })).ok, false, "an answer is final");
    await browser.post("withdraw", { id: request.id });
    assert.equal((await browser.get("me")).requests[0].status, "withdrawn");
    assert.equal((await browser.post("withdraw", { id: request.id })).status, 409);
  });

  test(`${name}: a bad request is refused with a reason`, async () => {
    const browser = new Browser(env);
    await browser.signIn(asha);
    assert.match((await browser.ask({ hospital: { id: "x", name: "y" } })).reason, /choose a hospital/);
    assert.match((await browser.ask({ department: "magic" })).reason, /type of doctor/);
    assert.match((await browser.ask({ day: "2020-01-01" })).reason, /next two weeks/);
    assert.match((await browser.ask({ day: today(START + 15 * 86_400_000) })).reason, /next two weeks/);
    assert.match((await browser.ask({ note: "x".repeat(201) })).reason, /too long/);
    await browser.ask();
    assert.match((await browser.ask()).reason, /already asked/);
    for (let i = 2; i <= 6; i += 1) assert.equal((await browser.ask({ hospital: { ...HOSPITAL, id: `n${i}` } })).status, 200);
    assert.match((await browser.ask({ hospital: { ...HOSPITAL, id: "n7" } })).reason, /six open requests/);
    if (name === "cookie") assert.ok([...browser.jar].every((pair) => pair.join("=").length < 4000), "it fits in a cookie");
  });

  test(`${name}: two patients, or two browsers, never see each other's visits`, async () => {
    const [one, two] = [new Browser(env), new Browser(env)];
    await one.signIn(asha);
    const { request } = await one.ask();
    await two.signIn(asha);
    assert.deepEqual((await two.get("me")).requests, [], "the same demo patient in another browser");
    assert.deepEqual((await two.desk()).requests, []);
    assert.equal((await two.post("withdraw", { id: request.id })).status, 409);
    assert.equal((await two.desk("answer", { id: request.id, answer: "declined" })).ok, false);
    await one.post("signout");
    await one.signIn(rohan);
    assert.deepEqual((await one.get("me")).requests, [], "another patient in the same browser");
    await one.post("signout");
    await one.signIn(asha);
    assert.equal((await one.get("me")).requests.length, 1, "her visit is still there");
  });
}

test("database: a patient who is not a demo patient never opens without a code", { skip: !DATABASE_URL && "TEST_DATABASE_URL is not set" }, async () => {
  const browser = new Browser(STORES.database);
  await browser.get("me");
  const { default: pg } = await import("pg");
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const vault = new Vault(KEY);
  const mark = vault.fingerprint("id", "00202601079207");
  await db.query("INSERT INTO patients (id_mark, record, demo) VALUES ($1, $2, false) ON CONFLICT DO NOTHING", [mark, vault.lock({ name: "Test Person", born: 1990, pin: "415001", phone_ends: "00" }, `patient ${mark.toString("hex")}`)]);
  assert.equal((await browser.post("demo", { id: "00-2026-0107-9207" })).status, 403);
  assert.equal((await browser.get("me")).signed_in, false);
  await db.query("DELETE FROM patients WHERE id_mark = $1", [mark]);
  await db.end();
});

test("database: nothing readable is stored, and the access log cannot be changed", { skip: !DATABASE_URL && "TEST_DATABASE_URL is not set" }, async () => {
  const browser = new Browser(STORES.database);
  await browser.signIn(asha);
  await browser.ask({ note: "Secret knee" });
  const { default: pg } = await import("pg");
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  let everything = "";
  for (const table of ["patients", "sign_ins", "visit_requests", "attempts", "access_log"]) {
    const { rows } = await db.query(`SELECT * FROM ${table}`);
    everything += JSON.stringify(rows.map((row) => Object.values(row).map((value) => (Buffer.isBuffer(value) ? value.toString("latin1") : value))));
  }
  for (const word of ["Asha", "Patil", "415001", "Shelar", "17.68898", "Secret", "City Hospital", "00202601079199", "00-2026-0107-9199"]) assert.ok(!everything.includes(word), word);
  assert.ok(everything.includes("asked for a visit"));
  await assert.rejects(db.query("DELETE FROM access_log"), /cannot be changed/);
  await assert.rejects(db.query("UPDATE access_log SET action = 'x'"), /cannot be changed/);
  await db.end();
});

test.after(() => setTimeout(() => process.exit(), 100).unref());
