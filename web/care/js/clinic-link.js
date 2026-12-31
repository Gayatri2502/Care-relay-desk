import { availabilityProblems } from "../../shared/check-schema.js";
import { PREVIEW, SITES } from "../../shared/config.js";
import { firstAnswer } from "./first-answer.js";
import { frameSheet } from "./frame-sheet.js";

const base = new URL(SITES.clinic, document.baseURI);
// A page inside a sandboxed preview has the origin "null", which cannot be a target.
const sameOrigin = PREVIEW;

/** Our own copy of the format, so a clinic cannot change the rules that check its file. */
let schema = null;
const readSchema = () => (schema ??= fetch(new URL("../../shared/availability.schema.json", import.meta.url))
  .then((response) => response.json())
  .catch((error) => { schema = null; throw error; }));

/** Everything the care site knows about talking to the clinic's site. */
export const clinicLink = {
  home: base.href,
  host: base.host,

  /**
   * Reads the clinic's published open slots. Throws when the clinic cannot be reached or
   * when its file does not match the format, so no part of a wrong file is ever used.
   */
  async openSlots(serviceCode) {
    const files = await firstAnswer(async (signal) => {
      const response = await fetch(new URL("data/availability.json", base), {
        // Never sends cookies to another site; the one-address preview needs its own.
        credentials: "same-origin", signal,
      });
      if (!response.ok) throw new Error(`Clinic answered ${response.status}`);
      return response.json();
    });
    const problems = availabilityProblems(await readSchema(), files);
    if (problems.length) throw new Error(`The clinic's file does not match the format: ${problems[0]}`);
    return files
      .filter((file) => file.service_code === serviceCode)
      .flatMap((file) => file.slots
        .filter((slot) => slot.state === "open")
        .map((slot) => ({
          slotId: slot.slot_id, clinicId: file.clinic_id, slotStart: Date.parse(slot.start),
          generatedAt: Date.parse(file.generated_at),
        })));
  },

  /**
   * Opens one of the clinic's own pages and reports what it says.
   *
   * onMessage gets the clinic's messages. onClose runs once, when the visitor leaves.
   * Returns false when one of them is open already.
   */
  open(page, params, { onMessage, onClose }) {
    const url = new URL(page, base);
    url.search = new URLSearchParams(params);
    const surface = openFrame(url);
    if (!surface) return false;

    const listen = (event) => {
      // Trust a message only from the frame we opened, on the clinic's exact origin.
      if (event.source !== surface.target()) return;
      if (!sameOrigin && event.origin !== base.origin) return;
      if (event.data?.from !== "clinic") return;
      if (event.data.type === "done") surface.close();
      else onMessage(event.data);
    };
    addEventListener("message", listen);
    surface.closed.then(() => {
      // Let a last message arrive before we decide that there was none.
      setTimeout(() => { removeEventListener("message", listen); onClose(); }, 150);
    });
    return true;
  },
};

/** The clinic's own page, in a pop-up inside this page. Its address keeps it apart from ours. */
function openFrame(url) {
  if (document.querySelector("dialog.clinic-frame[open]")) return null;
  return frameSheet(url, "The clinic's own page");
}
