// HQ's figures, worked out from the records each time. Nothing is stored twice.
import { DEPARTMENTS } from "../../../shared/departments.js";
import { MINUTE } from "../../../shared/time.js";
import { DAY, acceptance, dayNumber, penalty, roadMinutes, usualDelay } from "./matching.js";

export const COVER_MIN = 20;
const KM = 10; // From the centre to the middle of each outer area.
const AREAS = [["Centre", 0, 0], ["North", 0, KM], ["East", KM, 0], ["South", 0, -KM], ["West", -KM, 0]];
const WHY = { applied: "Asked to join. Please start the checks.", checking: "The checks are not finished.", verified: "Verified, but patients can't find it yet." };
const KEPT = ["accepted", "arrived", "completed"];
const HELD = ["requested", ...KEPT, "missed"]; // A visit that takes, or took, a time.
const [BACK, AHEAD] = [6, 7]; // The days in the report, around today.

/** providers come with their place, and state is the network's records. */
export function figures(state, providers, now, zone) {
  const open = providers.filter((item) => item.stage === "live" && item.available);
  const kept = state.bookings.filter((item) => KEPT.includes(item.status));
  const total = providers.reduce((sum, item) => ({ accepted: sum.accepted + item.accepted, refused: sum.refused + item.refused }), { accepted: 0, refused: 0 });
  const tasks = state.tasks.filter((item) => !item.done);
  const today = dayNumber(now, zone);
  const count = (list, read) => list.reduce((map, item) => map.set(read(item), (map.get(read(item)) ?? 0) + 1), new Map());
  const perDay = count(state.bookings.filter((item) => HELD.includes(item.status)), (item) => dayNumber(item.slotStart, zone));
  const perCare = count(state.bookings, (item) => item.service);
  const perStatus = count(state.bookings, (item) => item.status);
  const attention = providers.flatMap((provider) => {
    if (WHY[provider.stage]) return [{ provider, why: WHY[provider.stage] }];
    const { why } = penalty(provider);
    return provider.stage === "live" && why ? [{ provider, why: `It ${why}.` }] : [];
  });
  return {
    bookings: state.bookings.length,
    today: perDay.get(today) ?? 0,
    waiting: perStatus.get("requested") ?? 0,
    wait: kept.length ? Math.round(kept.reduce((sum, item) => sum + (item.slotStart - item.askedAt) / MINUTE, 0) / kept.length) : null,
    acceptance: acceptance(total),
    open: open.length,
    tasks: tasks.length,
    lateTasks: tasks.filter((item) => item.due < now).length,
    attention,
    calls: state.callbacks.filter((item) => item.status === "waiting").sort((a, b) => a.callBy - b.callBy).map((item) => ({ ...item, late: item.callBy < now })),
    perDay: Array.from({ length: BACK + 1 + AHEAD }, (_, i) => ({ at: now + (i - BACK) * DAY, value: perDay.get(today + i - BACK) ?? 0, now: i === BACK })),
    perStatus,
    perCare: [...perCare].sort((a, b) => b[1] - a[1]),
    providers: providers.map((provider) => {
      const own = state.bookings.filter((item) => item.providerId === provider.id);
      const of = (status) => own.filter((item) => item.status === status).length;
      const ended = of("completed") + of("missed");
      return { id: provider.id, name: provider.name, visits: own.length, completed: of("completed"), missed: ended ? of("missed") / ended : null, accepted: acceptance(provider), delay: usualDelay(provider), lower: penalty(provider).minutes };
    }),
    areas: AREAS.map(([name, east, north]) => {
      const near = open.filter((item) => roadMinutes(Math.hypot(item.east - east, item.north - north)) <= COVER_MIN);
      return { name, all: near.length, general: near.filter((item) => item.services.includes("general")).length };
    }),
    missing: DEPARTMENTS.map(({ id }) => id).filter((id) => !open.some((item) => item.services.includes(id))),
  };
}
