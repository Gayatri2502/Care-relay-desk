/**
 * Lights-out help, at /api/copies on a scan centre's site. A hospital leaves a locked copy of its
 * coming scans here. When the hospital's own website is down, its manager opens the copy on this
 * centre's page (web/scans/lights-out.html) and moves the patients from there.
 *
 *   POST store    keeps a locked copy for two days. A newer one with the same number replaces it
 *   POST open     gives the locked copy back. Only the browser with the printed code can read it
 *   POST delete   throws it away
 *   POST look     every connected centre's free times, this one's too
 *   POST keep     keeps these times at their centres for a while
 *   POST answer   the patient said yes on the phone, so the time is booked. Or no, so it is free again
 *
 * This server never gets the code, a patient's number or a phone number: "look", "keep" and "answer" are
 * about times only. And it asks nothing of the hospital's website or of the care network's website,
 * because those are what may be down.
 *
 *   SCAN_URLS     the centres that this one can ask, with commas between them, its own address too
 *   a Blob store  see copy-store.js
 */
import { ScanCentres } from "../care/centres.js";
import { fromThisSite, plain } from "../http.js";
import { centreFrom } from "./centres.js";
import { KEEP, storeOf } from "./copy-store.js";

const MOST = 200_000; // Characters in one request.
const MOST_COPY = 40_000; // About 60 patients need a quarter of it.
const isId = (value) => typeof value === "string" && /^[\w-]{43}$/.test(value);
const isSealed = (value) => typeof value === "string" && value.length >= 40 && value.length <= MOST_COPY && /^[\w-]+$/.test(value);
const isPlaces = (list) => Array.isArray(list) && list.length > 0 && list.length <= 60
  && list.every((item) => typeof item?.origin === "string" && Number.isSafeInteger(item.at) && typeof item.contrast === "boolean" && typeof item.stepFree === "boolean");
/** Each centre's own sealed record of what it keeps for this caller. The page holds them. */
const recordsOf = (value) => Object.fromEntries(Object.entries(value && typeof value === "object" ? value : {}).filter(([, text]) => typeof text === "string").slice(0, 20));

const STEPS = {
  async store({ body, store, now }) {
    if (!isId(body.id) || !isSealed(body.sealed)) return null;
    if (!store.room(now)) return { ok: false, reason: "This centre can take no more copies today." };
    const until = now + KEEP;
    await store.put(body.id, { sealed: body.sealed, until });
    return { ok: true, until };
  },
  async open({ body, store, now }) {
    if (!isId(body.id)) return null;
    const copy = await store.get(body.id);
    return copy?.until > now ? { ok: true, ...copy } : { ok: false, reason: "No copy opens with this code. Please check each letter. A copy is kept for two days." };
  },
  async delete({ body, store }) {
    if (!isId(body.id)) return null;
    await store.delete(body.id);
    return { ok: true };
  },
  async look({ centres, records }) { return { ok: true, ...(await centres.look(records)) }; },
  async keep({ body, centres, records }) {
    if (!isPlaces(body.places)) return null;
    const kept = [];
    const wanted = Map.groupBy(body.places, (item) => item.origin);
    await Promise.all([...wanted].map(async ([origin, list]) => {
      const answers = await centres.keep(records, origin, list);
      for (const { at } of list) if (answers?.has(at)) kept.push({ origin, at, ...answers.get(at) });
    }));
    return { ok: true, kept };
  },
  async answer({ body, centres, records }) {
    if (typeof body.origin !== "string" || typeof body.id !== "string" || typeof body.yes !== "boolean") return null;
    if (body.yes) return centres.confirm(records, body.origin, body.id);
    return { ok: await centres.release(records, body.origin, [body.id]) };
  },
};
const FROM_ANYWHERE = ["store"]; // The hospital's server sends the copy. Everything else is for this centre's own page.

export async function copies(request, env = process.env, now = Date.now()) {
  const mine = centreFrom(env.SCAN_CENTRE);
  if (!mine || request.method !== "POST") return plain("Not found", 404);
  const store = storeOf(env);
  if (!store) return plain("This centre keeps no copies for hospitals.", 503);
  const sent = await request.text();
  let body = null;
  try { body = sent.length <= MOST ? JSON.parse(sent) : null; } catch { /* answered below */ }
  if (!body || !Object.hasOwn(STEPS, body.do)) return plain("This request is not in the expected format.", 400);
  if (!FROM_ANYWHERE.includes(body.do) && !fromThisSite(request)) return plain("Only this website can use this address.", 403);
  try {
    const records = recordsOf(body.records);
    const answer = await STEPS[body.do]({ body, store, now, records, centres: new ScanCentres({ env, now }) });
    if (!answer) return plain("This request is not in the expected format.", 400);
    return Response.json({ now, centre: mine.centre.name, answer, records }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Lights-out help failed:", error.name, error.message); // Neither holds anything about a patient.
    return plain("This is not working right now. Please try again in a moment.", 503);
  }
}
