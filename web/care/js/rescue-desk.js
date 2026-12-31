/**
 * The page where a hospital's rescue desk talks with the scan centres' agents. It opens in a pop-up
 * of the hospital's panel, which gives it numbers and times only: this page never gets a patient's
 * name. The panel also asks the server for every plan, because this page has no sign-in of its own.
 *
 * Opened by itself, it shows an example, and says so.
 */
import { TEXT, WHOLE, YES, list, object, withResult } from "../../shared/results.js";
import { longText } from "../../shared/time-zone.js";

const HOUR = 3_600_000;
const written = (at) => new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(at);
const example = (now) => ({ example: true, patients: 8, from: written(now + HOUR), to: written(now + 40 * HOUR), contrast: 3, step_free: 2, centres: [] });
const people = (n) => (n === 1 ? "1 patient" : `${n} patients`);

/** Questions to the panel around this page, and its answers. Only this site's own pages count. */
export function askPanel(win = window) {
  const waiting = new Map();
  let last = 0;
  win.addEventListener("message", ({ source, origin, data }) => {
    if (source !== win.parent || origin !== win.location.origin || !waiting.has(data?.answerTo)) return;
    waiting.get(data.answerTo)(data.answer);
    waiting.delete(data.answerTo);
  });
  return (ask, details = {}) => new Promise((resolve) => {
    last += 1;
    waiting.set(last, resolve);
    win.parent.postMessage({ rescue: ask, id: last, details }, win.location.origin);
  });
}

/** What two plans mean for the hospital, in words. */
export function compared({ before, after, deals, silent = [] }) {
  const plan = ({ placed, shift, drive, fee }) => `${people(placed)} with a new time, on average ${longText(shift)} away from the old one, with a drive of ${longText(drive)}, for ₹${fee} each`;
  const better = after.placed > before.placed || (after.placed === before.placed && after.minutes <= before.minutes && after.fee <= before.fee && (after.minutes < before.minutes || after.fee < before.fee));
  const used = deals.filter((item) => item.used);
  return {
    ok: true, better, plan_now: plan(before), plan_with_offers: plan(after), offers_used: used.map((item) => `${item.name}: ${people(item.used)}`), ...(silent.length && { did_not_answer: silent }),
    say_this: `With the group offers: ${plan(after)}. The plan now: ${plan(before)}. ${better ? "So the offers make the plan better." : "So the offers do not make the plan better in every way."} Nothing has changed yet. To take the new plan, press "Use this plan".`,
  };
}

export class RescueDesk extends EventTarget {
  need = null;
  centres = []; // [{ key, id, name, host, state, offer }]. "id" is the centre's address.
  comparison = null; // The server's two plans, before and after.
  offers = {}; // The centres' sealed offers: { group_offer_pine: "..." }. One stays until the centre makes a new one.

  constructor({ panel = null, now = Date.now } = {}) {
    super();
    Object.assign(this, { panel, now });
  }
  #changed() { this.dispatchEvent(new Event("change")); }

  /** "partners" are the centres that this site's own agent file names: [{ key, id, name, host }]. */
  async open(partners) {
    this.need = this.panel ? await this.panel("need") : example(this.now());
    const known = this.need?.centres ?? [];
    // A centre whose own scanner failed is not in the hospital's list, so nobody asks it.
    this.centres = partners.filter((item) => !known.length || known.some((one) => one.id === item.id)).map((item) => ({ ...item, ...known.find((one) => one.id === item.id), state: "", offer: null }));
    this.#changed();
  }
  centre(id) { return this.centres.find((item) => item.id === id || item.host === id); }
  mark(id, state, offer = null) {
    const centre = this.centre(id);
    if (!centre) return;
    Object.assign(centre, { state, offer });
    this.#changed();
  }
  /** After the agents' work: who was asked and did not answer. */
  rest() {
    for (const item of this.centres) if (item.state === "asked") item.state = "silent";
    this.#changed();
  }

  keep(offers = {}) { Object.assign(this.offers, offers); }
  /** The sealed offers by the centre's address, as the server wants them. */
  get #byAddress() { return Object.fromEntries(this.centres.filter((item) => this.offers[`group_offer_${item.key}`]).map((item) => [item.id, this.offers[`group_offer_${item.key}`]])); }

  async compare(offers) {
    this.keep(offers);
    const known = this.#byAddress;
    if (!Object.keys(known).length) return { ok: false, reason: "No centre has made a group offer yet. Ask the centres first." };
    if (!this.panel) return { ok: false, reason: "This is an example without a real plan, so there is nothing to compare. A hospital opens this page from its own panel." };
    const answer = await this.panel("compare", { offers: known });
    this.comparison = answer.ok ? { ...answer, ...compared(answer) } : null;
    this.#changed();
    return this.comparison ?? { ok: false, reason: answer.reason };
  }
  /** The manager takes the plan. The panel closes this page then. */
  use() { return this.panel("use", { offers: this.#byAddress }); }
}

const NOTHING = { type: "object", properties: {}, additionalProperties: false };
export const rescueActions = (desk) => [
  withResult({
    name: "get_rescue_need", effect: "read", inputSchema: NOTHING,
    description: "Read what the hospital's patients need as a group: how many have to move, the two times, how many need contrast or a step-free entrance, and which centres are connected. It has no names. Changes nothing.",
    outputSchema: object({ ok: YES, reason: TEXT, what_failed: TEXT, patients: WHOLE, from: TEXT, to: TEXT, need_contrast: WHOLE, need_step_free: WHOLE, need_a_call_now: WHOLE, centres: list(TEXT), help_ledger: TEXT, example: TEXT }, ["ok"]),
    async execute() {
      const { need } = desk;
      if (!need?.patients) return { ok: false, reason: "No patient has to move right now." };
      return {
        ok: true, what_failed: need.broke ?? "CT scanner", patients: need.patients, from: need.from, to: need.to, need_contrast: need.contrast, need_step_free: need.step_free, need_a_call_now: need.call ?? 0,
        centres: desk.centres.map((item) => item.name), ...(need.priority && { help_ledger: need.priority }), ...(need.example && { example: "These numbers are an example, not a real hospital's plan. Say so." }),
      };
    },
  }),
  withResult({
    name: "compare_offers", effect: "read", inputSchema: NOTHING, slyData: { reads: ["group_offer_pine", "group_offer_kettle", "group_offer_harbour"] },
    description: "After the scan centres answered: work out the plan with their group offers, and compare it with the plan now. It takes the offers by itself. Changes nothing.",
    outputSchema: object({ ok: YES, reason: TEXT, say_this: TEXT, better: YES, plan_now: TEXT, plan_with_offers: TEXT, offers_used: list(TEXT), did_not_answer: list(TEXT) }, ["ok"]),
    execute: async (_, { slyData } = {}) => desk.compare(slyData),
  }),
];

/** One desk for the page and for the runtime's copy of the actions. */
export const desk = new RescueDesk({ panel: globalThis.window && window.parent !== window ? askPanel() : null });
