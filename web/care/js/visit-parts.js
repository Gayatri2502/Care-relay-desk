// How all three panels show a visit. One status has one name everywhere, so a patient, a provider
// and headquarters always talk about the same thing.
import { esc } from "../../shared/html.js";

/** [tone, words] */
export const STATUS = {
  requested: ["wait", "Waiting for an answer"], accepted: ["good", "Confirmed"], arrived: ["now", "Checked in"], completed: ["off", "Completed"],
  missed: ["late", "Missed"], declined: ["late", "Declined"], expired: ["late", "Not answered"], cancelled: ["off", "Cancelled"],
  moved: ["off", "Moved to another place"],
};
export const statusTag = (status) => `<span class="tag ${STATUS[status][0]}">${STATUS[status][1]}</span>`;
export const statusOptions = Object.entries(STATUS).map(([id, [, label]]) => [id, label]);

/** A patient asks for a time or books it. The other steps have the name of their status. */
const DID = { requested: "Asked for", accepted: "Booked" };
const BY = { patient: "by the patient", provider: "by the provider", HQ: "by headquarters" };
/** What happened to a visit, step by step. "when" writes a time. */
export function timeline(booking, when) {
  let before = null;
  const steps = (booking.changes ?? []).map((item) => {
    const moved = before && item.slotStart && before.slotStart && item.slotStart !== before.slotStart;
    before = item.slotStart ? item : before;
    return `<li><span class="num small">${esc(when(item.at))}</span> <span><b>${moved ? `Moved to ${esc(when(item.slotStart))}` : (item.by === "patient" && DID[item.status]) || STATUS[item.status][1]}</b>${BY[item.by] ? ` <span class="small">${BY[item.by]}</span>` : ""}</span></li>`;
  });
  return `<ol class="line-list">${steps.join("")}</ol>`;
}
