// What other agent sites may read here, in a hidden frame, once their visitor agreed to it. It is
// open to every site, because the home page shows the same facts to anyone. It shares no write:
// only a hospital's booking system can keep or book a time, through /api/scans.
import { offerAction, rulesAction, timesAction } from "../js/times.js";

const OPEN = { availability: "bridge", callerOrigins: ["*"] };

export function registerActions(actions) {
  actions.register(timesAction(OPEN));
  actions.register(rulesAction(OPEN));
  actions.register(offerAction(OPEN));
}
