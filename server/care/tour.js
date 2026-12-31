/**
 * The guided demo's address: /api/care/tour. A visitor walks through one rescue without signing in.
 *
 * It takes the same steps as the panels, with the same rules (rescue.js) and the same scan centres.
 * Two things are different:
 *   - Its records are always new and its own. They travel with each request, encrypted, and never
 *     touch the database, a panel's demo or a sign-in.
 *   - The visitor only says which step comes next. Which hospital, machine and patient it is about
 *     is fixed here, so this address opens nothing else.
 */
import { fromThisSite, plain } from "../http.js";
import { Vault } from "../vault.js";
import { ScanCentres } from "./centres.js";
import { listFor } from "./lights-out.js";
import { Network } from "./network.js";
import { VIEWS, offersOf } from "./panels.js";
import * as rescue from "./rescue.js";
import { DemoInBrowser } from "./store.js";

const HOSPITAL = "p03";
const SCANNER = "p03-ct";
const PATIENT = "u02"; // The one whose phone the visitor sees. Somebody else, when there is no new time for this one.
const MOST = 400_000; // Characters in one request.
const refuse = (reason) => ({ ok: false, reason, field: "" });

const planOf = (state) => state.rescues.findLast((item) => item.providerId === HOSPITAL && item.status !== "closed");
/** The visit that the patient in this demo was asked about. */
function askedVisit(state) {
  const asked = planOf(state)?.items.filter((item) => ["offered", "accepted", "refused"].includes(item.status)) ?? [];
  return asked.find((item) => item.patientId === PATIENT) ?? asked[0];
}

const STEPS = {
  start: async () => ({ ok: true }),
  reportBroken: ({ network, centres }) => rescue.report(network, HOSPITAL, { id: SCANNER, until: "tomorrow" }, centres),
  compareOffers: ({ network, id, body, centres }) => rescue.compare(network, HOSPITAL, { id, offers: offersOf(body.offers) }, centres),
  useOffers: ({ network, id, body, centres }) => rescue.improve(network, HOSPITAL, { id, offers: offersOf(body.offers) }, centres),
  approvePlan: ({ network, id, centres }) => rescue.approve(network, HOSPITAL, { id }, centres),
  /** The centre that took this patient breaks down too. */
  centreBreaks: ({ network, id, centres }) => rescue.again(network, HOSPITAL, { id, origin: askedVisit(network.state)?.place.id }, centres),
  /** For lights-out.html: the list that the hospital's browser locks. It has no names. */
  listToLock: async ({ network, now }) => ({ ok: true, list: listFor(network.state, HOSPITAL, now) }),
  /** The locked list goes to the centres that keep copies. This server cannot read it, and never gets the code. */
  async storeCopy({ body, centres }) {
    if (typeof body.id !== "string" || typeof body.sealed !== "string") return refuse("There is nothing to store.");
    const kept = await centres.store(body);
    return kept.length ? { ok: true, kept } : refuse("No scan centre could take the copy right now. Please try again in a moment.");
  },
  async answerOffer({ network, body, centres }) {
    const visit = askedVisit(network.state);
    return visit ? rescue.reply(network, visit.patientId, { id: visit.bookingId, yes: body.yes === true }, centres) : refuse("Nobody was asked yet.");
  },
};

/** What the hospital sees, and what one patient sees on the phone. */
function viewOf(state, now) {
  const visit = askedVisit(state);
  const person = visit && state.patients.find((item) => item.id === visit.patientId);
  return {
    centre: state.centre, ...VIEWS.partner(state, HOSPITAL, now),
    guest: visit ? { name: person.name, status: visit.status, bookingId: visit.bookingId } : null,
    offers: visit ? VIEWS.patient(state, visit.patientId).offers : [],
  };
}

export async function tour(request, env = process.env, now = Date.now()) {
  if (request.method !== "POST") return plain("Not found", 404);
  if (!fromThisSite(request)) return plain("Only this website can use this address.", 403);
  if (!env.PATIENT_DATA_KEY) return plain("The demo is not set up yet: PATIENT_DATA_KEY is missing.", 503);
  try {
    const sent = await request.text();
    if (sent.length > MOST) return plain("This demo is full. Please start it again.", 413);
    let body;
    try { body = JSON.parse(sent); } catch { body = null; }
    if (!body || typeof body !== "object" || Array.isArray(body)) return plain("This request is not in the expected format.", 400);
    if (typeof body.do !== "string" || !Object.hasOwn(STEPS, body.do)) return plain("Not found", 404);

    const store = new DemoInBrowser({ vault: new Vault(env.PATIENT_DATA_KEY), records: body.do === "start" ? "" : body.records, purpose: "care tour" });
    const network = new Network({ state: (await store.read()).state, clock: () => now });
    await network.tick();
    const answer = network.isNew && body.do !== "start" ? refuse("This demo is over. Please start it again.")
      : await STEPS[body.do]({ network, body, now, id: planOf(network.state)?.id ?? "", centres: new ScanCentres({ env, now }) });
    await store.write(network.state);
    return Response.json({ answer, now, session: null, demo: [], view: viewOf(network.state, now), ...store.reply() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("The guided demo failed:", error.code ?? error.name); // Never the details.
    return plain("This is not working right now. Please try again in a moment.", 503);
  }
}
