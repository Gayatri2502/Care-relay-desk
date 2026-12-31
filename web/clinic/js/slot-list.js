import { TEXT, list, object, withResult } from "../../shared/results.js";
import { clockText } from "../../shared/time.js";

/** The published slots as plain facts for an agent, from the site's own two files. */
export function slotList(files, clinics, { serviceCode, takenHere = [] }) {
  const matching = files.filter((file) => file.service_code === serviceCode);
  const publishedAt = matching.length ? clockText(Math.max(...matching.map((file) => Date.parse(file.generated_at)))) : null;
  const slots = matching
    .flatMap((file) => file.slots.map((slot) => ({
      slot_id: slot.slot_id,
      clinic: clinics[file.clinic_id].name,
      place: clinics[file.clinic_id].place,
      slot_time: clockText(Date.parse(slot.start)),
      fee: `₹${clinics[file.clinic_id].fee_inr}`,
      state: takenHere.includes(slot.slot_id) ? "taken" : slot.state,
    })))
    .sort((a, b) => a.slot_time.localeCompare(b.slot_time));
  const open = slots.filter(({ state }) => state === "open").map(({ clinic, slot_time: time, fee }) => `${clinic} ${time} ${fee}`);
  return {
    service_code: serviceCode,
    published_at: publishedAt,
    // The finished answer for another site's agent, so no AI call is needed to repeat the list.
    say_this: open.length ? `Open times today, published at ${publishedAt}: ${open.join(", ")}. A time is certain only once the clinic's page has confirmed it.` : "No clinic has an open time today.",
    slots,
    note: "This website is a demo. A slot is certain only once this site's page has confirmed it.",
  };
}

/** The one action, with the same name and input on this page and for other sites. */
export const slotAction = (execute, extra = {}) => withResult({
  name: "list_open_slots",
  effect: "read",
  description: "Read today's slots at the four clinics for one service, with place, start time, fee, state and when they were published. Offer only slots with state \"open\". It does not know where the visitor is. Changes nothing.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["service_code"],
    properties: {
      service_code: { type: "string", enum: ["urgent_exam"], description: "The service. This network offers urgent_exam only." },
    },
  },
  outputSchema: object({
    service_code: TEXT, published_at: TEXT, say_this: TEXT, note: TEXT,
    slots: list(object({ slot_id: TEXT, clinic: TEXT, place: TEXT, slot_time: TEXT, fee: TEXT, state: { type: "string", enum: ["open", "held", "booked", "taken", "closed"] } }, ["slot_id", "clinic", "slot_time", "fee", "state"])),
  }, ["service_code", "slots", "note"]),
  execute,
  ...extra,
});
