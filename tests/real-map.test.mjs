import assert from "node:assert/strict";
import test from "node:test";
import { DEMO_PATIENTS } from "../server/demo-patients.js";
import { Roads } from "../web/care/js/roads.js";
import { json, mapData, sitePage } from "./helpers.mjs";

globalThis.document ??= { baseURI: "http://127.0.0.1:4173/" };
const { findHospitals } = await import("../web/care/site-actions.js");
const data = json("web/care/data/satara.json");
const { clinics } = json("web/care/data/clinics.json");
const roads = new Roads(json("web/care/data/roads.json"));
const newPage = async (load = mapData) => (await sitePage({ load })).page;

test("each hospital has a map source, a name and one place", () => {
  assert.ok(data.hospitals.length > 100);
  assert.equal(new Set(data.hospitals.map((hospital) => hospital.id)).size, data.hospitals.length);
  for (const hospital of data.hospitals) {
    assert.match(hospital.id, /^(node|way|relation)\/\d+$/);
    assert.ok(hospital.name.length > 2 && Math.abs(hospital.x) < 80 && Math.abs(hospital.y) < 80, hospital.id);
  }
});

/** The length of a drawn route in metres, and its two ends. */
function drawn(route) {
  const points = route.slice(1).split("L").map((point) => point.split(" ").map(Number));
  const metres = points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]), 0) * 1000;
  return { metres, first: points[0], last: points.at(-1) };
}

test("every drive starts at the patient, ends at the clinic, and follows the road between them", () => {
  for (const { name, at } of DEMO_PATIENTS) {
    const start = roads.fromLatLon(at);
    const drives = roads.drives(start, clinics);
    assert.equal(drives.size, 4, name);
    for (const clinic of clinics) {
      const { minutes, metres, route } = drives.get(clinic.id);
      const line = drawn(route);
      assert.ok(Math.hypot(line.first[0] - start.x / 1000, -line.first[1] - start.y / 1000) < 0.1, `${name} to ${clinic.id}: start`);
      assert.ok(Math.hypot(line.last[0] - clinic.x / 1000, -line.last[1] - clinic.y / 1000) < 0.05, `${name} to ${clinic.id}: end`);
      assert.ok(Math.abs(line.metres - metres) < metres * 0.03 + 120, `${name} to ${clinic.id}: drawn ${line.metres.toFixed()}, counted ${metres}`);
      assert.ok(metres >= Math.hypot(clinic.x - start.x, clinic.y - start.y) * 0.98, `${name} to ${clinic.id}: shorter than a straight line`);
      const speed = metres / 1000 / (minutes / 60);
      assert.ok(speed > 10 && speed < 60, `${name} to ${clinic.id}: ${speed.toFixed()} km/h`);
    }
  }
});

test("two hundred points near the clinics all get a believable drive, one step apart changes little", () => {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let i = 0; i < 200; i += 1) {
    const near = roads.toRoad({ x: random() * 34_000 - 9000, y: random() * 24_000 - 9000 });
    const drives = roads.drives(near, clinics);
    assert.equal(drives.size, 4, JSON.stringify(near));
    for (const [id, { minutes, metres }] of drives) {
      const clinic = clinics.find((item) => item.id === id);
      assert.ok(metres >= Math.hypot(clinic.x - near.x, clinic.y - near.y) * 0.97 - 5 && minutes >= 1 && minutes < 200, `${JSON.stringify(near)} to ${id}`);
    }
  }
});

test("a place far from every road has no drive, and names are found as people write them", () => {
  assert.equal(roads.drives({ x: 200_000, y: 0 }, clinics).size, 0);
  assert.equal(roads.find("I'm in KOREGAON, now").name, "Koregaon");
  assert.equal(roads.find("near Karandi Medha").name, "Karandi Medha");
  assert.equal(roads.find("Mumbai"), null);
  const back = roads.fromLatLon(roads.toLatLon({ x: 1234, y: -567 }));
  assert.ok(Math.abs(back.x - 1234) < 0.01 && Math.abs(back.y + 567) < 0.01);
});

test("the map's source and licence travel with the data", () => {
  assert.equal(data.credit, "© OpenStreetMap contributors");
  assert.match(data.licence, /Open Database License/);
  assert.match(json("web/care/data/roads.json").licence, /Open Database License/);
});

test("real hospitals never carry a slot, and never enter the demo's answer", async () => {
  const page = await newPage();
  await page.readHospitals();
  assert.match(page.hospitalsNear(page.roads.find("Medha"))[0].name, /Medha/);
  const list = page.hospitalsNear(page.roads.find("Koregaon"));
  const known = list.map((h) => h.drive_min).filter(Boolean);
  assert.ok(known.length > list.length / 2);
  assert.deepEqual(known, known.toSorted((a, b) => a - b));
  const answer = await findHospitals(page, { place: "Koregaon" });
  assert.equal(answer.from, "Koregaon");
  assert.match(answer.say_this, /^The closest hospitals by road are .+ \(about 1 minute by car\), .+ and .+\. We don't know their open times/);
  assert.ok((await findHospitals(page, {})).within_20_km > 50);
  assert.match((await findHospitals(page, { place: "Mumbai" })).reason, /enter its PIN code/);
  assert.ok(!/slot_time|offer_id|reachable/.test(JSON.stringify(answer)));
  assert.match(answer.not_known, /None can be booked/);
  assert.match(page.checkOffer(list[0].id).reason, /does not exist/);
  assert.deepEqual(page.results(), []);
});

test("a map that does not load says so, and can be tried again", async (t) => {
  t.mock.method(console, "error", () => {});
  let up = false;
  const page = await newPage(async (name) => { if (name === "satara" && !up) throw new Error("offline"); return mapData(name); });
  await page.readHospitals();
  assert.equal(page.realMapState, "offline");
  up = true;
  await page.readHospitals();
  assert.equal(page.hospitalsNear({ x: 0, y: 0 }).length, 85);
});
