// What other agent sites may read here. The runtime loads this file in a hidden frame on
// this site when a visitor of another site agrees to contact it.
//
// It is open to every site, because data/availability.json and the home page already show
// the same facts to anyone. It shares no write: a booking always happens in this site's
// own window, where the visitor confirms it.
import { stepsAction } from "../js/booking-steps.js";
import { slotAction, slotList } from "../js/slot-list.js";

const read = (path) => fetch(new URL(`../data/${path}`, import.meta.url)).then((response) => {
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return response.json();
});

export function registerActions(actions) {
  actions.register(stepsAction({ availability: "bridge", callerOrigins: ["*"] }));
  actions.register(slotAction(async ({ service_code: serviceCode }) => {
    const [files, clinics] = await Promise.all([read("availability.json"), read("clinics.json")]);
    return slotList(files, clinics, { serviceCode });
  }, { availability: "bridge", callerOrigins: ["*"] }));
}
