import { availabilityProblems } from "../../shared/check-schema.js";
import { CLINIC_OPENS_IN, SITES } from "../../shared/config.js";
import { firstAnswer } from "./first-answer.js";

const base = new URL(SITES.clinic, document.baseURI);
// A page inside a sandboxed preview has the origin "null", which cannot be a target.
const sameOrigin = CLINIC_OPENS_IN === "frame";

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
   * Returns false when the browser blocked the window.
   */
  open(page, params, { onMessage, onClose }) {
    const url = new URL(page, base);
    url.search = new URLSearchParams(params);
    const surface = sameOrigin ? openFrame(url) : openWindow(url);
    if (!surface) return false;

    const listen = (event) => {
      // Trust a message only from the window we opened, on the clinic's exact origin.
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

function openWindow(url) {
  const left = Math.max(0, screenX + (outerWidth - 480) / 2);
  const top = Math.max(0, screenY + (outerHeight - 760) / 2);
  const popup = open(url, "clinic", `popup,width=480,height=760,left=${left},top=${top}`);
  if (!popup) return null;
  const closed = new Promise((resolve) => {
    const timer = setInterval(() => {
      if (popup.closed) { clearInterval(timer); resolve(); }
    }, 300);
  });
  return { target: () => popup, close: () => popup.close(), closed };
}

function openFrame(url) {
  const dialog = document.createElement("dialog");
  dialog.className = "clinic-frame";
  dialog.setAttribute("aria-label", "The clinic's own page");
  const frame = document.createElement("iframe");
  frame.src = url;
  frame.title = "The clinic's own page";
  dialog.append(frame);
  document.body.append(dialog);
  dialog.showModal();
  const closed = new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      resolve();
      // Removed after the last message has been read.
      setTimeout(() => dialog.remove(), 300);
    });
  });
  return { target: () => frame.contentWindow, close: () => dialog.close(), closed };
}
