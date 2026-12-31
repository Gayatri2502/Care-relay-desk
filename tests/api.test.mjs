// Vercel calls the files in api/ with a request and a context. The context once took the place
// of our settings there, so a key that was set in Vercel looked missing.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdirSync } from "node:fs";
import test from "node:test";

const SITE = "https://care.example";
const files = readdirSync(new URL("../api/", import.meta.url), { recursive: true }).filter((name) => name.endsWith(".js"));
const load = (name) => import(new URL(`../api/${name}`, import.meta.url));
const context = { waitUntil() {}, get PATIENT_DATA_KEY() { throw new Error("read the settings from the context"); }, get SCAN_CENTRE() { throw new Error("read the settings from the context"); }, get MODEL_KEY() { throw new Error("read the settings from the context"); } };
const post = (path, body) => new Request(`${SITE}${path}`, { method: "POST", headers: { origin: SITE, host: "care.example" }, body: JSON.stringify(body) });

test("every address reads its settings from the server, also when Vercel passes a context", async (t) => {
  const before = { ...process.env };
  t.after(() => { process.env = before; });
  Object.assign(process.env, { PATIENT_DATA_KEY: randomBytes(32).toString("base64"), MODEL_KEY: "test" });
  // Vercel runs the tests with the project's settings. No test may reach the real database.
  for (const name of Object.keys(process.env)) if (name.endsWith("DATABASE_URL")) delete process.env[name];

  assert.equal(files.length, 10, "a new file needs a line below");
  delete process.env.SCAN_CENTRE;
  assert.equal((await (await load("copies.js")).POST(post("/api/copies", {}), context)).status, 404, "this server is no scan centre");
  assert.equal((await (await load("models.js")).GET(new Request(`${SITE}/api/models`), context)).status, 200);
  assert.equal((await (await load("patient.js")).GET(new Request(`${SITE}/api/patient?do=me`), context)).status, 200);
  assert.equal((await (await load("chat/completions.js")).POST(post("/api/chat/completions", {}), context)).status, 400, "a wrong question, not a missing key");
  process.env.SCAN_CENTRE = "pine";
  assert.equal((await (await load("scans.js")).GET(new Request(`${SITE}/api/scans`), context)).status, 200);
  for (const role of ["patient", "partner", "hq"]) {
    const response = await (await load(`care/${role}.js`)).POST(post(`/api/care/${role}`, { do: "look" }), context);
    assert.equal(response.status, 200, role);
    assert.ok((await response.json()).records, role);
  }
  assert.equal((await (await load("care/tour.js")).POST(post("/api/care/tour", { do: "start" }), context)).status, 200);
  assert.equal((await (await load("care/ledger.js")).GET(new Request(`${SITE}/api/care/ledger`), context)).status, 200);
});
