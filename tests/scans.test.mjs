// One scan centre's own booking desk: what any caller can and cannot do.
import assert from "node:assert/strict";
import test from "node:test";
import { CENTRES } from "../server/scans/centres.js";
import { scans } from "../server/scans/desk.js";
import { groupOffer } from "../web/scans/js/times.js";
import { MINUTE } from "../web/shared/time.js";

const NOW = Date.parse("2026-12-28T09:00:00+05:30");
const env = { SCAN_CENTRE: "kettle", SCAN_KEY: Buffer.alloc(32, "a scan key for tests").toString("base64") };
const post = (body, at = NOW, settings = env) => scans(new Request("https://kettle.test/api/scans", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }), settings, at);
const ask = async (body, at) => (await post(body, at)).json();
const wish = (at, more = {}) => ({ at, contrast: false, step_free: false, ...more });

test("anyone may read a centre's free times, and they are inside its hours and notice", async () => {
  for (const [id, centre] of Object.entries(CENTRES)) {
    const response = await scans(new Request("https://x.test/api/scans"), { SCAN_CENTRE: id }, NOW);
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    const body = await response.json();
    assert.equal(body.centre.name, centre.name);
    assert.equal(body.centre.busy, undefined);
    assert.ok(body.free.length > 20, `${id} has ${body.free.length} times`);
    for (const at of body.free) {
      const clock = new Date(at).toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata" }).slice(0, 5);
      assert.ok(at >= NOW + centre.noticeMin * MINUTE && clock >= centre.opens && clock < centre.closes, `${id} ${clock}`);
    }
  }
});

test("a site that is no scan centre has no booking desk", async () => {
  for (const id of [undefined, "", "constructor", "oak"]) assert.equal((await scans(new Request("https://x.test/api/scans"), { SCAN_CENTRE: id }, NOW)).status, 404);
  assert.equal((await post({ do: "look" }, NOW, { SCAN_CENTRE: "pine" })).status, 503);
});

test("a kept time is gone for the caller's next look, is booked once, and comes back when released", async () => {
  const { free: [at] } = await ask({ do: "look" });
  const kept = await ask({ do: "keep", times: [wish(at)] });
  const [{ id, ok }] = kept.answer.times;
  assert.ok(ok && !kept.free.includes(at) && kept.left === CENTRES.kettle.most - 1);
  const booked = await ask({ do: "confirm", id, record: kept.record });
  assert.match(booked.answer.reference, /^KETTLE-[A-Z2-9]{5}$/);
  assert.equal((await ask({ do: "confirm", id, record: booked.record })).answer.reference, booked.answer.reference);
  const released = await ask({ do: "release", ids: [id], record: booked.record });
  assert.ok(released.free.includes(at));
  assert.equal((await ask({ do: "confirm", id, record: released.record })).answer.ok, false);
});

test("a kept time that nobody confirmed is free again", async () => {
  const { free } = await ask({ do: "look" });
  const at = free.at(-1);
  const { record, answer: { times: [{ id }] } } = await ask({ do: "keep", times: [wish(at)] });
  const later = NOW + (CENTRES.kettle.keepMin + 1) * MINUTE;
  assert.ok((await ask({ do: "look", record }, later)).free.includes(at));
  assert.equal((await ask({ do: "confirm", id, record }, later)).answer.ok, false);
});

test("the centre's own rules hold, whatever the caller planned", async () => {
  const { free } = await ask({ do: "look" });
  const { answer: { times } } = await ask({ do: "keep", times: [wish(free[0], { step_free: true }), wish(free[0]), wish(free[0]), ...free.slice(1, 6).map((at) => wish(at)), wish(free[0] + MINUTE)] });
  assert.deepEqual(times.map((item) => item.reason ?? "ok"), ["steps", "ok", "taken", "ok", "ok", "ok", "too_many", "too_many", "taken"]);
});

test("a record from somewhere else, or a broken request, changes nothing", async () => {
  const { record } = await ask({ do: "look" });
  assert.equal((await post({ do: "look", record }, NOW, { ...env, SCAN_CENTRE: "pine" })).status, 409);
  assert.equal((await post({ do: "look", record: `${record.slice(0, -6)}AAAAAA` })).status, 409);
  for (const body of ["{", "null", "[]", { do: "toString" }, { do: "keep", times: [] }, { do: "keep", times: [{ at: "1" }] }, { do: "confirm" }, { do: "release", ids: [1] }, { do: "look", record: 5 }]) assert.equal((await post(body)).status, 400, JSON.stringify(body));
});

/* ---- Group offers ---- */
const GROUP = { patients: 8, from: "2026-12-28 10:30", to: "2026-12-30 09:00" };
const groupAsk = (more = {}, settings = env) => scans(new Request(`https://kettle.test/api/scans?${new URLSearchParams({ ...GROUP, ...more })}`), settings, NOW);
const offer = async (more) => (await groupAsk(more)).json();

test("a group gets more times and a lower fee, and only while the centre's own sealed offer lasts", async () => {
  const before = await ask({ do: "look" });
  const { answer } = await offer();
  assert.ok(answer.times.length > 3 && answer.fee < before.centre.fee);
  assert.ok(answer.times.every((at) => !before.free.includes(at)), "times that are not on the public list");
  assert.equal(JSON.stringify(before).includes("group"), false, "the public answer does not tell about it");
  const [at] = answer.times;
  assert.equal((await ask({ do: "keep", times: [wish(at)] })).answer.times[0].reason, "taken");
  const kept = await ask({ do: "keep", offer: answer.code, times: [wish(at)] });
  assert.ok(kept.answer.times[0].ok);
  assert.deepEqual([kept.centre.fee, kept.left, kept.deal.usual], [CENTRES.kettle.group.fee, CENTRES.kettle.group.most - 1, before.centre.fee]);
  // The patient's yes may come after the offer is over: a kept time stays kept.
  assert.ok((await ask({ do: "confirm", id: kept.answer.times[0].id, record: kept.record })).answer.ok);
  assert.equal((await post({ do: "look", offer: 5 })).status, 400);
  const late = await ask({ do: "look", offer: answer.code }, answer.until);
  assert.equal(late.deal, undefined);
  assert.equal(late.centre.fee, before.centre.fee);
});

test("an offer that somebody changed or took from another centre is refused, and so is a small group", async () => {
  const { answer: { code } } = await offer();
  assert.equal((await post({ do: "look", offer: `${code.slice(0, -4)}AAAA` })).status, 409);
  assert.equal((await post({ do: "look", offer: code }, NOW, { ...env, SCAN_CENTRE: "pine" })).status, 409);
  assert.deepEqual((await offer({ patients: 1 })).answer, { ok: false, reason: "too_few" });
  for (const wrong of [{ patients: "x" }, { patients: "" }, { patients: 0 }, { from: "tomorrow" }, { to: GROUP.from }]) assert.equal((await groupAsk(wrong)).status, 400, JSON.stringify(wrong));
});

test("the agent reads the offer's words, and the sealed offer goes around it", async () => {
  const body = await offer();
  const { sly_data: secret, ...said } = groupOffer(body);
  assert.deepEqual(Object.values(secret), [body.answer.code]);
  assert.ok(!JSON.stringify(said).includes(body.answer.code));
  assert.match(said.say_this, /₹2500 each instead of ₹2800.*It cannot offer a step-free entrance\./);
  assert.match(groupOffer(await offer({ patients: 1 })).reason, /starts at 2 patients/);
});
