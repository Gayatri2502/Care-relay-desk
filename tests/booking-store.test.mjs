import assert from "node:assert/strict";
import test from "node:test";
import { BookingStore, HOLD_MS } from "../web/clinic/js/booking-store.js";

function setUp() {
  const memory = new Map();
  const time = { now: 1000 };
  const store = new BookingStore({
    storage: { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value) },
    clock: () => time.now,
    slots: [{ slotId: "B-1035" }, { slotId: "C-1050" }],
  });
  return { store, time };
}
const code = "K7P2QX";
const slotId = "B-1035";

test("two requests for one slot give one hold and one refusal", async () => {
  const { store } = setUp();
  const results = await Promise.all(["one", "two"].map((requestKey) => store.hold({ code, slotId, requestKey })));
  assert.deepEqual(results.map((r) => r.ok), [true, false]);
  assert.equal(results[1].reason, "taken");
});

test("an expired hold frees the slot and cannot be confirmed", async () => {
  const { store, time } = setUp();
  await store.hold({ code, slotId, requestKey: "one" });
  assert.equal((await store.openSlots(code)).length, 1);
  time.now += HOLD_MS;
  assert.equal((await store.openSlots(code)).length, 2);
  assert.equal((await store.confirm("one")).reason, "expired");
  assert.equal((await store.hold({ code, slotId, requestKey: "two" })).ok, true);
});

test("a repeated confirmation returns the first reference", async () => {
  const { store } = setUp();
  await store.hold({ code, slotId, requestKey: "one" });
  const first = await store.confirm("one");
  const second = await store.confirm("one");
  assert.equal(first.booking.reference, "DEMO-B1035-K7P");
  assert.equal(second.booking.reference, first.booking.reference);
  assert.equal((await store.cancel("one")).ok, false);
});

test("a reused key, an unknown slot and another visitor's code are refused", async () => {
  const { store } = setUp();
  await store.hold({ code, slotId, requestKey: "one" });
  assert.equal((await store.hold({ code, slotId: "C-1050", requestKey: "one" })).reason, "key_reused");
  assert.equal((await store.hold({ code, slotId: "Z-9999", requestKey: "two" })).reason, "unknown_slot");
  await store.confirm("one");
  assert.equal(await store.find({ code: "AAAAAA", slotId }), null);
  assert.equal((await store.find({ code, slotId })).status, "confirmed");
});
