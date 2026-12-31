// The published results come from this code, so a change of the rules cannot leave old numbers behind.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { breakdown, byHand, measure } from "../scripts/measure.mjs";

const published = JSON.parse(readFileSync(new URL("../web/care/data/results.json", import.meta.url), "utf8"));

test("the same breakdown is the same every time, and the person with the phone keeps the rules", () => {
  assert.deepEqual(breakdown(7), breakdown(7));
  const one = breakdown(7);
  const { lines, minutes } = byHand(one);
  const given = lines.filter((item) => item.time);
  assert.equal(new Set(given.map(({ time }) => `${time.place.id} ${time.at}`)).size, given.length, "no time is used twice");
  assert.ok(given.every(({ visit, time }) => (!visit.contrast || time.place.contrast) && (!visit.stepFree || time.place.stepFree) && time.at > one.now));
  assert.ok(minutes > 0);
});

test("a small new run says the same as the published results", () => {
  const now = measure(40);
  assert.equal(published.runs, 1000);
  for (const way of ["hand", "listed", "agents"]) assert.ok(Math.abs(now[way].placed - published[way].placed) < 4, `${way}: ${now[way].placed} and ${published[way].placed}`);
  for (const way of ["listed", "ledger", "agents", "both"]) assert.ok(Math.abs(now.second[way].placed - published.second[way].placed) < 12, `second ${way}: ${now.second[way].placed} and ${published.second[way].placed}`);
});
