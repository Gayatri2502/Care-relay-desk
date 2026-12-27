// What Vercel publishes: the build with addresses, the headers and the two functions.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { json, read } from "./helpers.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const build = (env) => spawnSync(process.execPath, ["scripts/build.mjs"], {
  cwd: root, encoding: "utf8", env: { PATH: process.env.PATH, VERCEL: "1", ...env },
});
const ADDRESSES = { CARE_URL: "https://care.test/", CLINIC_URL: "https://clinic.test/" };

test("the build puts the environment's addresses into every file", () => {
  const run = build({ ...ADDRESSES, BOOKING_API_URL: "https://service.test/" });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(json("dist/care/agent-manifest.json").allowed_peers, ["https://clinic.test"]);
  assert.ok(json("dist/care/care20.network.json").tools.some((tool) => tool.tools?.includes("https://clinic.test/clinic_slots")));
  assert.match(read("dist/clinic/shared/config.js"), /BOOKING_API = "https:\/\/service\.test\/"/);
  for (const site of ["care", "clinic"]) {
    for (const file of readdirSync(`${root}dist/${site}`, { recursive: true }).filter((name) => /\.(js|json|html)$/.test(name) && !name.startsWith("runtime"))) {
      assert.ok(!/https:\/\/(care|clinic)\.example/.test(readFileSync(`${root}dist/${site}/${file}`, "utf8")), `${site}/${file}`);
    }
  }
});

test("a missing or wrong address stops the build, so no dead link is published", () => {
  assert.match(build({ CARE_URL: "https://care.test/" }).stderr, /CLINIC_URL must be an https address/);
  assert.match(build({ ...ADDRESSES, CARE_URL: "http://care.test/" }).stderr, /CARE_URL must be/);
  assert.match(build({ ...ADDRESSES, BOOKING_API_URL: "service.test" }).stderr, /BOOKING_API_URL must be/);
});

test("other sites can read the public files, but not the model address", () => {
  const rules = json("vercel.json").headers;
  const headers = (path) => Object.assign({}, ...rules.filter((rule) => new RegExp(`^${rule.source}$`).test(path)).map((rule) => Object.fromEntries(rule.headers.map((h) => [h.key, h.value]))));
  for (const path of ["/agent-manifest.json", "/care20.network.json", "/links.json", "/.well-known/nsdeploy.json"]) {
    assert.equal(headers(path)["Access-Control-Allow-Origin"], "*", path);
  }
  assert.equal(headers("/api/chat/completions")["Access-Control-Allow-Origin"], undefined);
  assert.match(headers("/index.html")["Content-Security-Policy"], /script-src 'self'; /);
  assert.equal(headers("/bridge/action-bridge.html")["X-Frame-Options"], undefined, "partners load this page in a frame");
});

test("the files in api/ export the methods that Vercel calls", async () => {
  assert.equal(typeof (await import("../api/chat/completions.js")).POST, "function");
  assert.equal(typeof (await import("../api/models.js")).GET, "function");
});

test("the official runtime is the published copy, unchanged", () => {
  const names = (folder) => readdirSync(root + folder, { recursive: true }).filter((name) => /\.\w+$/.test(name)).sort();
  build(ADDRESSES);
  assert.deepEqual(names("dist/care/runtime"), names("vendor/agentify-website/runtime"));
  for (const name of names("dist/care/runtime")) {
    assert.ok(readFileSync(`${root}dist/care/runtime/${name}`).equals(readFileSync(`${root}vendor/agentify-website/runtime/${name}`)), name);
  }
});
