/**
 * How the care server talks to the scan centres, which are other organisations' websites.
 *
 *   SCAN_URLS   the addresses of their sites, with commas between them. Empty: no centre is connected.
 *
 * Only addresses from this setting are ever asked, so nobody can point the server somewhere else.
 * Whatever a centre answers is checked first: it is data from another organisation.
 */
import { MINUTE } from "../../web/shared/time.js";
import { DAY } from "../../web/care/js/network/matching.js";

const PATIENCE = 6000; // Milliseconds for one answer.
const text = (value, most) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, most) : "");
const number = (value, low, high) => (Number.isFinite(value) && value >= low && value <= high ? value : null);

export const scanUrls = (env) => (env.SCAN_URLS ?? "").split(",").map((item) => item.trim()).filter((item) => URL.canParse(item)).map((item) => new URL(item).origin);

/** The centre as we use it, or null when something in the answer is missing or impossible. */
function checked(origin, body, now) {
  const { centre } = body ?? {};
  const facts = {
    id: origin, host: new URL(origin).host, name: text(centre?.name, 80), area: text(centre?.area, 80), lat: number(centre?.lat, -85, 85), lon: number(centre?.lon, -180, 180), fee: number(centre?.fee, 0, 1_000_000),
    deal: body?.deal ? { usual: number(body.deal.usual, 0, 1_000_000), until: number(body.deal.until, now, now + DAY), added: number(body.deal.added, 0, 400) } : null,
    contrast: centre?.contrast === true, stepFree: centre?.stepFree === true, left: number(body?.left, 0, 100),
  };
  if (!facts.name || [facts.lat, facts.lon, facts.fee, facts.left, ...Object.values(facts.deal ?? {})].includes(null) || !Array.isArray(body.free) || typeof (body.record ?? "") !== "string") return null;
  return { ...facts, free: [...new Set(body.free)].filter((at) => Number.isSafeInteger(at) && at > now && at < now + 8 * DAY).slice(0, 400) };
}

/** Asks one centre. { ok, answer, centre, record }, or { ok: false } when no clear answer came. */
async function ask(origin, body, { send, now }) {
  try {
    const response = await send(new URL("/api/scans", origin), { method: "POST", redirect: "error", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(PATIENCE) });
    if (!response.ok) throw new Error(`answered ${response.status}`);
    const sent = await response.json();
    const centre = checked(origin, sent, now);
    if (!centre) throw new Error("sent something that we can't use");
    return { ok: true, answer: sent.answer ?? {}, centre, record: sent.record ?? "" };
  } catch (error) {
    console.error(`Scan centre ${new URL(origin).host}: ${error.message}`);
    return { ok: false };
  }
}

/**
 * The centres for one request. "records" is the part of the demo's records that belongs to the
 * centres: each one's sealed record of what it keeps for us. It changes only when a centre answered.
 */
export class ScanCentres {
  constructor({ env, now, send = globalThis.fetch }) { Object.assign(this, { urls: scanUrls(env), now, send }); }

  async #do(records, origin, body) {
    if (!this.urls.includes(origin)) return { ok: false };
    const reply = await ask(origin, { ...body, record: records[origin] ?? "" }, this);
    if (reply.ok) records[origin] = reply.record;
    return reply;
  }

  /**
   * Every centre at once: { centres, silent }. "silent" are the ones that did not answer. "offers"
   * are the centres' sealed group offers, by address. A centre that knows its offer counts it in,
   * and then has a "deal". One that is over counts for nothing.
   */
  async look(records, offers = {}) {
    const replies = await Promise.all(this.urls.map((origin) => this.#do(records, origin, { do: "look", offer: offers[origin] })));
    return { centres: replies.filter((item) => item.ok).map((item) => item.centre), silent: this.urls.filter((_, i) => !replies[i].ok).map((origin) => new URL(origin).host) };
  }

  /** wanted: [{ at, contrast, stepFree }]. Gives a Map of time to { ok, id, until }, or null when the centre did not answer. */
  async keep(records, origin, wanted, offer) {
    const { ok, answer } = await this.#do(records, origin, { do: "keep", offer, times: wanted.map(({ at, contrast, stepFree }) => ({ at, contrast, step_free: stepFree })) });
    if (!ok || !Array.isArray(answer.times)) return null;
    return new Map(answer.times.filter((item) => item?.ok === true && typeof item.id === "string" && item.id.length <= 40 && item.until > this.now).map(({ at, id, until }) => [at, { id, until: Math.min(until, at - MINUTE) }]));
  }

  /** { ok, reference }, or { ok: false, unclear } when nobody knows if the centre booked it. */
  async confirm(records, origin, id) {
    const { ok, answer } = await this.#do(records, origin, { do: "confirm", id });
    if (!ok) return { ok: false, unclear: true };
    return answer.ok === true && text(answer.reference, 30) ? { ok: true, reference: text(answer.reference, 30) } : { ok: false, unclear: false };
  }

  async release(records, origin, ids) { return (await this.#do(records, origin, { do: "release", ids })).ok; }
}
