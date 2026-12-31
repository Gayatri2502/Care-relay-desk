import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { checkSlot, explain, rankOffers } from "../web/care/js/reachability.js";
import { Roads } from "../web/care/js/roads.js";

const at = (time) => Date.parse(`2027-01-05T${time}:00+05:30`);
const base = { now: at("10:10"), deadline: at("11:00") };
const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const data = read("../web/care/data/clinics.json");
const files = read("../web/clinic/data/availability.json");

const roads = new Roads(read("../web/care/data/roads.json"));
const TOWNS = { satara: { x: 0, y: 0 }, koregaon: { x: 16300, y: 1353 }, medha: { x: -18685, y: 11833 } };

function resultsFor(name, now = "10:10") {
  const start = TOWNS[name];
  const drives = roads.drives(start, data.clinics);
  const offers = files.map((file) => {
    const clinic = data.clinics.find((item) => item.id === file.clinic_id);
    return {
      slotStart: Date.parse(file.slots[0].start),
      clinic: { id: clinic.id, distanceM: Math.round(Math.hypot(clinic.x - start.x, clinic.y - start.y)), travelMin: drives.get(clinic.id).minutes },
    };
  });
  return rankOffers({ now: at(now), deadline: at("11:00"), offers });
}
const summary = (results) => results.map((r) => `${r.clinic.id}:${r.ok ? "ok" : r.reason}`);

test("the plan's worked example, on actual roads around Satara", () => {
  const results = resultsFor("satara");
  assert.deepEqual(summary(results), ["B:ok", "C:ok", "A:too_late", "D:outside_area"]);
  assert.deepEqual(results.map((r) => (r.clinic.distanceM / 1000).toFixed(1)), ["6.4", "9.0", "3.3", "20.1"]);
  assert.equal(results[0].readyBy, at("10:27"));
  assert.equal(results[2].readyBy, at("10:31"));
  assert.match(explain(results[2]), /10:31, 6 minutes after/);
});

test("the farthest clinic can be the right one", () => {
  assert.equal(summary(resultsFor("koregaon"))[0], "D:ok");
});

test("no clinic is reachable from the hill village", () => {
  assert.ok(resultsFor("medha").every((r) => !r.ok));
});

test("leaving later changes the answer", () => {
  assert.equal(summary(resultsFor("satara", "10:20"))[0], "C:ok");
  assert.ok(resultsFor("satara", "10:30").every((r) => !r.ok));
});

test("distance, deadline and unknown travel limits", () => {
  const clinic = { distanceM: 20_000, travelMin: 5 };
  const slotStart = at("10:40");
  assert.equal(checkSlot({ ...base, clinic, slotStart }).ok, true);
  assert.equal(checkSlot({ ...base, clinic: { ...clinic, distanceM: 20_001 }, slotStart }).reason, "outside_area");
  assert.equal(checkSlot({ ...base, clinic, slotStart: at("11:00") }).ok, true);
  assert.equal(checkSlot({ ...base, clinic, slotStart: at("11:01") }).reason, "after_deadline");
  assert.equal(checkSlot({ ...base, clinic: { ...clinic, travelMin: null }, slotStart }).reason, "travel_unknown");
});
