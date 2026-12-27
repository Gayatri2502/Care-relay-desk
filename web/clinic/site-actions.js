// The clinic site's functions for its own agents. The runtime offers them as
// website_list_open_slots and website_get_booking_steps.
import { stepsAction } from "./js/booking-steps.js";
import { openClinic, ownCode } from "./js/clinic.js";
import { slotAction, slotList } from "./js/slot-list.js";

export function registerActions(actions) {
  actions.register(stepsAction());
  actions.register(slotAction(async ({ service_code: serviceCode }) => {
    const { files, clinics, slots, store } = await openClinic();
    // A slot that this visitor already holds or booked is not open for them.
    const open = new Set((await store.openSlots(ownCode())).map((slot) => slot.slotId));
    const takenHere = slots.map((slot) => slot.slotId).filter((id) => !open.has(id));
    return slotList(files, clinics, { serviceCode, takenHere });
  }));
}
