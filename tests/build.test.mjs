// What Vercel publishes: the build with addresses, the headers and the two functions.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { CENTRES } from "../server/scans/centres.js";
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

test("each scan centre gets a site with its own name, and no address of another site", () => {
  const run = build({ SCAN_CENTRE: "kettle" }); // A centre's own project knows no other address.
  assert.equal(run.status, 0, run.stderr);
  for (const [id, { name }] of Object.entries(CENTRES)) {
    assert.equal(json(`dist/scans-${id}/agent-manifest.json`).brand, name);
    assert.ok(read(`dist/scans-${id}/index.html`).includes(`data-centre="${id}"`));
    for (const file of readdirSync(`${root}dist/scans-${id}`, { recursive: true }).filter((one) => /\.(js|json|html|hocon)$/.test(one) && !one.startsWith("runtime"))) {
      const text = read(`dist/scans-${id}/${file}`);
      assert.ok(!/Demo Scan Centre|demo-centre-id|(care|clinic)\.example/.test(text), `${id}/${file}`);
      for (const other of Object.values(CENTRES)) if (other.name !== name) assert.ok(!text.includes(other.name), `${id}/${file}`);
    }
  }
  const river = read("kit/centre.example.json"); // A new centre from the join kit.
  assert.equal(build({ SCAN_CENTRE: river }).status, 0);
  assert.equal(json("dist/scans-river/scan_times_river.network.json").tools[0].name, "scan_desk");
  assert.match(read("dist/scans-river/index.html"), /data-centre="river" style="--accent: #7a2e5d/);
  assert.match(build({ SCAN_CENTRE: river.replace("#7a2e5d", "#ffee00") }).stderr, /colour must be a dark colour/);
  assert.match(build({ ...ADDRESSES, SCAN_CENTRE: "oak" }).stderr, /SCAN_CENTRE must be one of/);
});

/** What Vercel adds to an address. Rules further down win. */
const headersOf = (rules, address) => {
  const { pathname, searchParams } = new URL(address, "https://care.test");
  const fits = (rule) => new RegExp(`^${rule.source}$`).test(pathname) && (rule.has ?? []).every(({ type, key }) => type === "query" && searchParams.has(key));
  return Object.assign({}, ...rules.filter(fits).map((rule) => Object.fromEntries(rule.headers.map((h) => [h.key, h.value]))));
};

test("every page names all its scripts, under addresses that change with each release", () => {
  assert.equal(build(ADDRESSES).status, 0);
  const pages = ["care/index.html", "care/partner.html", "care/hq.html", "care/demo.html", "care/results.html", "care/lights-out.html", "clinic/index.html", "clinic/find.html", "clinic/book.html", "scans-pine/index.html", "scans-harbour/lights-out.html"];
  for (const name of pages) {
    const folder = `dist/${name.split("/")[0]}/`;
    const html = read(`dist/${name}`);
    const early = new Set([...html.matchAll(/<link rel="modulepreload" href="([^"]+)"/g)].map(([, href]) => href));
    assert.ok(early.size > 5, name);
    // Follows every static import, as a browser does, and finds each file in the page's own list.
    const queue = [...html.matchAll(/<script type="module" src="([^"]+)"/g)].map(([, src]) => src);
    const seen = new Set();
    while (queue.length) {
      const address = queue.pop();
      if (seen.has(address)) continue;
      seen.add(address);
      assert.ok(early.has(address), `${name} does not name ${address}`);
      const body = read(folder + address.split("?")[0]);
      for (const [, next] of body.matchAll(/^(?:import|export)\b[^"]*"(\.[^"]+\.js(?:\?[^"]*)?)";/gm)) queue.push(new URL(next, `https://care.test/${address}`).href.slice("https://care.test/".length));
    }
    assert.equal(seen.size, early.size, name);
    // One file must not have two addresses, or the page would hold two copies of its state.
    assert.equal(new Set([...seen].map((address) => address.split("?")[0])).size, seen.size, name);
  }
});

test("a browser keeps versioned files, and asks again for pages, data and the runtime's files", () => {
  const { headers: rules, regions } = json("vercel.json");
  assert.deepEqual(regions, ["sin1"], "next to the database");
  const cache = (address) => headersOf(rules, address)["Cache-Control"];
  for (const address of ["/js/main.js?v=1", "/shared/glass.css?v=1", "/shared/fonts/inter-latin-wght-normal.woff2"]) assert.match(cache(address), /max-age=31536000, immutable/, address);
  for (const address of ["/js/main.js", "/site-actions.js", "/index.html?v=1", "/data/clinics.json?v=1", "/runtime/index.js"]) assert.equal(cache(address), undefined, address);
  for (const address of ["/hq.html", "/partner.html?v=1", "/demo.html", "/results.html", "/lights-out.html"]) assert.equal(cache(address), "no-store", address);
});

test("other sites can read the public files, but not the model address", () => {
  const rules = json("vercel.json").headers;
  const headers = (path) => headersOf(rules, path);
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
