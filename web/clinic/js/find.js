import { BRAND } from "../../shared/config.js";
import { startGlass } from "../../shared/glass.js";
import { esc, fillBrand } from "../../shared/html.js";
import { clockText } from "../../shared/time.js";
import { leave, openClinic, tell, wasOpened } from "./clinic.js";
import { demoClock } from "./clock.js";

fillBrand(BRAND.clinic);
demoClock();
const view = document.querySelector("#view");
const params = new URLSearchParams(location.search);
const clean = (name) => (params.get(name) ?? "").trim().toUpperCase();
const [code, reference, slotId] = [clean("code"), clean("ref"), clean("slot")];
const back = `<button class="button primary wide" type="button" data-leave>${wasOpened ? "Go back" : "See all slots"}</button>`;

view.addEventListener("click", (event) => { if (event.target.closest("[data-leave]")) leave(); });
try {
  const { slots, store } = await openClinic();
  const booking = await store.find({ code, reference, slotId });
  const slot = slots.find((item) => item.slotId === booking?.slotId);
  if (booking && slot) {
    document.querySelector("#backdrop").textContent = clockText(slot.slotStart);
    tell("found", { slotId: slot.slotId, reference: booking.reference });
    view.innerHTML = `<div class="stack"><h1 tabindex="-1">We have your booking</h1>
      <div><p class="small">Reference</p><p class="reference num">${esc(booking.reference)}</p></div>
      <dl class="facts"><dt>Clinic</dt><dd>${esc(slot.clinic.name)}, ${esc(slot.clinic.place)}</dd><dt>Time</dt><dd class="num">${clockText(slot.slotStart)}</dd><dt>Status</dt><dd>Confirmed</dd></dl>${back}</div>`;
  } else {
    tell("not_found", { slotId });
    view.innerHTML = `<div class="stack"><h1 tabindex="-1">No booking found</h1><p class="lead">We have nothing under that reference and visitor code. Please check both and try again.</p>${back}</div>`;
  }
} catch (error) {
  // An error is not an answer, so the care site is told nothing.
  console.error("The lookup failed", error);
  view.innerHTML = `<div class="stack"><h1 tabindex="-1">The lookup is unavailable</h1><p class="lead">We could not check your booking. Please do not book again yet.</p>${back}</div>`;
}
view.querySelector("h1").focus({ preventScroll: true });
startGlass();
