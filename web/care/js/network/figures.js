// HQ's figures, worked out from the records each time. Nothing is stored twice.
import { DEPARTMENTS } from "../../../shared/departments.js";
import { MINUTE } from "../../../shared/time.js";
import { acceptance, penalty, roadMinutes } from "./matching.js";

export const COVER_MIN = 20;
const KM = 10; // From the centre to the middle of each outer area.
const AREAS = [["Centre", 0, 0], ["North", 0, KM], ["East", KM, 0], ["South", 0, -KM], ["West", -KM, 0]];
const WHY = { applied: "Asked to join. Please start the checks.", checking: "The checks are not finished.", verified: "Verified, but patients can't find it yet." };

/** providers come with their place, and state is the network's records. */
export function figures(state, providers, now) {
  const open = providers.filter((item) => item.stage === "live" && item.available);
  const kept = state.bookings.filter((item) => ["accepted", "arrived", "completed"].includes(item.status));
  const total = providers.reduce((sum, item) => ({ accepted: sum.accepted + item.accepted, refused: sum.refused + item.refused }), { accepted: 0, refused: 0 });
  const tasks = state.tasks.filter((item) => !item.done);
  const attention = providers.flatMap((provider) => {
    if (WHY[provider.stage]) return [{ provider, why: WHY[provider.stage] }];
    const { why } = penalty(provider);
    return provider.stage === "live" && why ? [{ provider, why: `It ${why}.` }] : [];
  });
  return {
    bookings: state.bookings.length,
    waiting: state.bookings.filter((item) => item.status === "requested").length,
    wait: kept.length ? Math.round(kept.reduce((sum, item) => sum + (item.slotStart - item.askedAt) / MINUTE, 0) / kept.length) : null,
    acceptance: acceptance(total),
    tasks: tasks.length,
    lateTasks: tasks.filter((item) => item.due < now).length,
    attention,
    areas: AREAS.map(([name, east, north]) => {
      const near = open.filter((item) => roadMinutes(Math.hypot(item.east - east, item.north - north)) <= COVER_MIN);
      return { name, all: near.length, general: near.filter((item) => item.services.includes("general")).length };
    }),
    missing: DEPARTMENTS.map(({ id }) => id).filter((id) => !open.some((item) => item.services.includes(id))),
  };
}
