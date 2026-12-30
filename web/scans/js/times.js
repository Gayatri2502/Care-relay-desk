/**
 * This centre's own free times and rules, from its booking desk at /api/scans. The page, this
 * site's agents and other sites' agents all read them here, so they never say different things.
 */
import { TEXT, WHOLE, YES, list, object, withResult } from "../../shared/results.js";

const ADDRESS = new URL("../api/scans", import.meta.url);
const NOTE = "This website is a demo with an invented centre. A time is certain only once this centre has confirmed it to the hospital.";

export async function readDesk() {
  const response = await fetch(ADDRESS, { signal: AbortSignal.timeout(10_000) });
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

export const rules = ({ centre }) => ({
  centre: centre.name, area: centre.area, opens: centre.opens, closes: centre.closes, scan_minutes: centre.slotMin, notice_minutes: centre.noticeMin, fee: `₹${centre.fee}`,
  contrast: centre.contrast, step_free_entrance: centre.stepFree, kept_minutes: centre.keepMin, most_patients: centre.most,
  how_a_hospital_books: "The hospital's booking system asks this centre to keep a time. The patient says yes or no to the hospital. Only after a yes, the centre books the time and gives a reference.",
  privacy: "The centre gets the time, and if the scan needs contrast or a step-free entrance. It gets no name, age or reason for the scan.",
  note: NOTE,
});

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
  description: "Read this scan centre's rules: opening hours, fee, contrast, step-free entrance, notice, how long a time is kept, how many patients it takes from one hospital, and how a hospital books. It has no free times. Changes nothing.",
  outputSchema: object({ centre: TEXT, area: TEXT, opens: TEXT, closes: TEXT, scan_minutes: WHOLE, notice_minutes: WHOLE, fee: TEXT, contrast: YES, step_free_entrance: YES, kept_minutes: WHOLE, most_patients: WHOLE, how_a_hospital_books: TEXT, privacy: TEXT, note: TEXT }, ["centre", "opens", "closes", "fee", "contrast", "step_free_entrance"]),
  execute: async () => rules(await readDesk()),
  ...extra,
});
