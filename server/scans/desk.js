/**
 * One scan centre's own booking desk, at /api/scans on that centre's site.
 *
 *   GET                 the centre, its rules and its free times. Any site may read this.
 *   GET ?patients=      a group offer for so many patients, "from" and "to" two times: more times and
 *                       a lower fee. It keeps nothing, so asking changes nothing
 *   POST look           the same, and what this caller already has
 *   POST keep           keeps up to a few times for a while. Nothing is booked yet
 *   POST confirm        books a kept time, and gives a reference
 *   POST release        lets a kept or booked time go
 *   POST break          for the demo only: this centre's own scanner fails now, for this caller. Every
 *                       coming time of the caller is lost, and each later answer says so
 *
 * The centre never gets a name, an age or a reason for the scan: only the time, and if the scan
 * needs contrast or a step-free entrance.
 *
 * What a caller has is in a "record" that only this centre can open and change (AES-256-GCM). The
 * caller keeps it and sends it with each request, so the demo needs no database here, and visitors
 * never see each other's times. A caller could send an old record again, so a real centre keeps
 * its bookings in its own database instead.
 *
 * An offer is a sealed text too. Whoever sends it with a look or a keep gets what it says, until it
 * ends. The centre reads its own words back, so nobody on the way can change a time or a fee.
 *
 * A "pass" is a signed text from the network's help ledger. It says that an organisation took other
 * organisations' patients, and has extra places now that its own machine failed. The centre checks
 * the signature itself, and then opens the times that it keeps back for helpers.
 *
 *   SCAN_CENTRE   pine, kettle or harbour: which centre this server is. Or a new centre's own settings as JSON:
 *                 see kit/README.md
 *   SCAN_KEY      32 random bytes in base64 (secret), a different one for each centre
 *   LEDGER_URL    the site whose help ledger this centre believes. Empty: helpers get no extra times
 */
import { randomInt, randomUUID } from "node:crypto";
import { MINUTE } from "../../web/shared/time.js";
import { ALL_DAYS, DAY, dayNumber, minuteOfDay, numbersFrom, openTimes } from "../../web/care/js/network/matching.js";
import { readPass } from "../care/ledger.js";
import { plain } from "../http.js";
import { Vault } from "../vault.js";
import { CENTRES, centreFrom } from "./centres.js";
import { storeOf } from "./copy-store.js";

const ZONE = "Asia/Kolkata";
const AHEAD = 2 * DAY;
const MOST_BODY = 60_000;
const OFFER_MIN = 120; // How long a group offer lasts.
const DOWN = 36 * 60 * MINUTE; // How long a broken scanner is out of use in the demo.
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // None that look alike.
const refuse = (reason) => ({ ok: false, reason });

export class Desk {
  constructor(id, { record = null, offer = null, pass = null, centre = CENTRES[id], now = Date.now() } = {}) {
    Object.assign(this, { id, now, centre, offer: offer?.until > now ? offer : null, pass, down: record?.down > now ? record.down : 0 });
    // A time that was over yesterday matters to nobody.
    this.items = (record?.items ?? []).filter((item) => item.at > now - DAY);
    // Nobody confirmed it in time, so it is free again.
    for (const item of this.items) if (item.status === "kept" && item.until <= now) item.status = "over";
  }

  /** The centre's own patients: the same invented ones for every caller, so its calendar looks used. */
  #taken(at) { return this.#luck(at)() < this.centre.busy; }
  /** Not on the list, but still free: the centre holds it back for a day like this. */
  #heldBack(at) {
    const next = this.#luck(at);
    return next() < this.centre.busy && next() < this.centre.group.held;
  }
  /** Neither on the list nor in a group offer: the centre keeps it for organisations that helped others. */
  #forHelpers(at) {
    const next = this.#luck(at);
    return next() < this.centre.busy && next() >= this.centre.group.held && next() < this.centre.forHelpers;
  }
  #luck(at) { return numbersFrom(dayNumber(at, ZONE) * 1440 + minuteOfDay(at, ZONE) + this.id.length * 7919); }
  #held(at) { return this.items.some((item) => item.at === at && ["kept", "booked"].includes(item.status)); }

  #open() {
    if (this.down) return [];
    const { opens, closes, slotMin, noticeMin } = this.centre;
    const calendar = { id: this.id, name: "", services: ["scan"], opens, closes, slotMin, noticeMin, doctors: [{ id: "", services: ["scan"], days: ALL_DAYS, opens, closes, active: true, closed: [] }] };
    return openTimes(calendar, { now: this.now, zone: ZONE, limit: Infinity, ahead: AHEAD }).map((item) => item.at).filter((at) => !this.#held(at));
  }
  free() { return this.#open().filter((at) => !this.#taken(at) || this.offer?.times.includes(at) || (this.pass && this.#forHelpers(at))); }
  /** What the pass adds here, so the caller can say what the help was worth. */
  get priority() { return this.pass && { places: this.pass.places, times: this.#open().filter((at) => this.#forHelpers(at)) }; }

  /** What the centre can do for this many patients between two times. */
  makeOffer({ patients, from, to }) {
    const { group, fee } = this.centre;
    if (patients < group.from) return refuse("too_few");
    const times = this.#open().filter((at) => at >= from && at <= to && this.#heldBack(at)).slice(0, 40);
    return { ok: true, times, fee: group.fee, usual: fee, most: group.most, until: this.now + OFFER_MIN * MINUTE };
  }

  /** How many more times this caller may have here. */
  get left() { return this.down ? 0 : Math.max(0, (this.offer?.most ?? this.centre.most) + (this.pass?.places ?? 0) - this.items.filter((item) => ["kept", "booked"].includes(item.status) && item.at > this.now).length); }

  facts() {
    const { busy: _, colour: __, group: ___, forHelpers: ____, ...centre } = this.centre;
    return { id: this.id, ...centre, ...(this.offer && { fee: this.offer.fee }), zone: ZONE };
  }

  /** Each time is kept or refused by itself, with a reason, so one taken time does not stop the others. */
  keep(wanted) {
    const free = new Set(this.free());
    return wanted.map(({ at, contrast, step_free: stepFree }) => {
      const no = (reason) => ({ at, ok: false, reason });
      if (contrast && !this.centre.contrast) return no("no_contrast");
      if (stepFree && !this.centre.stepFree) return no("steps");
      if (!free.has(at)) return no("taken");
      if (!this.left) return no("too_many");
      const item = { id: randomUUID(), at, status: "kept", until: Math.min(this.now + this.centre.keepMin * MINUTE, at - MINUTE), reference: "" };
      this.items.push(item);
      free.delete(at);
      return { at, ok: true, id: item.id, until: item.until };
    });
  }

  /** Asking twice gives the same reference. */
  confirm(id) {
    const item = this.items.find((one) => one.id === id);
    if (item?.status === "booked") return { ok: true, at: item.at, reference: item.reference };
    if (item?.status !== "kept") return refuse("not_kept");
    item.status = "booked";
    item.reference = `${this.id.toUpperCase()}-${Array.from({ length: 5 }, () => LETTERS[randomInt(LETTERS.length)]).join("")}`;
    return { ok: true, at: item.at, reference: item.reference };
  }

  /** The caller's coming times that this centre cannot keep any more. */
  get lost() { return this.items.filter((item) => item.status === "lost").map((item) => item.id); }
  break() {
    this.down = this.now + DOWN;
    for (const item of this.items) if (["kept", "booked"].includes(item.status) && item.at > this.now && item.at < this.down) item.status = "lost";
    return { ok: true };
  }

  release(ids) {
    for (const item of this.items) if (ids.includes(item.id) && ["kept", "booked"].includes(item.status)) item.status = "released";
    return { ok: true };
  }
}

const isWanted = (list) => Array.isArray(list) && list.length > 0 && list.length <= 40
  && list.every((item) => Number.isSafeInteger(item?.at) && typeof item.contrast === "boolean" && typeof item.step_free === "boolean");
/** "2026-12-30 14:00" on this centre's clock, or null. */
const readTime = (text) => { const at = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(text) ? Date.parse(`${text.replace(" ", "T")}:00+05:30`) : NaN; return Number.isFinite(at) ? at : null; };
const isGroup = ({ patients, from, to }) => Number.isInteger(patients) && patients > 0 && patients <= 60 && readTime(from) !== null && readTime(to) > readTime(from);
const isIds = (list) => Array.isArray(list) && list.length <= 60 && list.every((id) => typeof id === "string" && id.length <= 40);

const keys = new Map(); // The ledger's public key, for ten minutes.
/** What the pass says, once the ledger's own signature on it is checked. Any doubt: no extra times. */
async function passOf(text, env, now) {
  if (!text || !URL.canParse(env.LEDGER_URL ?? "")) return null;
  const address = new URL("/api/care/ledger", env.LEDGER_URL).href;
  try {
    if (!(keys.get(address)?.until > now)) {
      const response = await fetch(address, { redirect: "error", signal: AbortSignal.timeout(3000) });
      if (!response.ok) throw new Error(`answered ${response.status}`);
      keys.set(address, { key: (await response.json()).key, until: now + 10 * MINUTE });
    }
    return readPass(text, keys.get(address).key, now);
  } catch (error) {
    console.error(`The help ledger could not be read: ${error.message}`);
    return null;
  }
}

export async function scans(request, env = process.env, now = Date.now()) {
  const mine = centreFrom(env.SCAN_CENTRE);
  if (!mine) return plain("Not found", 404);
  const { id, centre } = mine;
  const reply = (desk, more = {}, headers = {}) => Response.json({ version: 1, now, centre: desk.facts(), free: desk.free(), left: desk.left, ...(desk.down && { down: desk.down }), ...more }, { headers: { "Cache-Control": "no-store", ...headers } });
  const asked = new URL(request.url).searchParams;
  if (request.method === "GET" && asked.has("patients")) {
    if (!env.SCAN_KEY) return plain("This centre cannot make offers yet: SCAN_KEY is missing.", 503);
    const need = { patients: Number(asked.get("patients") || NaN), from: asked.get("from") ?? "", to: asked.get("to") ?? "" };
    if (!isGroup(need)) return plain("This request is not in the expected format.", 400);
    const desk = new Desk(id, { centre, now });
    const made = desk.makeOffer({ patients: need.patients, from: readTime(need.from), to: readTime(need.to) });
    const code = made.ok ? { code: new Vault(env.SCAN_KEY).lock(made, `scan centre ${id} offer`).toString("base64url") } : {};
    return Response.json({ version: 1, now, centre: desk.facts(), group: desk.centre.group.from, answer: { ...made, ...code } }, { headers: { "Cache-Control": "no-store" } });
  }
  if (request.method === "GET") return reply(new Desk(id, { centre, now }), { copies: Boolean(storeOf(env)) }, { "Access-Control-Allow-Origin": "*" });
  if (request.method !== "POST") return plain("Not found", 404);
  if (!env.SCAN_KEY) return plain("This centre cannot take bookings yet: SCAN_KEY is missing.", 503);

  const sent = await request.text();
  let body = null;
  try { body = sent.length <= MOST_BODY ? JSON.parse(sent) : null; } catch { /* answered below */ }
  if (!body || typeof body !== "object" || typeof (body.record ?? "") !== "string" || typeof (body.offer ?? "") !== "string" || typeof (body.pass ?? "") !== "string") return plain("This request is not in the expected format.", 400);
  const vault = new Vault(env.SCAN_KEY);
  const place = `scan centre ${id}`;
  const record = body.record ? vault.unlock(Buffer.from(body.record, "base64"), place) : { items: [] };
  if (!record) return plain("This record is not from this centre.", 409);
  const offer = body.offer ? vault.unlock(Buffer.from(body.offer, "base64url"), `${place} offer`) : null;
  if (body.offer && !offer) return plain("This offer is not from this centre.", 409);
  const desk = new Desk(id, { centre, record, offer, pass: await passOf(body.pass, env, now), now });
  const answer = {
    look: () => ({ ok: true }),
    keep: () => (isWanted(body.times) ? { ok: true, times: desk.keep(body.times) } : null),
    confirm: () => (typeof body.id === "string" ? desk.confirm(body.id) : null),
    release: () => (isIds(body.ids) ? desk.release(body.ids) : null),
    break: () => desk.break(),
  };
  const done = Object.hasOwn(answer, body.do) ? answer[body.do]() : null;
  if (!done) return plain("This request is not in the expected format.", 400);
  return reply(desk, { answer: done, ...(desk.offer && { deal: { usual: desk.centre.fee, until: desk.offer.until, added: desk.offer.times.length } }), ...(desk.priority && { priority: desk.priority }), lost: desk.lost, record: vault.lock({ items: desk.items, down: desk.down }, place).toString("base64") });
}
