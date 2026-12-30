/**
 * One scan centre's own booking desk, at /api/scans on that centre's site.
 *
 *   GET                 the centre, its rules and its free times. Any site may read this.
 *   POST look           the same, and what this caller already has
 *   POST keep           keeps up to a few times for a while. Nothing is booked yet
 *   POST confirm        books a kept time, and gives a reference
 *   POST release        lets a kept or booked time go
 *
 * The centre never gets a name, an age or a reason for the scan: only the time, and if the scan
 * needs contrast or a step-free entrance.
 *
 * What a caller has is in a "record" that only this centre can open and change (AES-256-GCM). The
 * caller keeps it and sends it with each request, so the demo needs no database here, and visitors
 * never see each other's times. A caller could send an old record again, so a real centre keeps
 * its bookings in its own database instead.
 *
 *   SCAN_CENTRE   pine, kettle or harbour: which centre this server is
 *   SCAN_KEY      32 random bytes in base64 (secret), a different one for each centre
 */
import { randomInt, randomUUID } from "node:crypto";
import { MINUTE } from "../../web/shared/time.js";
import { ALL_DAYS, DAY, dayNumber, minuteOfDay, numbersFrom, openTimes } from "../../web/care/js/network/matching.js";
import { plain } from "../http.js";
import { Vault } from "../vault.js";
import { CENTRES } from "./centres.js";

const ZONE = "Asia/Kolkata";
const AHEAD = 2 * DAY;
const MOST_BODY = 60_000;
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // None that look alike.
const refuse = (reason) => ({ ok: false, reason });

export class Desk {
  constructor(id, { record = null, now = Date.now() } = {}) {
    Object.assign(this, { id, now, centre: CENTRES[id] });
    // A time that was over yesterday matters to nobody.
    this.items = (record?.items ?? []).filter((item) => item.at > now - DAY);
    // Nobody confirmed it in time, so it is free again.
    for (const item of this.items) if (item.status === "kept" && item.until <= now) item.status = "over";
  }

  /** The centre's own patients: the same invented ones for every caller, so its calendar looks used. */
  #taken(at) {
    const seed = dayNumber(at, ZONE) * 1440 + minuteOfDay(at, ZONE) + this.id.length * 7919;
    return numbersFrom(seed)() < this.centre.busy;
  }
  #held(at) { return this.items.some((item) => item.at === at && ["kept", "booked"].includes(item.status)); }

  free() {
    const { opens, closes, slotMin, noticeMin } = this.centre;
    const calendar = { id: this.id, name: "", services: ["scan"], opens, closes, slotMin, noticeMin, doctors: [{ id: "", services: ["scan"], days: ALL_DAYS, opens, closes, active: true, closed: [] }] };
    return openTimes(calendar, { now: this.now, zone: ZONE, limit: Infinity, ahead: AHEAD }).map((item) => item.at).filter((at) => !this.#taken(at) && !this.#held(at));
  }

  /** How many more times this caller may have here. */
  get left() { return Math.max(0, this.centre.most - this.items.filter((item) => ["kept", "booked"].includes(item.status) && item.at > this.now).length); }

  facts() {
    const { busy: _, colour: __, ...centre } = this.centre;
    return { id: this.id, ...centre, zone: ZONE };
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

  release(ids) {
    for (const item of this.items) if (ids.includes(item.id) && ["kept", "booked"].includes(item.status)) item.status = "released";
    return { ok: true };
  }
}

const isWanted = (list) => Array.isArray(list) && list.length > 0 && list.length <= 40
  && list.every((item) => Number.isSafeInteger(item?.at) && typeof item.contrast === "boolean" && typeof item.step_free === "boolean");
const isIds = (list) => Array.isArray(list) && list.length <= 60 && list.every((id) => typeof id === "string" && id.length <= 40);

export async function scans(request, env = process.env, now = Date.now()) {
  const id = env.SCAN_CENTRE ?? "";
  if (!Object.hasOwn(CENTRES, id)) return plain("Not found", 404);
  const reply = (desk, more = {}, headers = {}) => Response.json({ version: 1, now, centre: desk.facts(), free: desk.free(), left: desk.left, ...more }, { headers: { "Cache-Control": "no-store", ...headers } });
  if (request.method === "GET") return reply(new Desk(id, { now }), {}, { "Access-Control-Allow-Origin": "*" });
  if (request.method !== "POST") return plain("Not found", 404);
  if (!env.SCAN_KEY) return plain("This centre cannot take bookings yet: SCAN_KEY is missing.", 503);

  const sent = await request.text();
  let body = null;
  try { body = sent.length <= MOST_BODY ? JSON.parse(sent) : null; } catch { /* answered below */ }
  if (!body || typeof body !== "object" || typeof (body.record ?? "") !== "string") return plain("This request is not in the expected format.", 400);
  const vault = new Vault(env.SCAN_KEY);
  const place = `scan centre ${id}`;
  const record = body.record ? vault.unlock(Buffer.from(body.record, "base64"), place) : { items: [] };
  if (!record) return plain("This record is not from this centre.", 409);
  const desk = new Desk(id, { record, now });
  const answer = {
    look: () => ({ ok: true }),
    keep: () => (isWanted(body.times) ? { ok: true, times: desk.keep(body.times) } : null),
    confirm: () => (typeof body.id === "string" ? desk.confirm(body.id) : null),
    release: () => (isIds(body.ids) ? desk.release(body.ids) : null),
  };
  const done = Object.hasOwn(answer, body.do) ? answer[body.do]() : null;
  if (!done) return plain("This request is not in the expected format.", 400);
  return reply(desk, { answer: done, record: vault.lock({ items: desk.items }, place).toString("base64") });
}
