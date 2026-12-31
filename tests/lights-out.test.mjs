// The hospital's website and ours are down: the locked copy, who can read it, and the rescue from a partner's site.
import assert from "node:assert/strict";
import test from "node:test";
import { copies } from "../server/scans/copies.js";
import { BlobStore, KEEP, MemoryStore } from "../server/scans/copy-store.js";
import { scans } from "../server/scans/desk.js";
import { copyId, lockCopy, makeCode, openCopy, readCode } from "../web/shared/locked-copy.js";
import { rules } from "../web/scans/js/times.js";
import { ENV, browser } from "./care-server.mjs";
import { json } from "./helpers.mjs";

const NOW = Date.parse("2026-12-28T10:00:00+05:30");
const IDS = ["pine", "kettle", "harbour"];
const origin = (id) => `https://${id}.test`;
const SCAN_URLS = IDS.map(origin).join(",");

/** Three centres behind a stand-in for the internet. Only Second Harbour keeps copies. "asked" has every request. */
function world() {
  const store = new MemoryStore();
  const asked = [];
  const envOf = (id) => ({ SCAN_CENTRE: id, SCAN_KEY: Buffer.alloc(32, `key ${id}`).toString("base64"), SCAN_URLS, ...(id === "harbour" && { COPY_STORE: store }) });
  const down = new Set();
  const send = async (address, options) => {
    const url = new URL(address);
    const id = url.hostname.split(".")[0];
    asked.push({ host: url.host, path: url.pathname, body: String(options?.body ?? "") });
    if (!IDS.includes(id) || down.has(id)) throw new Error("no such place");
    return (url.pathname === "/api/copies" ? copies : scans)(new Request(url, options), envOf(id), NOW);
  };
  const ask = async (body, { id = "harbour", from = origin(id), now = NOW } = {}) => copies(new Request(`${origin(id)}/api/copies`, { method: "POST", headers: { host: `${id}.test`, ...(from && { origin: from }) }, body: typeof body === "string" ? body : JSON.stringify(body) }), envOf(id), now);
  return { store, asked, down, send, ask };
}
/** Runs with this fetch, and puts the real one back. */
async function online(send, work) {
  const before = globalThis.fetch;
  globalThis.fetch = send;
  try { return await work(); } finally { globalThis.fetch = before; }
}

test("only the code opens the copy, and any change to it is noticed", async () => {
  const code = makeCode();
  assert.match(code, /^([A-HJKMNP-Z2-9]{4}-){4}[A-HJKMNP-Z2-9]{4}$/);
  const { id, sealed } = await lockCopy(code, { rows: ["LH-002"] });
  assert.deepEqual(await openCopy(` ${code.toLowerCase().replaceAll("-", " ")} `, sealed), { rows: ["LH-002"] });
  assert.equal(await copyId(code), id);
  assert.equal(await openCopy(makeCode(), sealed), null);
  assert.equal(await openCopy(code, `${sealed.slice(0, 40)}${sealed[40] === "A" ? "B" : "A"}${sealed.slice(41)}`), null);
  assert.notEqual((await lockCopy(code, { rows: ["LH-002"] })).sealed, sealed, "the same list never looks the same twice");
  for (const wrong of ["", null, "ABCD", code.replace(/.$/, "0"), `${code}A`]) assert.equal(readCode(wrong), "");
});

test("the list has the patients of the next two days, and no name, age or reason", async () => {
  const visitor = browser({ now: NOW });
  const start = await (await visitor.call("/api/care/tour", { do: "start" })).json();
  const { answer: { list } } = await (await visitor.call("/api/care/tour", { do: "listToLock", records: start.records })).json();
  assert.ok(list.rows.length >= 8, `${list.rows.length} rows`);
  assert.deepEqual(Object.keys(list.rows[0]).sort(), ["at", "before", "contrast", "lat", "lon", "phone", "stepFree", "urgent", "who"]);
  const said = JSON.stringify(list);
  for (const { name } of start.view.patients) assert.ok(!said.includes(name.split(" ")[0]), name);
  assert.ok(list.rows.every((item) => /^LH-\d{3}$/.test(item.who) && item.phone && Math.abs(item.lat * 100 - Math.round(item.lat * 100)) < 1e-6));
});

test("the care server passes on a copy that it can't read, and only a centre with a store takes it", async () => {
  const { store, asked, send } = world();
  const visitor = browser({ now: NOW, env: { ...ENV, SCAN_URLS } });
  const code = makeCode();
  const { id, sealed } = await lockCopy(code, { rows: [] });
  const start = await (await visitor.call("/api/care/tour", { do: "start" })).json();
  const { answer } = await online(send, async () => (await visitor.call("/api/care/tour", { do: "storeCopy", id, sealed, records: start.records })).json());
  assert.deepEqual(answer, { ok: true, kept: [{ name: "Second Harbour Scan Centre", url: origin("harbour"), until: NOW + KEEP }] });
  assert.deepEqual([...store.copies.keys()], [id]);
  assert.ok(!JSON.stringify([...store.copies, ...asked]).includes(readCode(code)));
});

test("a copy is kept for two days, and can be replaced and deleted", async () => {
  const { ask } = world();
  const code = makeCode();
  const first = await lockCopy(code, { rows: [1] });
  const second = await lockCopy(code, { rows: [2] });
  for (const { id, sealed } of [first, second]) assert.equal((await ask({ do: "store", id, sealed }, { from: "" })).status, 200, "a hospital's server has no origin");
  const { id } = first;
  assert.deepEqual(await openCopy(code, (await (await ask({ do: "open", id })).json()).answer.sealed), { rows: [2] });
  assert.equal((await (await ask({ do: "open", id }, { now: NOW + KEEP })).json()).answer.ok, false);
  await ask({ do: "delete", id });
  assert.equal((await (await ask({ do: "open", id })).json()).answer.ok, false);
});

test("a flood of copies can't use up the free plan of the store", () => {
  const store = new BlobStore();
  assert.equal(Array.from({ length: 80 }, () => store.room(NOW)).filter(Boolean).length, 60);
  assert.equal(store.room(NOW + KEEP), true);
});

test("other websites can't open, delete or ask, and a broken request changes nothing", async () => {
  const { ask, store } = world();
  const { id, sealed } = await lockCopy(makeCode(), { rows: [1] });
  for (const action of ["open", "delete", "look", "keep", "answer"]) for (const from of ["", "https://evil.test"]) assert.equal((await ask({ do: action, id }, { from })).status, 403, action);
  for (const body of ["{", "null", "[]", { do: "toString" }, { do: "open", id: "../x" }, { do: "store", id, sealed: "short" }, { do: "store", id, sealed: "A".repeat(50_000) }, { do: "store", id: "x", sealed }, { do: "keep", places: [] }, { do: "keep", places: [{ origin: 1 }] }, { do: "answer", id: 1 }]) assert.equal((await ask(body)).status, 400, JSON.stringify(body).slice(0, 60));
  assert.equal(store.copies.size, 0);
  assert.equal((await ask({ do: "look" }, { id: "pine" })).status, 503, "a centre without a store says so");
  const nobody = await copies(new Request("https://care.test/api/copies", { method: "POST", body: "{}" }), {}, NOW);
  assert.equal(nobody.status, 404);
});

test("the rescue runs from the partner's site alone: no request goes anywhere else, and none has a patient in it", async () => {
  const { ask, asked, send, down } = world();
  await online(send, async () => {
    down.add("pine"); // One centre is silent, and the rest go on.
    const step = async (body) => (await ask(body)).json();
    const looked = await step({ do: "look" });
    assert.deepEqual([looked.answer.centres.map((item) => item.name), looked.answer.silent], [["Copper Kettle Imaging", "Second Harbour Scan Centre"], ["pine.test"]]);
    const [kettle, harbour] = looked.answer.centres;
    const want = (centre, i, more = {}) => ({ origin: centre.id, at: centre.free[i], contrast: false, stepFree: false, ...more });
    const { answer: { kept }, records } = await step({ do: "keep", records: looked.records, places: [want(kettle, 0), want(kettle, 1, { stepFree: true }), want(harbour, 3)] });
    assert.deepEqual(kept.map((item) => item.origin).sort(), [harbour.id, kettle.id], "the centre's own rule about its steps holds");
    const at = (centre) => kept.find((item) => item.origin === centre.id);
    const yes = await step({ do: "answer", origin: kettle.id, id: at(kettle).id, yes: true, records });
    assert.match(yes.answer.reference, /^KETTLE-/);
    const no = await step({ do: "answer", origin: harbour.id, id: at(harbour).id, yes: false, records: yes.records });
    assert.equal(no.answer.ok, true);
    assert.ok((await step({ do: "look", records: no.records })).answer.centres[1].free.includes(harbour.free[3]), "a no gives the time back");
    assert.equal((await step({ do: "answer", origin: "https://evil.test", id: "x", yes: true, records })).answer.ok, false);
  });
  assert.deepEqual([...new Set(asked.map((item) => item.host))].sort(), IDS.map((id) => `${id}.test`).sort(), "never the care site");
  assert.ok(asked.every((item) => !/phone|LH-|who/.test(item.body)));
});

test("the page may talk only to its own server, and the desk's agent knows about it", async () => {
  const rule = json("vercel.json").headers.findLast((item) => new RegExp(`^${item.source}$`).test("/lights-out.html"));
  assert.match(rule.headers[0].value, /default-src 'none';.*connect-src 'self';/);
  const { store } = world();
  const desk = async (more) => (await scans(new Request("https://x.test/api/scans"), { SCAN_CENTRE: "harbour", ...more }, NOW)).json();
  assert.match(rules(await desk({ COPY_STORE: store })).when_a_hospital_website_is_down, /Never type the code/);
  assert.equal(rules(await desk({})).when_a_hospital_website_is_down, undefined);
});
