// The scan centre's functions for its own agents. The runtime offers them as
// website_list_free_times and website_get_centre_rules.
import { rulesAction, timesAction } from "./js/times.js";

export function registerActions(actions) {
  actions.register(timesAction());
  actions.register(rulesAction());
}
