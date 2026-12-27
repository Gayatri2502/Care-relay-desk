import { markProblems, missingIn } from "./sheet.js";

const running = new Set();

/**
 * Runs what one button or form asks for. It waits only for its own answer: the rest of the page
 * keeps working, and a second press on the same button does nothing. A form with an empty field
 * that it needs is not sent.
 *
 * Returns { ok, reason, field }, or null when nothing ran.
 */
export async function press(key, work, { from = null, form = null } = {}) {
  if (running.has(key)) return null;
  if (form) {
    const missing = missingIn(form);
    markProblems(form, missing);
    if (missing.length) return null;
  }
  const answer = work();
  if (!(answer instanceof Promise)) return answer;
  running.add(key);
  const pressed = form?.querySelector('[type="submit"]') ?? from;
  pressed?.setAttribute("aria-busy", "true");
  try {
    return await answer;
  } catch (error) {
    console.error(error);
    return { ok: false, reason: "Something went wrong on this page. Please load it again.", field: "" };
  } finally {
    running.delete(key);
    pressed?.removeAttribute("aria-busy");
  }
}
