// The scan centre's functions for its own agents. The runtime offers them as
// website_list_free_times, website_get_centre_rules and website_get_group_offer.
import { offerAction, rulesAction, timesAction } from "./js/times.js";

export function registerActions(actions) {
  actions.register(timesAction());
  actions.register(rulesAction());
  actions.register(offerAction());
}
