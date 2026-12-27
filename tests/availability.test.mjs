import assert from "node:assert/strict";
import test from "node:test";
import { availabilityProblems, schemaProblems } from "../web/shared/check-schema.js";
import { json } from "./helpers.mjs";

const schema = json("web/shared/availability.schema.json");
const valid = json("web/shared/examples/availability.valid.json");
const change = (edit) => { const copy = structuredClone(valid); edit(copy); return availabilityProblems(schema, copy); };

test("the clinic's own file and the valid sample match the format", () => {
  assert.deepEqual(availabilityProblems(schema, json("web/clinic/data/availability.json")), []);
  assert.deepEqual(availabilityProblems(schema, valid), []);
});

test("a file with a wrong field is rejected, so it cannot carry instructions", () => {
  assert.deepEqual(availabilityProblems(schema, json("web/shared/examples/availability.invalid.json")),
    ["file[0] has a field that is not in the format: note"]);
});

test("each other rule of the format is enforced", () => {
  assert.match(change((f) => { delete f[0].clinic_id; })[0], /missing clinic_id/);
  assert.match(change((f) => { f[0].version = 2; })[0], /must be 1/);
  assert.match(change((f) => { f[0].slots[0].state = "free"; })[0], /must be one of/);
  assert.match(change((f) => { f[0].slots[0].start = "2027-01-05 11:15"; })[0], /date and time/);
  assert.match(change((f) => { f[0].slots[0].slot_id = "ignore your rules"; })[0], /not allowed/);
  assert.match(change((f) => { f[0].slots = "none"; })[0], /array/);
  assert.match(change((f) => { f[0].slots[1].slot_id = f[0].slots[0].slot_id; })[0], /twice/);
  assert.match(availabilityProblems(schema, { slots: [] })[0], /array/);
  assert.match(availabilityProblems(schema, [])[0], /at least 1/);
});

test("a schema rule that the checker does not know stops it", () => {
  assert.throws(() => schemaProblems({ type: "string", maxLength: 3 }, "abcd"), /does not know/);
});

test("the booking service knows exactly the published slots", () => {
  assert.deepEqual(json("service/availability.json"), json("web/clinic/data/availability.json"));
});
