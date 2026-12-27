// The care demo in PostgreSQL: several devices, people who press at the same moment, and what is
// stored. Runs when TEST_DATABASE_URL is set. All other panel tests run on it too, in a process
// of their own: CARE_STORE=database.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { DEMO_PASSWORD } from "../server/care/accounts.js";
import { DATABASE_URL, ENV, browser, inDatabase } from "./care-server.mjs";

const skip = !DATABASE_URL ? "TEST_DATABASE_URL is not set" : inDatabase && "it already runs";
const env = { ...ENV, DATABASE_URL };
const MINUTE = 60_000;
const NOON = Date.parse("2026-12-28T12:00:00+05:30");
const device = () => browser({ now: NOON, env });
const person = (name) => ({ name, age: "30", user: `${name.toLowerCase()}-${randomUUID().slice(0, 8)}`, password: randomUUID() });
const pool = DATABASE_URL && new pg.Pool({ connectionString: DATABASE_URL });
after(() => pool && pool.end());

test("every panel test also passes on PostgreSQL", { skip }, () => {
  const run = spawnSync(process.execPath, ["--test", "tests/panels.test.mjs", "tests/care-visit.test.mjs"], {
    cwd: fileURLToPath(new URL("../", import.meta.url)), encoding: "utf8", env: { ...process.env, CARE_STORE: "database", NODE_TEST_CONTEXT: "" },
  });
  assert.equal(run.status, 0, run.stdout.split("\n").filter((line) => /^not ok|error:/.test(line)).join("\n"));
});

test("each visitor has a demo of their own, and a code opens the same one on another device", { skip }, async () => {
  const [phone, laptop, stranger] = [device(), device(), device()];
  const asha = await phone.signedIn("patient", "asha-demo", DEMO_PASSWORD.patient);
  assert.match(asha.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const hill = laptop.network("partner");
  assert.equal((await hill.do("openDemo", { code: "AAAA-AAAA-AAAA" })).field, "code");
  assert.equal((await hill.do("openDemo", { code: asha.code.toLowerCase().replaceAll("-", " ") })).ok, true);
  assert.equal(hill.session, null, "the code opens no account");
  await hill.do("signIn", { user: "lantern-hill-hospital", password: DEMO_PASSWORD.partner });
  const [slotStart] = asha.timesOf("p03", { from: NOON + 60 * MINUTE });
  const { id } = await asha.do("request", { providerId: "p03", service: "general", slotStart, travelMin: 10 });
  await hill.look();
  assert.equal(hill.booking(id).status, "requested", "the laptop sees what the phone asked for");
  await hill.do("answer", { id, answer: "accepted" });
  await asha.look();
  assert.equal(asha.booking(id).status, "accepted", "and the phone sees the answer");
  const other = await stranger.signedIn("partner", "lantern-hill-hospital", DEMO_PASSWORD.partner);
  assert.equal(other.booking(id), null, "another visitor's demo is not touched");
});

test("five people press twice at the same moment for one time: one gets it, and nobody else is told that they did", { skip }, async () => {
  const first = device().network("patient");
  await first.look();
  const people = await Promise.all(Array.from({ length: 5 }, async (_, i) => {
    const network = device().network("patient");
    await network.do("openDemo", { code: first.code });
    assert.equal((await network.do("register", person(`Person${i}`))).ok, true);
    return network;
  }));
  await people[0].look();
  const [slotStart] = people[0].timesOf("p04", { from: NOON + 90 * MINUTE });
  const answers = await Promise.all(people.flatMap((network) => [network, network]).map((network) => network.do("request", { providerId: "p04", service: "general", slotStart, travelMin: 10 })));
  assert.equal(answers.filter((answer) => answer.ok).length, 1);
  for (const answer of answers.filter((item) => !item.ok)) assert.match(answer.reason, /just been taken|already a visit at that time/);
  await first.look();
  assert.equal(first.state.bookings.filter((item) => item.providerId === "p04" && item.slotStart === slotStart).length, 1);
});

test("changes of different people at the same moment are all kept", { skip }, async () => {
  const one = device();
  const [hill, kite, hq] = [await one.signedIn("partner", "lantern-hill-hospital", DEMO_PASSWORD.partner), await device(), await one.signedIn("hq", "hq", DEMO_PASSWORD.hq)];
  const blue = kite.network("partner");
  await blue.do("openDemo", { code: hq.code });
  await blue.do("signIn", { user: "blue-kite-clinic", password: DEMO_PASSWORD.partner });
  const answers = await Promise.all([hill.do("setAvailable", { available: false }), blue.do("setAvailable", { available: false }), hq.do("setStage", { id: "p11", stage: "live" })]);
  assert.ok(answers.every((answer) => answer.ok));
  await hq.look();
  assert.deepEqual([hq.provider("p03").available, hq.provider("p02").available, hq.provider("p11").stage], [false, false, "live"]);
});

test("the database holds nothing that can be read, and neither the code nor its fingerprint is in the open", { skip }, async () => {
  const one = device();
  const patient = one.network("patient");
  const me = { ...person("Zubeida"), phone: "9999900000" };
  await patient.do("register", me);
  const { rows } = await pool.query("SELECT encode(mark, 'escape') || encode(state, 'escape') || encode(state, 'hex') AS text FROM care_demos ORDER BY updated_at DESC LIMIT 20");
  assert.ok(rows.length > 0);
  for (const { text } of rows) for (const word of ["Zubeida", me.user, me.phone, "Asha", "Lantern", patient.code, patient.code.replaceAll("-", "")]) assert.ok(!text.includes(word), word);
  assert.equal([...one.kept.values()].some((text) => text.includes("Zubeida") || text.includes(me.phone)), false, "the browser keeps no person either");
});

test("the table is made by the first request, also when several arrive together", { skip }, async () => {
  await pool.query("DROP TABLE IF EXISTS care_demos");
  const devices = await Promise.all([0, 1, 2, 3].map(async () => { const network = device().network("hq"); const answer = await network.look(); return [answer.ok, network.ready]; }));
  assert.deepEqual(devices, [0, 1, 2, 3].map(() => [true, true]));
});
