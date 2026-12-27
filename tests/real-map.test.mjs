import assert from "node:assert/strict";
import test from "node:test";
import { json } from "./helpers.mjs";

globalThis.document ??= { baseURI: "http://127.0.0.1:4173/" };
const { Page } = await import("../web/care/js/page.js");
const { findHospitals } = await import("../web/care/site-actions.js");
const data = json("web/care/data/satara.json");
const newPage = () => new Page(json("web/care/data/clinics.json"), { home: "", host: "" }, async () => data);

test("each real hospital has a map source, a name and a believable distance", () => {
  assert.ok(data.hospitals.length > 100);
  assert.equal(new Set(data.hospitals.map((hospital) => hospital.id)).size, data.hospitals.length);
  for (const hospital of data.hospitals) {
    assert.match(hospital.id, /^(node|way|relation)\/\d+$/);
    assert.ok(hospital.name.length > 2, hospital.id);
    for (const [place, from] of Object.entries(hospital.from)) {
      const start = data.places.find((item) => item.id === place);
      const drawn = Math.hypot(hospital.x - start.x, hospital.y - start.y) * 1000;
      assert.ok(Math.abs(drawn - from.straight_m) < 80, `${hospital.name}: drawn ${drawn}, stored ${from.straight_m}`);
      assert.ok(from.straight_m <= 20_000);
      if (from.road_m) assert.ok(from.road_m >= from.straight_m * 0.98, `${hospital.name}: the road is shorter than a straight line`);
    }
  }
});

test("the clinics stand on the map, and their drives match its roads", () => {
  const { areas, clinics } = json("web/care/data/clinics.json");
  assert.deepEqual(areas.map((area) => area.id), data.places.map((place) => place.id));
  for (const area of areas) {
    for (const clinic of clinics) {
      const points = data.clinic_routes[area.id][clinic.id].slice(1).split("L").map((p) => p.split(" ").map(Number));
      const [x, y] = points.at(-1);
      assert.ok(Math.hypot(x - clinic.x / 1000, -y - clinic.y / 1000) < 0.05, `${area.id} to ${clinic.id} ends at the clinic`);
      const km = points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]), 0);
      const speed = km / (clinic.travel_min[area.id] / 60);
      assert.ok(speed > 15 && speed < 60, `${area.id} to ${clinic.id}: ${speed} km/h`);
    }
  }
});

test("the map's source and licence travel with the data", () => {
  assert.equal(data.credit, "© OpenStreetMap contributors");
  assert.match(data.licence, /Open Database License/);
});

test("real hospitals never carry a slot, and never enter the demo's answer", async () => {
  const page = newPage();
  await page.showHospitals();
  assert.equal(page.step, "hospitals");
  const list = page.hospitalsNear("medha");
  assert.match(list[0].name, /Medha/);
  assert.deepEqual(list.map((h) => h.drive_min), list.map((h) => h.drive_min).toSorted((a, b) => a - b));
  const answer = await findHospitals(page, { place: "koregaon" });
  assert.ok(!/slot_time|offer_id|reachable/.test(JSON.stringify(answer)));
  assert.match(answer.not_known, /None can be booked/);
  assert.match(page.checkOffer(list[0].id).reason, /does not exist/);
  assert.deepEqual(page.results(), []);
});

test("a map that does not load says so, and can be tried again", async (t) => {
  t.mock.method(console, "error", () => {});
  let up = false;
  const page = new Page(json("web/care/data/clinics.json"), { home: "", host: "" }, async () => { if (!up) throw new Error("offline"); return data; });
  await page.showHospitals();
  assert.equal(page.realMapState, "offline");
  up = true;
  await page.showHospitals();
  assert.equal(page.hospitalsNear().length, 85);
});
