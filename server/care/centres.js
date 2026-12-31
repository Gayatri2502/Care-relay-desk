/**
 * How the care server talks to the scan centres, which are other organisations' websites.
 *
 *   SCAN_URLS   the addresses of their sites, with commas between them. Empty: no centre is connected.
 *
 *   MORE_CENTRES   centres that joined with the kit (kit/README.md), as JSON:
 *                  [{ "id": "river", "name": "River Stone Imaging", "url": "https://..." }]
 *
 * Only addresses from these settings are ever asked, so nobody can point the server somewhere else.
 * Whatever a centre answers is checked first: it is data from another organisation.
 */
import { MINUTE } from "../../web/shared/time.js";
import { DAY } from "../../web/care/js/network/matching.js";
import { makePass } from "./ledger.js";

const PATIENCE = 6000; // Milliseconds for one answer.
const text = (value, most) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, most) : "");
const number = (value, low, high) => (Number.isFinite(value) && value >= low && value <= high ? value : null);

const isIds = (list) => Array.isArray(list) && list.every((id) => typeof id === "string" && id.length <= 40);

/** [{ id, name, url }]. One wrong entry stops the build (scripts/addresses.mjs), so here it is only left out. */
export function moreCentres(env) {
  let list;
  try { list = JSON.parse(env.MORE_CENTRES || "[]"); } catch { return []; }
  return (Array.isArray(list) ? list : []).filter((item) => /^[a-z][a-z0-9]{1,19}$/.test(item?.id) && /^[\p{L}\p{N}][\p{L}\p{N} .,'&-]{1,59}$/u.test(item.name) && URL.canParse(item.url)).map(({ id, name, url }) => ({ id, name, url: new URL(url).origin }));
}
export const scanUrls = (env) => [...new Set([...(env.SCAN_URLS ?? "").split(",").map((item) => item.trim()).filter((item) => URL.canParse(item)).map((item) => new URL(item).origin), ...moreCentres(env).map((item) => item.url)])];

/** The centre as we use it, or null when something in the answer is missing or impossible. */
export function checked(origin, body, now) {
  const { centre } = body ?? {};
  const facts = {
    id: origin, host: new URL(origin).host, name: text(centre?.name, 80), area: text(centre?.area, 80), lat: number(centre?.lat, -85, 85), lon: number(centre?.lon, -180, 180), fee: number(centre?.fee, 0, 1_000_000),
    deal: body?.deal ? { usual: number(body.deal.usual, 0, 1_000_000), until: number(body.deal.until, now, now + DAY), added: number(body.deal.added, 0, 400) } : null,
    member: /^[a-z][a-z0-9-]{1,30}$/.test(centre?.id) ? `centre:${centre.id}` : "", down: body?.down === undefined ? 0 : number(body.down, now, now + 8 * DAY),
    extra: body?.priority ? { places: number(body.priority.places, 1, 20), times: Array.isArray(body.priority.times) ? body.priority.times.slice(0, 400) : [] } : null,
    contrast: centre?.contrast === true, stepFree: centre?.stepFree === true, left: number(body?.left, 0, 100),
  };
  if (!facts.name || !facts.member || [facts.lat, facts.lon, facts.fee, facts.left, facts.down, facts.extra?.places, ...Object.values(facts.deal ?? {})].includes(null) || !Array.isArray(body.free) || typeof (body.record ?? "") !== "string") return null;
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
    return { ok: true, answer: sent.answer ?? {}, centre, record: sent.record ?? "", lost: isIds(sent.lost) ? sent.lost : [] };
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
  constructor({ env, now, send = globalThis.fetch }) { Object.assign(this, { env, urls: scanUrls(env), now, send }); }

  async #do(records, origin, body) {
    if (!this.urls.includes(origin)) return { ok: false };
    const reply = await ask(origin, { ...body, record: records[origin] ?? "" }, this);
    if (reply.ok) records[origin] = reply.record;
    return reply;
  }

  /** The ledger's word for an organisation that helped others: { id, name, places }. */
  pass(who) { return makePass(this.env, who, this.now); }

  /**
   * Every centre at once: { centres, silent }. "silent" are the ones that did not answer. "offers"
   * are the centres' sealed group offers, by address. A centre that knows its offer counts it in,
   * and then has a "deal". One that is over counts for nothing.
   * "pass" opens the times for helpers, and a centre that believes it has an "extra" then.
   */
  async look(records, offers = {}, pass = "") {
    const replies = await Promise.all(this.urls.map((origin) => this.#do(records, origin, { do: "look", offer: offers[origin], pass })));
    return { centres: replies.filter((item) => item.ok).map((item) => item.centre), silent: this.urls.filter((_, i) => !replies[i].ok).map((origin) => new URL(origin).host) };
  }

  /** wanted: [{ at, contrast, stepFree }]. Gives a Map of time to { ok, id, until }, or null when the centre did not answer. */
  async keep(records, origin, wanted, offer, pass = "") {
    const { ok, answer } = await this.#do(records, origin, { do: "keep", offer, pass, times: wanted.map(({ at, contrast, stepFree }) => ({ at, contrast, step_free: stepFree })) });
    if (!ok || !Array.isArray(answer.times)) return null;
    return new Map(answer.times.filter((item) => item?.ok === true && typeof item.id === "string" && item.id.length <= 40 && item.until > this.now).map(({ at, id, until }) => [at, { id, until: Math.min(until, at - MINUTE) }]));
  }

  /** { ok, reference }, or { ok: false, unclear } when nobody knows if the centre booked it. */
  async confirm(records, origin, id) {
    const { ok, answer } = await this.#do(records, origin, { do: "confirm", id });
    if (!ok) return { ok: false, unclear: true };
    return answer.ok === true && text(answer.reference, 30) ? { ok: true, reference: text(answer.reference, 30) } : { ok: false, unclear: false };
  }

  /** For the demo: this centre's own scanner fails. Gives the ids of our times there that are lost, or null. */
  async fail(records, origin) {
    if (!this.urls.includes(origin)) return null;
    const { ok, lost } = await this.#do(records, origin, { do: "break" });
    return ok ? lost : null;
  }

  /** Leaves a hospital's locked copy with every centre that keeps copies. Gives [{ name, url, until }]. */
  async store({ id, sealed }) {
    const answers = await Promise.all(this.urls.map(async (origin) => {
      try {
        const response = await this.send(new URL("/api/copies", origin), { method: "POST", redirect: "error", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ do: "store", id, sealed }), signal: AbortSignal.timeout(PATIENCE) });
        if (!response.ok) return null; // Most centres keep no copies.
        const { centre, answer } = await response.json();
        const until = number(answer?.until, this.now, this.now + 8 * DAY);
        return answer?.ok === true && text(centre, 80) && until ? { name: text(centre, 80), url: origin, until } : null;
      } catch (error) {
        console.error(`Scan centre ${new URL(origin).host} did not take the copy: ${error.message}`);
        return null;
      }
    }));
    return answers.filter(Boolean);
  }

  async release(records, origin, ids) { return (await this.#do(records, origin, { do: "release", ids })).ok; }
}
