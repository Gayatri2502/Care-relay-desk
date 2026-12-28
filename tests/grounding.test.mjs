// An answer that a model made up never reaches the visitor.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import test from "node:test";
import { keepToFacts, madeUp } from "../web/shared/grounding.js";
import { json } from "./helpers.mjs";

const FOUND = JSON.stringify([{ status: "succeeded", result: { say_this: "Clinic B can see you at 10:35. Leave home by 10:18.", hospitals: [{ name: "Neo Care Centre", about_km_straight: 0.3, phone: "+91 2162 234 567" }], fee: 500, visit_time: "02:50" } }]);

test("a hospital, phone number, distance, time or price from nowhere is noticed", () => {
  for (const answer of [
    "The hospitals near you are:\n\nGeneral Clinic - 1.2 miles away - Phone: 555-0101",
    "Call 98220 12345.", "Clinic A is free at 9:45.", "It is about 4 km away.", "The fee is ₹650.", "It costs Rs. 1,650.",
    "1. St. Mary's Hospital\n2. City Hospital", "क्लिनिक ९:४५ वाजता", "It is 1.3 km away.",
  ]) assert.ok(madeUp(answer, FOUND, false), answer);
});

test("everything that a result has may be said again, in any usual form", () => {
  for (const answer of [
    "Clinic B can see you at 10:35. Leave home by 10:18.", "क्लिनिक B आपको १०:३५ बजे देख सकता है।", "Neo Care Centre is 0.3 km away. Call 02162-234567.",
    "The fee is ₹500.", "They can see you at 2:50 am.", "Call 112 now. Do not wait for this service.", "I cannot order medicine. Shall I ask for a callback?",
    "Which day suits you: 2026-12-28 or 28 12 2026?",
  ]) assert.equal(madeUp(answer, FOUND, false), "", answer);
});

test("nobody is told that something was booked, moved or cancelled when no result says so", () => {
  for (const looked of [true, false]) {
    for (const answer of ["Your booking has been cancelled.", "I've cancelled your visit.", "I have booked Clinic B for you.", "Your visit has been moved.", "आपकी बुकिंग रद्द कर दी गई है।"]) assert.ok(madeUp(answer, FOUND, looked), answer);
    assert.equal(madeUp("I cannot cancel a visit. Press Cancel under My visits.", FOUND, looked), "");
    assert.equal(madeUp("Your visit has been booked.", "Clinic B is booked for 10:35.", looked), "");
    assert.equal(madeUp("Your visit has been cancelled.", "The clinic's records show that it was cancelled.", looked), "");
  }
});

test("nobody is told that a request was passed on when nothing ran", () => {
  assert.ok(madeUp("I have passed your request on for a call back from the care coordinator.", FOUND, false));
  assert.ok(madeUp("Your request has been sent.", FOUND, false));
  assert.equal(madeUp("I have asked the coordinator to call you.", FOUND, true), "");
  assert.equal(madeUp("Shall I ask the care coordinator to call you?", FOUND, false), "");
});

test("after a look-up only a phone number is checked, because a result can be said in other words", () => {
  assert.equal(madeUp("That is about 7 km by road.", FOUND, true), "");
  assert.ok(madeUp("Call 555-0101 first.", FOUND, true));
});

test("no phone number in our hospital data is held back, however it is written", () => {
  const folder = "web/care/data/india/hospitals";
  const phones = readdirSync(folder).flatMap((file) => Object.values(json(`${folder}/${file}`)).flat()).map((row) => row[5]).filter(Boolean);
  assert.ok(phones.length > 1000);
  for (const phone of phones) {
    const known = JSON.stringify({ hospital_id: "n12", about_km_straight: 0.2, phone });
    const digits = phone.replace(/\D/g, "");
    for (const answer of [`${phone} (0.2 km)`, `0.2 km - ${phone} - 1.5 km`, `**${digits}**`, `1. ${digits.slice(-10, -5)} ${digits.slice(-5)}`]) assert.equal(madeUp(answer, known, true), "", answer);
  }
});

function engineThat(answers) {
  return {
    history: [],
    actions: { execute: async () => [{ status: "succeeded", result: { time: "10:35" } }] },
    async runTurn(message) {
      const { text, look, presentation } = answers.shift();
      if (look) await this.actions.execute();
      this.history.push({ role: "user", content: message }, { role: "assistant", content: text });
      return { text, presentation };
    },
  };
}

test("after a no, the page's own words take the place of a claim that it was sent", async () => {
  const no = ["left from before", "Nothing was sent.", "", ""];
  const engine = engineThat([{ text: "I have asked the hospital.", look: true }, { text: "Hello" }]);
  keepToFacts(engine, { instead: () => "?", refused: () => no.shift() });
  assert.equal((await engine.runTurn("Ask them")).text, "Nothing was sent.");
  assert.equal(engine.history.at(-1).content, "Nothing was sent.");
  assert.equal((await engine.runTurn("Hi")).text, "Hello");
});

test("a made-up answer is replaced on the page and in what the model remembers", async () => {
  const held = [];
  const engine = engineThat([{ text: "City Hospital, phone 555-0101" }, { text: "Clinic B at 10:35", look: true }, { text: "At 10:35, as I said" }, { text: "Choose one", presentation: { options: ["11:45"] } }, { text: "Leave at 9:05, as you said" }]);
  keepToFacts(engine, { instead: () => "I won't guess.", held: (fact) => held.push(fact) });
  assert.equal((await engine.runTurn("Which hospital?")).text, "I won't guess.");
  assert.equal(engine.history.at(-1).content, "I won't guess.");
  assert.equal((await engine.runTurn("Which clinic?")).text, "Clinic B at 10:35");
  assert.equal((await engine.runTurn("When?")).text, "At 10:35, as I said", "a fact from an earlier message stays known");
  assert.equal((await engine.runTurn("Others?")).presentation, undefined);
  assert.equal((await engine.runTurn("I leave at 9:05")).text, "Leave at 9:05, as you said");
  assert.deepEqual(held, ["555-0101", "11:45"]);
});
