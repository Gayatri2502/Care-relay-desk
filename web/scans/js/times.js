/**
 * This centre's own free times and rules, from its booking desk at /api/scans. The page, this
 * site's agents and other sites' agents all read them here, so they never say different things.
 */
import { TEXT, WHOLE, YES, list, object, withResult } from "../../shared/results.js";

const ADDRESS = new URL("../api/scans", import.meta.url);
const NOTE = "This website is a demo with an invented centre. A time is certain only once this centre has confirmed it to the hospital.";

/** "group" is { patients, from, to } for a group offer. Asking never changes anything there. */
export async function readDesk(group) {
  const response = await fetch(group ? `${ADDRESS}?${new URLSearchParams(group)}` : ADDRESS, { signal: AbortSignal.timeout(10_000) });
  if (response.status === 400) throw new Error("The times must be written as 2026-12-30 14:00, and the second one must be later than the first one");
  if (!response.ok) throw new Error(`The booking desk answered ${response.status}`);
  return response.json();
}

/** [{ day: "Tuesday 29 December", times: [{ at, text: "09:00" }] }], in the centre's own time zone. */
export function days({ free, centre: { zone } }) {
  const day = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: zone });
  const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: zone });
  const found = new Map();
  for (const at of free) {
    const name = day.format(at).replace(",", "");
    found.set(name, [...(found.get(name) ?? []), { at, text: clock.format(at) }]);
  }
  return [...found].map(([name, times]) => ({ day: name, times }));
}

export const freeTimes = (desk) => {
  const all = days(desk).map(({ day, times }) => ({ day, times: times.map((item) => item.text) }));
  const [first] = all;
  return {
    centre: desk.centre.name, area: desk.centre.area, days: all, note: NOTE,
    say_this: first ? `${desk.centre.name}: the next free scan times are ${first.day}, ${first.times.slice(0, 4).join(", ")}. A time is certain only once the centre has confirmed it to the hospital.` : `${desk.centre.name} has no free scan time in the next two days.`,
  };
};

export const rules = ({ centre, copies }) => ({
  centre: centre.name, area: centre.area, opens: centre.opens, closes: centre.closes, scan_minutes: centre.slotMin, notice_minutes: centre.noticeMin, fee: `₹${centre.fee}`,
  contrast: centre.contrast, step_free_entrance: centre.stepFree, kept_minutes: centre.keepMin, most_patients: centre.most,
  how_a_hospital_books: "The hospital's booking system asks this centre to keep a time. The patient says yes or no to the hospital. Only after a yes, the centre books the time and gives a reference.",
  privacy: "The centre gets the time, and if the scan needs contrast or a step-free entrance. It gets no name, age or reason for the scan.",
  ...(copies && { when_a_hospital_website_is_down: "This centre keeps locked copies of other hospitals' coming scans, and cannot read them. The hospital's manager opens lights-out.html on this website and types the printed recovery code there. Never type the code into this chat." }),
  note: NOTE,
});

/** What the centre can do for a group. The booking desk decides, by its own rules. */
export function groupOffer({ centre, group, answer }) {
  const facts = { centre: centre.name, contrast: centre.contrast, step_free_entrance: centre.stepFree, note: NOTE };
  if (!answer.ok) return { ok: false, ...facts, reason: `A group offer starts at ${group} patients. The normal free times are for everyone.` };
  const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: centre.zone });
  const cannot = [!centre.contrast && "do scans with contrast", !centre.stepFree && "offer a step-free entrance"].filter(Boolean).join(" or ");
  const result = { ok: true, ...facts, extra_times: answer.times.length, group_fee: `₹${answer.fee}`, usual_fee: `₹${answer.usual}`, most_patients: answer.most, valid_until: clock.format(answer.until) };
  return {
    ...result,
    say_this: `${centre.name} can take up to ${answer.most} of your patients for ₹${answer.fee} each instead of ₹${answer.usual}, and opens ${answer.times.length} times that are not on its public list. ${cannot ? `It cannot ${cannot}. ` : ""}The offer ends at ${result.valid_until}, and nothing is kept yet.`,
    sly_data: { [OFFER_KEY]: answer.code },
  };
}
/** The sealed offer goes around every AI model, from this centre's agent to the page that asked. */
const OFFER_KEY = "group_offer_demo-centre-id";

const NOTHING = { type: "object", properties: {}, additionalProperties: false };
export const timesAction = (extra = {}) => withResult({
  name: "list_free_times", effect: "read", inputSchema: NOTHING,
  description: "Read this scan centre's free CT scan times for the next two days, by day. It has no rules and no fee. Changes nothing.",
  outputSchema: object({ centre: TEXT, area: TEXT, say_this: TEXT, days: list(object({ day: TEXT, times: list(TEXT) }, ["day", "times"])), note: TEXT }, ["centre", "days", "note"]),
  execute: async () => freeTimes(await readDesk()),
  ...extra,
});
export const rulesAction = (extra = {}) => withResult({
  name: "get_centre_rules", effect: "read", inputSchema: NOTHING,
  description: "Read this scan centre's rules: opening hours, fee, contrast, step-free entrance, notice, how long a time is kept, how many patients it takes from one hospital, how a hospital books, and what a hospital does here when its own website is down. It has no free times. Changes nothing.",
  outputSchema: object({ centre: TEXT, area: TEXT, opens: TEXT, closes: TEXT, scan_minutes: WHOLE, notice_minutes: WHOLE, fee: TEXT, contrast: YES, step_free_entrance: YES, kept_minutes: WHOLE, most_patients: WHOLE, how_a_hospital_books: TEXT, privacy: TEXT, when_a_hospital_website_is_down: TEXT, note: TEXT }, ["centre", "opens", "closes", "fee", "contrast", "step_free_entrance"]),
  execute: async () => rules(await readDesk()),
  ...extra,
});
const HOW_MANY = { type: "integer", minimum: 0, maximum: 60 };
const WHEN = { type: "string", minLength: 16, maxLength: 16 };
export const offerAction = (extra = {}) => withResult({
  name: "get_group_offer", effect: "read", slyData: { writes: [OFFER_KEY] },
  description: "Work out what this scan centre can do for a hospital that has to move several patients at once: a lower fee, more places, and extra times that are not on the public list. Keeps nothing and books nothing.",
  inputSchema: {
    type: "object", additionalProperties: false, required: ["patients", "from", "to"],
    properties: {
      patients: { ...HOW_MANY, minimum: 1, description: "How many patients the hospital has to move." },
      from: { ...WHEN, description: "The earliest time, as 2026-12-30 14:00." }, to: { ...WHEN, description: "The latest time, as 2026-12-31 20:00." },
    },
  },
  outputSchema: object({ ok: YES, centre: TEXT, reason: TEXT, say_this: TEXT, extra_times: WHOLE, group_fee: TEXT, usual_fee: TEXT, most_patients: WHOLE, contrast: YES, step_free_entrance: YES, valid_until: TEXT, note: TEXT }, ["ok", "centre", "contrast", "step_free_entrance"]),
  execute: async ({ patients, from, to }) => groupOffer(await readDesk({ patients, from, to })),
  ...extra,
});
