import assert from "node:assert/strict";
import { test } from "node:test";
import { firstAnswer } from "../web/care/js/first-answer.js";

const quick = { tries: 3, everyMs: 20, limitMs: 200 };
const never = (signal) => new Promise((_, reject) => {
  signal.addEventListener("abort", () => reject(signal.reason), { once: true });
});

test("a fast answer is asked for once", async () => {
  let asked = 0;
  assert.equal(await firstAnswer(async () => { asked += 1; return "slots"; }, quick), "slots");
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(asked, 1);
});

test("a stalled first try does not stop the second, and is then cancelled", async () => {
  const signals = [];
  const answer = await firstAnswer((signal) => {
    signals.push(signal);
    return signals.length === 1 ? never(signal) : Promise.resolve("slots");
  }, quick);
  assert.equal(answer, "slots");
  assert.equal(signals.length, 2);
  assert.ok(signals[0].aborted);
});

test("an error answer is tried again", async () => {
  let asked = 0;
  const answer = await firstAnswer(async () => {
    asked += 1;
    if (asked === 1) throw new Error("Clinic answered 503");
    return "slots";
  }, quick);
  assert.equal(answer, "slots");
});

test("it gives up at the time limit when nothing answers", async () => {
  await assert.rejects(firstAnswer(never, quick), /No answer in 0.2 seconds/);
});

test("it reports the reason when every try fails", async () => {
  await assert.rejects(firstAnswer(async () => { throw new Error("Clinic answered 404"); }, quick), /404/);
});
