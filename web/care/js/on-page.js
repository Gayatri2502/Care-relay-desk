// Steps on the page that the assistant's pointer shows (shared/agent-hand.js).
import { STILL, STOPPED, Stopped } from "../../shared/agent-hand.js";

/** The assistant's pointer. It shows each step on the page, and does nothing in the tests. */
export const handOf = (page) => page.hand ?? STILL;

/** Steps that the visitor can stop. After a stop nothing more happens, and the agent hears why. */
export async function drive(page, steps) {
  try {
    return await handOf(page).run(() => steps(handOf(page)));
  } catch (error) {
    if (error instanceof Stopped) return { ok: false, reason: STOPPED };
    throw error;
  }
}

/** Only shows something. What the answer says never depends on it. */
export const show = async (page, steps) => { await drive(page, steps); };

/** For a selector: ids are ours, and anything else is left out. */
export const safe = (id) => String(id).replace(/[^\w.-]/g, "");
