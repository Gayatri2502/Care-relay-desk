// When something goes wrong: the site's own report, the check that reads it, and what visitors are told.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { health } from "../server/health.js";
import { panel } from "../server/care/panels.js";
import { checkLive } from "../scripts/check-live.mjs";
import { calendarFile } from "../web/care/js/calendar.js";

const KEY = randomBytes(32).toString("base64");
const report = async (env) => (await health(null, env)).json();
/** Runs quietly, and returns what our own log got. */
async function logged(work) {
  const { error } = console;
  const lines = [];
  console.error = (...words) => lines.push(words.join(" "));
  try { return [await work(), lines.join("\n")]; } finally { console.error = error; }
}

test("the report names each part that is missing or wrong, and never a setting's value", async () => {
  assert.deepEqual(await report({}), { ok: false, parts: { signIn: "missing", records: "browser", assistant: "missing" } });
  assert.equal((await report({ PATIENT_DATA_KEY: "short" })).parts.signIn, "wrong");
  assert.deepEqual(await report({ PATIENT_DATA_KEY: KEY, MODEL_KEY: "secret-model" }), { ok: true, parts: { signIn: "ready", records: "browser", assistant: "set" } });
  const [answer, log] = await logged(() => report({ PATIENT_DATA_KEY: KEY, MODEL_KEY: "secret-model", DATABASE_URL: "postgres://someone:hidden@127.0.0.1:1/none" }));
  assert.deepEqual([answer.ok, answer.parts.records], [false, "unreachable"]);
  assert.doesNotMatch(JSON.stringify(answer) + log, /secret-model|hidden|someone/);
});

test("many questions at once ask the database only once", async () => {
  const env = { DATABASE_URL: "postgres://127.0.0.1:1/none" };
  const [, log] = await logged(() => Promise.all(Array.from({ length: 20 }, () => report(env))));
  assert.equal(log.split("\n").length, 1);
});

test("a visitor of a site without its key reads plain words, and the log names the setting", async () => {
  const request = new Request("https://care.test/api/care/patient", { method: "POST", headers: { host: "care.test", origin: "https://care.test" }, body: '{"do":"look"}' });
  const [answer, log] = await logged(() => panel("patient")(request, {}));
  assert.equal(answer.status, 503);
  const words = await answer.text();
  assert.match(words, /not fully switched on yet.*dial 112/);
  assert.doesNotMatch(words, /[A-Z]+_[A-Z]+/);
  assert.match(log, /PATIENT_DATA_KEY is missing/);
});

const CARE = "https://care.test/";
const CLINIC = "https://clinic.test/";
const site = (changes = {}) => {
  const pages = {
    [CARE]: "<html>", [CLINIC]: "<html>", [`${CARE}shared/config.js`]: 'clinic: "https://clinic.test/"', [`${CARE}agent-manifest.json`]: { networks: [{}], allowed_peers: ["https://clinic.test"] },
    [`${CLINIC}data/availability.json`]: [{}], [`${CARE}api/health`]: { parts: { signIn: "ready", records: "database", assistant: "set" } }, [`${CLINIC}api/health`]: { parts: { assistant: "set" } }, ...changes,
  };
  return async (address) => {
    const body = pages[address];
    if (body instanceof Error) throw body;
    return body ? new Response(typeof body === "string" ? body : JSON.stringify(body)) : new Response("", { status: 404 });
  };
};
const problems = async (changes) => (await checkLive([CARE, CLINIC], site(changes))).filter((item) => !item.ok).map((item) => item.todo).join("\n");

test("the live check says what to do for each problem of the handover", async () => {
  assert.equal(await problems(), "");
  assert.match(await problems({ [`${CARE}api/health`]: { parts: { signIn: "missing", records: "unreachable", assistant: "missing" } } }), /PATIENT_DATA_KEY is missing[^]*database did not answer[^]*AI key is missing/);
  assert.match(await problems({ [`${CLINIC}data/availability.json`]: null }), /clinics aren't answering/);
  assert.match(await problems({ [`${CARE}agent-manifest.json`]: { networks: [{}], allowed_peers: ["https://old.test"] } }), /CLINIC_URL in the care project must be https:\/\/clinic\.test\//);
  assert.match(await problems({ [CLINIC]: new TypeError("offline") }), /does not open/);
});

test("the calendar file: right times, two reminders, safe text and short lines", () => {
  const start = Date.parse("2027-01-05T10:30:00+05:30");
  const text = calendarFile({ id: "b-1", turn: 2, now: start - 86_400_000, start, minutes: 20, leaveBy: start - 25 * 60_000, name: "Clinic; One, Two\nEND:VEVENT", area: "मुख्य रस्ता ".repeat(8) });
  assert.match(text, /\r\nDTSTART:20270105T050000Z\r\nDTEND:20270105T052000Z\r\n/);
  assert.match(text, /UID:b-1@care-relay-demo\r\nSEQUENCE:2/);
  assert.deepEqual([...text.matchAll(/TRIGGER:(\S+)/g)].map(([, value]) => value), ["-PT1440M", "-PT35M"]);
  assert.equal(text.match(/^END:VEVENT/gm).length, 1, "a name cannot add lines of its own");
  assert.ok(text.includes("Clinic\\; One\\, Two\\nEND:VEVENT"));
  for (const line of text.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75, line);
  assert.ok(text.replaceAll("\r\n ", "").includes("मुख्य रस्ता ".repeat(8)));
});
