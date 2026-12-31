import { BRAND } from "../../shared/config.js";
import { startGlass } from "../../shared/glass.js";
import { esc, fillBrand } from "../../shared/html.js";
import { clockText } from "../../shared/time.js";
import { HOLD_MS } from "./booking-store.js";
import { leave, openClinic, tell, wasOpened } from "./clinic.js";
import { demoClock } from "./clock.js";

const view = document.querySelector("#view");
const params = new URLSearchParams(location.search);
const slotId = params.get("slot") ?? "";
const code = params.get("code") ?? "";
const requestKey = crypto.randomUUID(); // One key for this window: repeats cannot book twice.
const backText = wasOpened ? "Go back" : "See all slots";

fillBrand(BRAND.clinic);
const clock = demoClock();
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

const facts = () => `<dl class="facts"><dt>Clinic</dt><dd>${esc(slot.clinic.name)}, ${esc(slot.clinic.place)}</dd><dt>Visit</dt><dd>Urgent examination</dd><dt>Pay at the clinic</dt><dd class="num">₹${slot.clinic.fee_inr}</dd></dl>`;

function showHold(booking) {
  show(`
    <form class="stack" id="form" novalidate>
      <div class="hold-top">
        <div><h1 tabindex="-1">Confirm ${clockText(slot.slotStart)}</h1><p class="lead">We are keeping this time for you.</p></div>
        <div class="ring" role="timer" aria-label="Seconds left to confirm">
          <svg viewBox="0 0 84 84" aria-hidden="true"><circle cx="42" cy="42" r="37"/><circle id="arc" cx="42" cy="42" r="37" pathLength="100"/></svg>
          <span class="num" id="left">90</span>
        </div>
      </div>
      <div class="card">${facts()}</div>
      <div class="field">
        <label for="name">What name should the front desk use?</label>
        <input id="name" name="name" maxlength="80" autocomplete="off" placeholder="For example, Asha" aria-describedby="name-note name-error">
        <p class="small" id="name-note">Any name works, so please don't use your own. We don't keep it.</p>
        <p class="error" id="name-error" role="alert" hidden>Please type a name to continue.</p>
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
      end("Your 90 seconds are up", "We let this time go, and nothing was booked. You can choose it again.");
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
    event.target.querySelector('[type="submit"]').setAttribute("aria-busy", "true");
    // From here until the answer, the care site must treat the result as unknown.
    tell("sending", { slotId });
    let result;
    try {
      result = await store.confirm(requestKey);
    } catch (error) {
      console.error("No answer to the booking", error);
      clearInterval(timer);
      return lookAgain(booking);
    }
    clearInterval(timer);
    if (!result.ok) {
      tell("expired", { slotId });
      return end("This was not booked", "Your 90 seconds had already passed. You can choose the time again.");
    }
    tell("confirmed", { slotId, reference: result.booking.reference });
    showDone(result.booking);
  });
  document.querySelector("#cancel").addEventListener("click", async () => {
    if (busy) return;
    await store.cancel(requestKey);
    tell("cancelled", { slotId });
    if (wasOpened) leave();
    else end("Nothing was booked", "You can come back and choose a time whenever you are ready.");
  });
}

/**
 * The answer was lost, so the slot may or may not be booked. Only look it up: asking to
 * book again could book twice.
 */
async function lookAgain(booking) {
  show('<div class="stack"><h1 tabindex="-1">Checking your booking</h1><p class="lead">The answer did not arrive. We are looking in our records. Please do not book again.</p></div>');
  let found;
  try {
    found = await store.find({ code, slotId });
  } catch (error) {
    console.error("The lookup failed", error);
  }
  if (found) {
    tell("confirmed", { slotId, reference: found.reference });
    return showDone(found);
  }
  // No booking on record, and too late for one to appear.
  if (found === null && Date.now() > booking.expiresAt + 5000) {
    tell("expired", { slotId });
    return end("This was not booked", "Our records have no booking, and the hold has ended. You can choose a slot again.");
  }
  show(`<div class="stack"><h1 tabindex="-1">We don't know yet</h1><p class="lead">Your time may or may not be booked. Please don't book again. Look again in a moment.</p>
    <div class="actions"><button class="button primary" type="button" id="again">Look again</button><button class="button" type="button" data-leave>${backText}</button></div></div>`);
  document.querySelector("#again").addEventListener("click", () => lookAgain(booking));
}

function showDone(booking) {
  show(`
    <div class="stack">
      <svg class="line tick" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.6"/><path d="m7.8 12.4 2.9 2.9 5.6-5.9"/></svg>
      <h1 tabindex="-1">Booked for ${clockText(slot.slotStart)}</h1>
      <div class="card stack"><div><p class="small">Your reference</p><p class="reference num">${esc(booking.reference)}</p></div>${facts()}</div>
      <p class="small">Visitor code ${esc(code)}</p>
      <button class="button primary wide" type="button" data-leave>${backText}</button>
    </div>`);
}

view.addEventListener("click", (event) => { if (event.target.closest("[data-leave]")) leave(); });

try {
  let slots;
  ({ slots, store } = await openClinic());
  slot = slots.find((item) => item.slotId === slotId);
  if (!slot || !/^[A-Z2-9]{6}$/.test(code)) {
    end("We can't find this time", "The link is incomplete or wrong. Nothing was booked.");
  } else if (slot.slotStart <= clock.now()) {
    tell("expired", { slotId });
    end("This time has passed", `It started at ${clockText(slot.slotStart)}, and it is now ${clockText(clock.now())}. Nothing was booked.`);
  } else {
    document.querySelector("#backdrop").textContent = clockText(slot.slotStart);
    const result = await store.hold({ code, slotId, requestKey });
    if (result.ok) {
      showHold(result.booking);
      // Closing the window lets the slot go at once, instead of after 90 seconds.
      addEventListener("pagehide", () => { if (!busy) store.cancel(requestKey); });
    } else {
      tell("taken", { slotId });
      end("This time is taken", "You may have it open in another window. Nothing new was booked.");
    }
  }
} catch (error) {
  console.error("The booking page could not start", error);
  end("Booking is unavailable", "We could not load this slot. Nothing was booked.");
}
startGlass();
