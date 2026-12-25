import { BRAND } from "../../shared/config.js";
import { startGlass } from "../../shared/glass.js";
import { esc, fillBrand } from "../../shared/html.js";
import { clockText } from "../../shared/time.js";
import { HOLD_MS } from "./booking-store.js";
import { leave, openClinic, tell, wasOpened } from "./clinic.js";

const view = document.querySelector("#view");
const params = new URLSearchParams(location.search);
const slotId = params.get("slot") ?? "";
const code = params.get("code") ?? "";
const requestKey = crypto.randomUUID(); // One key for this window: repeats cannot book twice.
const backText = wasOpened ? "Back to the care site" : "See all slots";

fillBrand(BRAND.clinic);
let slot;
let store;
let timer;
let busy = false;

function show(html) {
  view.innerHTML = html;
  view.querySelector("h1")?.focus({ preventScroll: true });
}

const end = (title, text) => {
  clearInterval(timer);
  show(`<div class="stack"><h1 tabindex="-1">${esc(title)}</h1><p class="lead">${esc(text)}</p><button class="button primary wide" type="button" data-leave>${backText}</button></div>`);
};

const facts = () => `<dl class="facts"><dt>Clinic</dt><dd>${esc(slot.clinic.name)}, ${esc(slot.clinic.place)}</dd><dt>Service</dt><dd>Urgent examination</dd><dt>Fee at the clinic</dt><dd class="num">₹${slot.clinic.fee_inr}</dd></dl>`;

function showHold(booking) {
  show(`
    <form class="stack" id="form" novalidate>
      <div class="hold-top">
        <div><h1 tabindex="-1">Confirm ${clockText(slot.slotStart)}</h1><p class="lead">We are holding this slot for you.</p></div>
        <div class="ring" role="timer" aria-label="Time left on the hold">
          <svg viewBox="0 0 84 84" aria-hidden="true"><circle cx="42" cy="42" r="37"/><circle id="arc" cx="42" cy="42" r="37" pathLength="100"/></svg>
          <span class="num" id="left">90</span>
        </div>
      </div>
      <div class="card">${facts()}</div>
      <div class="field">
        <label for="name">Fictional name for the front desk</label>
        <input id="name" name="name" maxlength="80" autocomplete="off" placeholder="For example, Asha" aria-describedby="name-note name-error">
        <p class="small" id="name-note">Do not type a real name. It stays in this window: the care site gets only the booking reference.</p>
        <p class="error" id="name-error" role="alert" hidden>Type a fictional name to continue.</p>
      </div>
      <div class="actions">
        <button class="button primary" type="submit">Confirm booking</button>
        <button class="button" type="button" id="cancel">Cancel</button>
      </div>
    </form>
    <p class="sr" role="status" id="warn"></p>`);

  const tick = () => {
    const left = Math.max(booking.expiresAt - Date.now(), 0);
    const seconds = Math.ceil(left / 1000);
    document.querySelector("#left").textContent = seconds;
    document.querySelector("#arc").style.strokeDashoffset = 100 - (left / HOLD_MS) * 100;
    document.querySelector(".ring").classList.toggle("low", seconds <= 20);
    if (seconds === 20) document.querySelector("#warn").textContent = "20 seconds left.";
    if (!left && !busy) {
      tell("expired", { slotId });
      end("The hold has ended", "The 90 seconds passed, so the slot is free again. Nothing was booked.");
    }
  };
  tick();
  timer = setInterval(tick, 250);

  const input = document.querySelector("#name");
  document.querySelector("#form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const empty = !input.value.trim();
    input.setAttribute("aria-invalid", String(empty));
    document.querySelector("#name-error").hidden = !empty;
    if (empty) return input.focus();
    if (busy) return;
    busy = true;
    // From here until the answer, the care site must treat the result as unknown.
    tell("sending", { slotId });
    const result = await store.confirm(requestKey);
    clearInterval(timer);
    if (!result.ok) {
      tell("expired", { slotId });
      return end("This was not booked", "The hold had already ended. Choose the slot again.");
    }
    tell("confirmed", { slotId, reference: result.booking.reference });
    showDone(result.booking);
  });
  document.querySelector("#cancel").addEventListener("click", async () => {
    if (busy) return;
    await store.cancel(requestKey);
    tell("cancelled", { slotId });
    if (wasOpened) leave();
    else end("Nothing was booked", "You let the slot go. Someone else can take it now.");
  });
}

function showDone(booking) {
  show(`
    <div class="stack">
      <svg class="line tick" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.6"/><path d="m7.8 12.4 2.9 2.9 5.6-5.9"/></svg>
      <h1 tabindex="-1">Booked for ${clockText(slot.slotStart)}</h1>
      <div class="card stack"><div><p class="small">Your reference</p><p class="reference num">${esc(booking.reference)}</p></div>${facts()}</div>
      <p class="small">Demo code ${esc(code)}. This is a simulated booking.</p>
      <button class="button primary wide" type="button" data-leave>${backText}</button>
    </div>`);
}

view.addEventListener("click", (event) => { if (event.target.closest("[data-leave]")) leave(); });

try {
  let slots;
  ({ slots, store } = await openClinic());
  slot = slots.find((item) => item.slotId === slotId);
  if (!slot || !/^[A-Z2-9]{6}$/.test(code)) {
    end("This slot does not exist", "The link is incomplete or wrong. Nothing was booked.");
  } else {
    document.querySelector("#backdrop").textContent = clockText(slot.slotStart);
    const result = await store.hold({ code, slotId, requestKey });
    if (result.ok) {
      showHold(result.booking);
      // Closing the window lets the slot go at once, instead of after 90 seconds.
      addEventListener("pagehide", () => { if (!busy) store.cancel(requestKey); });
    } else {
      tell("taken", { slotId });
      end("This slot is taken", "It is already held or booked under your demo code. Nothing new was booked.");
    }
  }
} catch (error) {
  console.error("The booking page could not start", error);
  end("Booking is unavailable", "We could not load this slot. Nothing was booked.");
}
startGlass();
