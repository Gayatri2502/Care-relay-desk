import { BRAND } from "../../shared/config.js";
import { startGlass } from "../../shared/glass.js";
import { esc, fillBrand } from "../../shared/html.js";
import { clockText } from "../../shared/time.js";
import { DistrictMap } from "./map.js";
import { Page } from "./page.js";
import { toneOf, views } from "./views.js";

const $ = (selector) => document.querySelector(selector);
const STEPS = [["area", "Area"], ["instruction", "Doctor"], ["compare", "Clinics"], ["receipt", "Booking"]];

const data = await fetch("data/clinics.json").then((response) => response.json());
export const page = new Page(data);
const map = new DistrictMap($("#map"), { onPick: pickFromMap });
const wide = matchMedia("(min-width: 961px)");

function render({ moved = false } = {}) {
  const view = $("#view");
  // Drawing the view again removes the focused button, so remember it by what it does.
  const active = view.contains(document.activeElement) ? document.activeElement : null;
  const again = active?.id ? `#${CSS.escape(active.id)}`
    : active?.dataset.do ? `[data-do="${active.dataset.do}"]${active.dataset.value ? `[data-value="${CSS.escape(active.dataset.value)}"]` : ""}` : null;

  view.innerHTML = views[page.step](page);
  renderSteps();
  renderClock();
  renderMap();

  if (moved) {
    view.style.animation = "none";
    void view.offsetWidth; // Restarts the arrival animation.
    view.style.animation = "";
    $(".scroller").scrollTop = 0;
    if (!wide.matches) scrollTo({ top: 0 });
    view.querySelector("h1")?.focus({ preventScroll: true });
  } else if (active) {
    (view.querySelector(again) ?? view.querySelector("h1"))?.focus({ preventScroll: true });
  }
  if (page.step !== "area") $("#announce").textContent = view.querySelector("h1")?.textContent ?? "";
}

function renderSteps() {
  const current = STEPS.findIndex(([id]) => id === page.step);
  $("#steps").innerHTML = STEPS.map(([id, label], i) => {
    const back = i < current && !page.booking;
    return `<li class="${i < current ? "done" : ""}" ${i === current ? 'aria-current="step"' : ""}>${back ? `<button type="button" data-do="goTo" data-value="${id}">${esc(label)}</button>` : esc(label)}</li>`;
  }).join("");
}

function renderClock() {
  const time = clockText(page.clock.now());
  $("#clock-text").textContent = time;
  $("#clock-big").textContent = time;
  $("#clock-locked").hidden = !page.booking;
  $("#clock-forward").disabled = Boolean(page.booking) || page.clock.now() >= page.deadline;
  $("#clock-reset").disabled = Boolean(page.booking);
}

let mapKey = "";
function renderMap() {
  const results = page.step === "compare" && page.slotsState === "ready" ? page.results() : [];
  const chosen = page.booking?.clinicId ?? (results[0]?.ok ? results[0].clinicId : null);
  const clinics = page.data.clinics.map((clinic) => {
    const result = results.find((item) => item.clinicId === clinic.id);
    const booked = page.booking?.clinicId === clinic.id;
    return {
      ...clinic,
      tone: booked ? "good" : result ? toneOf(result) : "plain",
      slotStart: booked ? page.booking.slotStart : result?.slotStart,
      labelLeft: clinic.id === "B" || (clinic.id === "D" && !wide.matches),
    };
  });
  // Move the map only when something on it changed.
  const key = JSON.stringify([page.areaId, clinics]);
  if (key !== mapKey) map.show({ area: page.area, clinics });
  mapKey = key;
  highlight(chosen);
}

function highlight(id) {
  const result = page.step === "compare" ? page.results().find((item) => item.clinicId === id) : null;
  map.route(id, result ? toneOf(result) : "good");
}

function pickFromMap(id) {
  const card = $(`#offer-${CSS.escape(id)}`);
  if (!card) return;
  for (const other of document.querySelectorAll(".offer.on")) other.classList.remove("on");
  card.classList.add("on");
  card.scrollIntoView({ behavior: "smooth", block: "nearest" });
  highlight(id);
}

/** Tells the map which part of the screen the panel leaves free. */
function measure() {
  const right = wide.matches ? $("#panel").getBoundingClientRect().right : 0;
  map.setFreeSpace(wide.matches
    ? { x: right, y: 60, width: innerWidth - right, height: innerHeight - 60 }
    : { x: 0, y: 150, width: innerWidth, height: innerHeight * 0.4 });
}

// Every button in the view names the page method that it calls.
document.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-do]");
  if (!button) return;
  const result = await page[button.dataset.do](button.dataset.value);
  if (result?.ok === false) {
    page.notice = result.reason;
    if (page.step === "compare") render();
    $("#announce").textContent = result.reason;
  }
});
document.addEventListener("change", (event) => {
  if (event.target.name === "area") page.chooseArea(event.target.value);
});
for (const type of ["pointerover", "focusin"]) {
  $("#view").addEventListener(type, (event) => {
    const id = event.target.closest("[data-offer]")?.dataset.offer;
    if (id) highlight(id);
  });
}
$("#clock-forward").addEventListener("click", () => page.moveClock(5));
$("#clock-reset").addEventListener("click", () => page.resetClock());
$("#sos-call").addEventListener("click", () => { $("#sos-result").hidden = false; });
$("#sos-sheet").addEventListener("toggle", () => { $("#sos-result").hidden = true; });

page.addEventListener("change", (event) => render(event.detail));
fillBrand(BRAND.care);
measure();
render();
startGlass();
addEventListener("resize", measure);
