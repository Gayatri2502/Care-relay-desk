// The care network without a browser: matching, bookings, and what each side may change.
import assert from "node:assert/strict";
import test from "node:test";
import { CHECK_IN_MIN } from "../web/care/js/reachability.js";
import { acceptance, assign, freeTimes, isOpen, match, numbersFrom, penalty, roadMinutes, simulate, usualDelay, whyFirst } from "../web/care/js/network/matching.js";
import { CHECKS, HOME } from "../web/care/js/network/records.js";
import { ANSWER_MIN, Network } from "../server/care/network.js";
import { newState } from "../server/care/seed.js";

const NOW = Date.parse("2027-01-05T10:10:00+05:30");
const at = (text) => Date.parse(`2027-01-05T${text}:00+05:30`);
const zone = "Asia/Kolkata";
const from = { lat: HOME.lat, lon: HOME.lon };
const clinic = (id, km, more = {}) => ({
  id, kind: "clinic", name: `Clinic ${id}`, lat: HOME.lat + km / 111.32, lon: HOME.lon, services: ["general"], opens: "08:00", closes: "20:00",
  slotMin: 15, noticeMin: 0, closed: [], delays: [], accepted: 0, refused: 0, stage: "live", available: true, ...more,
});
const find = (providers, more = {}) => match({ providers, service: "general", from, now: NOW, zone, ...more });
const order = (providers, more) => find(providers, more).matches.map((item) => item.provider.id);

function network() {
  const time = { now: NOW };
  const net = new Network({ clock: () => time.now });
  const best = (service = "general", more = {}) => net.search({ service, from, ...more }).matches[0];
  const at = (id) => net.search({ service: "general", from }).matches.find((item) => item.provider.id === id);
  const ask = (patientId = "u01", item = best(), doctorId = "") => net.request({ patientId, providerId: item.provider.id, doctorId, service: "general", slotStart: item.slotStart, travelMin: item.travelMin });
  return { time, net, best, at, ask };
}
/** Answers each request itself. The other live providers confirm a free time at once. */
const SLOW = "p03";
const PROFILE = { kind: "doctor", name: "Dr. Test Person", area: "Main road", about: "", services: ["skin", "general"], fee: "250", opens: "00:00", closes: "00:00", slotMin: "15", noticeMin: "0", km: "1", side: "N" };

test("the nearest provider is not first when it sees the patient later", () => {
  const { matches } = find([clinic("near", 1, { noticeMin: 90 }), clinic("far", 6)]);
  assert.deepEqual(matches.map((item) => item.provider.id), ["far", "near"]);
  assert.match(whyFirst(matches, () => "11:45"), /^Clinic near is nearer, but sees you later: 11:45/);
});

test("every time that is offered can be reached, with time to check in", () => {
  for (const km of [0.2, 3, 7, 12, 19]) {
    const [item] = find([clinic("a", km)]).matches;
    assert.ok(NOW + (roadMinutes(km) + CHECK_IN_MIN) * 60_000 <= item.slotStart, `${km} km`);
  }
});

test("the usual delay counts, and only the last five visits make it", () => {
  assert.equal(usualDelay({ delays: [200, 10, 20, 10, 20, 10] }), 14);
  assert.equal(usualDelay({ delays: [] }), 0);
  assert.deepEqual(order([clinic("late", 1, { delays: [30, 30, 30, 30, 30] }), clinic("prompt", 1.1)]), ["prompt", "late"]);
});

test("saying no often costs a few minutes and never more than fifteen", () => {
  assert.deepEqual(penalty(clinic("a", 1, { accepted: 3, refused: 1 })), { minutes: 0, why: "" }, "too few answers to judge");
  assert.equal(penalty(clinic("a", 1, { accepted: 11, refused: 9 })).minutes, 6);
  assert.equal(penalty(clinic("a", 1, { accepted: 0, refused: 50, delays: [60, 60, 60] })).minutes, 15);
  assert.equal(acceptance({ accepted: 0, refused: 0 }), null);
  assert.deepEqual(order([clinic("a", 1, { accepted: 11, refused: 9 }), clinic("b", 1.01)]), ["b", "a"]);
});

test("each excluded provider has the right reason", () => {
  const { matches, excluded } = find([
    clinic("hidden", 1, { stage: "verified" }), clinic("paused", 1, { available: false }), clinic("other", 1, { services: ["eyes"] }),
    clinic("far", 20.1), clinic("edge", 19.9), clinic("asked", 1), clinic("full", 1, { opens: "09:00", closes: "09:05" }),
  ], { tried: ["asked"] });
  assert.deepEqual(matches.map((item) => item.provider.id), ["edge"]);
  assert.deepEqual(Object.fromEntries(excluded.map((item) => [item.provider.id, item.reason])), { hidden: "not_live", paused: "paused", other: "no_service", far: "too_far", asked: "tried", full: "full" });
});

test("equal times go to the shorter drive, then to the patient's choice, then always the same way", () => {
  assert.deepEqual(order([clinic("b", 4), clinic("a", 1)]), ["a", "b"]);
  const twins = [clinic("a", 1), clinic("b", 1, { kind: "doctor" })];
  assert.deepEqual(order(twins), ["a", "b"]);
  assert.deepEqual(order(twins, { prefer: "doctor" }), ["b", "a"]);
  assert.deepEqual(order(twins.toReversed()), ["a", "b"]);
});

test("a commission field changes nothing", () => {
  assert.deepEqual(order([clinic("a", 1), clinic("b", 2, { commission: 99, sponsored: true })]), ["a", "b"]);
});

test("working hours hold at the end of the day, over midnight, all day and in other zones", () => {
  const day = clinic("a", 1, { opens: "09:00", closes: "18:00" });
  assert.equal(isOpen(day, at("17:45"), zone), true);
  assert.equal(isOpen(day, at("17:50"), zone), false, "the visit would end after closing");
  const night = clinic("b", 1, { opens: "20:00", closes: "08:00" });
  assert.deepEqual([at("23:00"), at("07:45"), at("12:00")].map((time) => isOpen(night, time, zone)), [true, true, false]);
  assert.equal(isOpen(clinic("c", 1, { opens: "00:00", closes: "00:00" }), at("03:00"), zone), true);
  assert.equal(isOpen(day, at("17:45"), "America/New_York"), false, "07:15 there");
});

test("a taken or closed time is not offered, and a cancelled one is free again", () => {
  const booking = (status) => [{ id: "b", providerId: "a", slotStart: at("10:30"), status }];
  const first = (bookings, more = {}) => freeTimes(clinic("a", 1, more), { now: NOW, zone, bookings, from: at("10:30") })[0];
  assert.equal(first([]), at("10:30"));
  assert.equal(first(booking("requested")), at("10:45"));
  assert.equal(first(booking("cancelled")), at("10:30"));
  assert.equal(first([], { closed: [at("10:30")] }), at("10:45"));
});

test("the group method finds the lowest total, checked against every possible answer", () => {
  const next = numbersFrom(7);
  const orders = (list) => (list.length ? list.flatMap((item, i) => orders(list.toSpliced(i, 1)).map((rest) => [item, ...rest])) : [[]]);
  for (let round = 0; round < 40; round += 1) {
    const cost = Array.from({ length: 4 }, () => Array.from({ length: 6 }, () => Math.floor(next() * 50)));
    const total = (columns) => cost.reduce((sum, row, i) => sum + row[columns[i]], 0);
    const chosen = assign(cost);
    assert.equal(new Set(chosen).size, 4);
    assert.equal(total(chosen), Math.min(...orders([0, 1, 2, 3, 4, 5]).map(total)));
  }
});

test("in the simulation, the group never gives fewer patients a visit, and a time has one patient", () => {
  const net = network().net;
  for (let seed = 1; seed <= 25; seed += 1) {
    const run = simulate({ providers: net.providers, bookings: net.state.bookings, now: NOW, zone, centre: net.centre, seed });
    const { nearest, group } = run.summary;
    assert.ok(group.placed >= nearest.placed);
    if (group.placed === nearest.placed) assert.ok(group.average <= nearest.average);
    assert.deepEqual(run, simulate({ providers: net.providers, bookings: net.state.bookings, now: NOW, zone, centre: net.centre, seed }), "the same seed gives the same answer");
  }
  assert.equal(simulate({ providers: [], bookings: [], now: NOW, zone, centre: HOME }), null);
});

test("in the invented network, the nearest clinic is not the fastest", () => {
  const { matches } = network().net.search({ service: "general", from });
  const nearest = matches.reduce((a, b) => (b.km < a.km ? b : a));
  assert.equal(nearest.provider.name, "Banyan Lane Clinic");
  assert.notEqual(matches[0], nearest);
});

test("from HQ's new profile to a finished visit, all sides see the same records", async () => {
  const { net, best, time } = network();
  const { provider } = await net.saveProvider({ ...PROFILE, fee: "250", instant: "false" });
  assert.equal(net.search({ service: "skin", from }).matches.some((item) => item.provider.id === provider.id), false, "not before HQ opens it");
  await net.setStage(provider.id, "checking");
  assert.equal((await net.setStage(provider.id, "live")).ok, false, "no step can be skipped");
  assert.equal((await net.setStage(provider.id, "verified", ["address"])).field, "checks");
  await net.setStage(provider.id, "verified", Object.keys(CHECKS));
  await net.setStage(provider.id, "live");
  const { patient } = await net.savePatient({ name: "New Person", age: "30" });
  const item = best("skin");
  assert.equal(item.provider.id, provider.id);
  const { booking } = await net.request({ patientId: patient.id, providerId: provider.id, service: "skin", slotStart: item.slotStart, travelMin: item.travelMin });
  assert.equal(booking.status, "requested");
  assert.deepEqual(net.patientsOf(provider.id).map((one) => one.name), ["New Person"]);
  assert.equal((await net.answer(booking.id, "p02", "accepted")).ok, false, "another provider cannot answer it");
  assert.equal((await net.answer(booking.id, provider.id, "completed")).ok, false, "a step cannot be skipped");
  await net.answer(booking.id, provider.id, "accepted");
  time.now = item.slotStart;
  await net.answer(booking.id, provider.id, "arrived");
  assert.equal((await net.answer(booking.id, provider.id, "completed", { late: "x" })).field, "late");
  await net.answer(booking.id, provider.id, "completed", { late: "12" });
  assert.equal(net.booking(booking.id).status, "completed");
  assert.equal(usualDelay(net.provider(provider.id)), 12, "the next patient's estimate learns from it");
});

test("two patients cannot get one time", async () => {
  const { net, best } = network();
  const item = best();
  const ask = (patientId) => net.request({ patientId, providerId: item.provider.id, service: "general", slotStart: item.slotStart, travelMin: item.travelMin });
  const answers = await Promise.all([ask("u01"), ask("u04")]);
  assert.deepEqual(answers.map((answer) => answer.ok), [true, false]);
  assert.match(answers[1].reason, /just been taken/);
});

test("a free time is booked at once, and it counts as a yes of that provider", async () => {
  const { net, ask, at } = network();
  const { accepted } = net.provider("p02");
  const { booking } = await ask("u01", at("p02"));
  assert.equal(booking.status, "accepted");
  assert.deepEqual(booking.changes.map(({ status, by }) => [status, by]), [["accepted", "patient"]]);
  assert.equal(net.provider("p02").accepted, accepted + 1);
});

test("two doctors can each see one patient at the same time, and a third patient is refused", async () => {
  const { net, time } = network();
  time.now = at("12:00");
  const slotStart = at("14:15"); // A Tuesday. Dr. Sana Sample and Dr. Neel Example both see general patients.
  const ask = (patientId, doctorId = "") => net.request({ patientId, providerId: "p02", doctorId, service: "general", slotStart, travelMin: 10 });
  const first = await ask("u05", "p02-d1");
  assert.equal(first.ok, true);
  assert.match((await ask("u06", "p02-d1")).reason, /just been taken/, "that doctor is busy");
  const second = await ask("u06");
  assert.equal(second.booking.doctorId, "p02-d2", "anyone free means the other doctor");
  assert.match((await ask("u11")).reason, /just been taken/);
  await net.cancel(first.booking.id, "u05");
  assert.equal((await ask("u11")).booking.doctorId, "p02-d1", "a cancelled time is free again");
});

test("one patient cannot be in two places at one time, or hold too many visits", async () => {
  const { net, time } = network();
  time.now = at("12:00");
  const times = net.calendar("p02", { from: at("15:00"), service: "skin" }).map((item) => item.at);
  const ask = (slotStart, providerId = "p02", service = "skin") => net.request({ patientId: "u06", providerId, service, slotStart, travelMin: 10 });
  assert.equal((await ask(at("16:00"))).ok, true);
  assert.match((await ask(at("16:00"), "p03", "general")).reason, /already a visit at that time/);
  let last;
  for (const slotStart of times.filter((one) => one > at("16:00")).slice(0, 6)) last = await ask(slotStart);
  assert.match(last.reason, /open visits/);
});

test("HQ can cancel a visit with a reason, and the history says who changed what", async () => {
  const { net, ask, at } = network();
  const { booking } = await ask("u01", at("p02"));
  assert.equal((await net.cancel(booking.id, "", { byHQ: true, reason: "The road is closed" })).ok, true);
  const kept = net.booking(booking.id);
  assert.deepEqual([kept.status, kept.reason, kept.changes.at(-1).by], ["cancelled", "The road is closed", "HQ"]);
});

test("a doctor who is away or closed gets no new visits, and one with visits cannot be removed", async () => {
  const { net, time } = network();
  time.now = at("08:00");
  const doctorsAt = (slotStart) => net.calendar("p02", { from: slotStart, service: "general" }).find((item) => item.at === slotStart)?.doctors.map((item) => item.id) ?? [];
  assert.deepEqual(doctorsAt(at("14:15")), ["p02-d1", "p02-d2"]);
  await net.toggleTime("p02", at("14:15"), "p02-d1");
  assert.deepEqual(doctorsAt(at("14:15")), ["p02-d2"], "one closed time");
  await net.setDoctor("p02", "p02-d2", false);
  assert.deepEqual(doctorsAt(at("14:15")), [], "and the other doctor is away");
  assert.match((await net.removeDoctor("p02", "p02-d1")).reason, /still ha(s|ve) a visit/);
  assert.equal((await net.saveDoctor("p02", { name: "Dr. Sana Sample", services: ["skin"], days: ["1"], opens: "09:00", closes: "10:00" })).field, "name");
  assert.equal((await net.saveDoctor("p02", { name: "Dr. New", services: ["heart"], days: ["1"], opens: "09:00", closes: "10:00" })).field, "services", "only care that the clinic offers");
  assert.equal((await net.saveDoctor("p02", { name: "Dr. New", services: ["skin"], days: ["2"], opens: "13:00", closes: "15:00" })).ok, true);
  assert.ok(net.calendar("p02", { from: at("13:00"), service: "skin" }).find((item) => item.at === at("14:15")).doctors.some((item) => item.name === "Dr. New"));
});

test("no answer in ten minutes closes the request, and the next match leaves that provider out", async () => {
  const { net, ask, at, time } = network();
  const { booking } = await ask("u01", at(SLOW));
  const { refused } = net.provider(booking.providerId);
  time.now += ANSWER_MIN * 60_000 - 1;
  await net.tick();
  assert.equal(net.booking(booking.id).status, "requested");
  time.now += 1;
  await net.tick();
  assert.equal(net.booking(booking.id).status, "expired");
  assert.equal(net.provider(booking.providerId).refused, refused + 1);
  assert.equal(net.search({ service: "general", from, tried: [booking.providerId] }).matches.some((item) => item.provider.id === booking.providerId), false);
});

test("moving a visit frees its old time and needs a new yes", async () => {
  const { net, ask, at } = network();
  const { booking } = await ask("u01", at(SLOW));
  await net.answer(booking.id, booking.providerId, "accepted");
  const [, , later] = net.timesOf(booking.providerId, { from: booking.slotStart });
  assert.equal((await net.reschedule(booking.id, "u01", later + 1)).ok, false);
  assert.equal((await net.reschedule(booking.id, "u01", later)).ok, true);
  assert.equal(net.booking(booking.id).status, "requested");
  assert.ok(net.timesOf(booking.providerId, { from: booking.slotStart }).includes(booking.slotStart));
  assert.equal((await net.cancel(booking.id, "u02")).ok, false, "another patient cannot cancel it");
  assert.equal((await net.reschedule(booking.id, "u02", later)).ok, false, "or move it");
  await net.cancel(booking.id, "u01");
  assert.equal((await net.cancel(booking.id, "u01")).ok, false);
});

test("a request is refused when the provider paused, or the patient cannot get there any more", async () => {
  const { net, best, time } = network();
  const item = best();
  const ask = () => net.request({ patientId: "u01", providerId: item.provider.id, service: "general", slotStart: item.slotStart, travelMin: item.travelMin });
  await net.setAvailable(item.provider.id, false);
  assert.match((await ask()).reason, /not taking patients/);
  await net.setAvailable(item.provider.id, true);
  time.now = item.slotStart - 60_000;
  assert.equal((await ask()).ok, false);
});

test("wrong profiles are refused, with the field that needs a change", async () => {
  const { net } = network();
  const field = async (change) => (await net.saveProvider({ ...PROFILE, ...change })).field;
  assert.equal(await field({ name: "x" }), "name");
  assert.equal(await field({ name: "blue kite clinic" }), "name");
  assert.equal(await field({ services: [] }), "services");
  assert.equal(await field({ services: "made-up" }), "services");
  assert.equal(await field({ fee: "-5" }), "fee");
  assert.equal(await field({ opens: "25:00" }), "opens");
  assert.equal(await field({ slotMin: "7" }), "slotMin");
  assert.equal(await field({ km: "400" }), "km");
  assert.equal(await field({ side: "up" }), "side");
  assert.equal((await net.savePatient({ name: "Ok Name", age: "200" })).field, "age");
  assert.equal(net.state.providers.length, 13);
});

test("a provider with open visits cannot be removed, and past visits keep its name", async () => {
  const { net } = network();
  assert.match((await net.removeProvider("p03")).reason, /still ha(s|ve) a visit there/);
  assert.equal((await net.removeProvider("p04")).ok, true);
  assert.equal(net.state.bookings.find((item) => item.providerId === "p04").providerName, "Dr. Ira Sample");
});

test("the network moves with the visitor, and reset puts it back", async () => {
  const { net } = network();
  const london = { lat: 51.5, lon: -0.12, label: "Around you", zone: "Europe/London" };
  await net.moveTo(london);
  const { matches } = net.search({ service: "general", from: london });
  assert.ok(matches.length > 2 && matches.every((item) => item.km < 20));
  assert.equal(net.state.bookings.some((item) => ["requested", "accepted"].includes(item.status)), false);
  assert.equal((await net.moveTo({ lat: NaN, lon: 0 })).ok, false);
  await net.reset();
  assert.equal(net.centre.label, HOME.label);
});

test("a demo that nobody used gets fresh times, and a used one is kept", async () => {
  const day = 24 * 60 * 60_000;
  assert.equal(new Network({ state: newState(NOW - day), clock: () => NOW }).state.madeAt, NOW);
  const net = new Network({ clock: () => NOW });
  await net.setAvailable("p02", false);
  assert.equal(new Network({ state: net.state, clock: () => NOW + day }).provider("p02").available, false);
  assert.equal(new Network({ state: { version: 1 }, clock: () => NOW }).state.providers.length, 13, "records of an older version are not used");
});

test("all invented names are safe to show: no trademark and no real hospital's map id", () => {
  const text = JSON.stringify(newState(NOW));
  assert.doesNotMatch(text, /uber|zomato|blinkit|apollo|fortis/i);
});
