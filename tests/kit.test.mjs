// The join kit: a centre that is not one of ours gets a site, passes the check and is asked like the others.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { checkCentre } from "../kit/check-centre.mjs";
import { fillAddresses, fillCentre, networkOf, readMore } from "../scripts/addresses.mjs";
import { moreCentres, scanUrls } from "../server/care/centres.js";
import { CENTRES, centreFrom, problemsOf } from "../server/scans/centres.js";
import { scans } from "../server/scans/desk.js";

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const EXAMPLE = read("kit/centre.example.json");
const NOW = Date.parse("2026-12-28T09:00:00+05:30");
const SCAN_KEY = Buffer.alloc(32, "a scan key for tests").toString("base64");
const RIVER = { id: "river", name: "River Stone Imaging", url: "https://river.test" };

/** One centre's site, as the internet sees it. "change" can break an answer. */
const site = (setting, change = (body) => body) => async (address, init) => {
  const { pathname } = new URL(address);
  const { id, centre } = centreFrom(setting);
  if (pathname === `/${networkOf(id)}.network.json`) return new Response(fillCentre(read("web/scans/scan_times.network.json"), id, centre), { headers: { "Access-Control-Allow-Origin": "*" } });
  const response = await scans(new Request(address, init), { SCAN_CENTRE: setting, SCAN_KEY }, NOW);
  return response.ok ? Response.json(change(await response.json(), init), { headers: response.headers }) : response;
};
const failed = async (send) => (await checkCentre("https://any.test", { send, now: () => NOW })).filter((item) => !item.ok).map((item) => item.name);

test("our three centres and the kit's example pass the check", async () => {
  for (const setting of [...Object.keys(CENTRES), EXAMPLE]) assert.deepEqual(await failed(site(setting)), [], setting);
});

test("the check finds a centre that promises too much", async () => {
  const says = (change) => failed(site("kettle", change));
  assert.equal((await says((body) => ({ ...body, centre: { ...body.centre, fee: "cheap" } }))).length, 1, "without its facts nothing else can be checked");
  assert.ok((await says((body, init) => (init?.body?.includes('"keep"') ? { ...body, answer: { times: body.answer.times.map((item) => ({ at: item.at, ok: true, id: "x", until: NOW + 60_000 })) } } : body))).length >= 2);
  assert.deepEqual(await says((body, init) => (init?.body?.includes('"pass"') ? { ...body, priority: { places: 5, times: [] } } : body)), ["Nobody gets extra times with a pass that the help ledger did not sign"]);
  assert.equal((await failed(async () => { throw new TypeError("fetch failed"); })).length, 1);
});

test("wrong settings are named one by one, and never become a centre", () => {
  const example = JSON.parse(EXAMPLE);
  assert.deepEqual(problemsOf(example), []);
  const wrong = { ...example, id: "pine", colour: "#ffee00", opens: "7", name: '"><script>' };
  assert.deepEqual(problemsOf(wrong).map((item) => item.split(" ")[0]), ["id", "name", "colour", "opens"]);
  for (const text of [JSON.stringify(wrong), "{", "null", "oak", "constructor", undefined]) assert.equal(centreFrom(text), null, text);
  assert.equal(centreFrom(JSON.stringify({ ...example, secret: 1 })).centre.secret, undefined);
});

test("a centre that joined is asked by the server, and our agent knows it", () => {
  const env = { SCAN_URLS: "https://a.test, https://b.test, https://c.test", MORE_CENTRES: JSON.stringify([RIVER]) };
  assert.deepEqual(scanUrls(env), ["https://a.test", "https://b.test", "https://c.test", "https://river.test"]);
  const addresses = { care: "https://care.test", clinic: "https://clinic.test", scans: ["https://a.test", "https://b.test", "https://c.test"], more: readMore(env) };
  const fill = (name) => fillAddresses(read(name), name, addresses);
  const network = JSON.parse(fill("web/care/rescue/rescue_desk.network.json"));
  const [desk] = network.tools;
  assert.equal(network.link_labels["https://river.test/scan_times_river"], RIVER.name);
  assert.ok(desk.tools.includes("https://river.test/scan_times_river") && desk.tools.includes("https://c.test/scan_times_harbour"));
  assert.ok(desk.allow.from_downstream.sly_data.includes("group_offer_river"));
  assert.match(desk.instructions, /scan_times_river is River Stone Imaging/);
  assert.deepEqual(JSON.parse(fill("web/care/rescue/agent-manifest.json")).allowed_peers, [...addresses.scans, "https://river.test"]);
  assert.match(fill("web/care/js/rescue-desk.js"), /"group_offer_harbour", "group_offer_river"\]/);
  assert.equal(fillAddresses(read("web/care/js/rescue-desk.js"), "x.js", { ...addresses, more: [] }), read("web/care/js/rescue-desk.js"));
});

test("a wrong list of more centres stops the build, and the server leaves it out", () => {
  for (const text of ["{", JSON.stringify([RIVER, RIVER]), JSON.stringify([{ ...RIVER, id: "pine" }]), JSON.stringify([{ ...RIVER, url: "river" }]), JSON.stringify([{ ...RIVER, name: '"' }])]) assert.throws(() => readMore({ MORE_CENTRES: text }), /kit\/README/, text);
  assert.deepEqual(moreCentres({ MORE_CENTRES: "{" }), []);
  assert.deepEqual(moreCentres({}), []);
});
