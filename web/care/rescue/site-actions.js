// The rescue desk's functions for its agents. The runtime offers them as website_get_rescue_need
// and website_compare_offers.
import { desk, rescueActions } from "../js/rescue-desk.js";

export function registerActions(actions) {
  for (const action of rescueActions(desk)) actions.register(action);
}
