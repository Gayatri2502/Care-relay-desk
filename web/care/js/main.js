import { BRAND, CLINIC_OPENS_IN } from "../../shared/config.js";
import { startGlass } from "../../shared/glass.js";
import { esc, fillBrand } from "../../shared/html.js";
import { AreaMap } from "./map.js";
import { page } from "./session.js";
import { toneOf, views } from "./views.js";

const $ = (selector) => document.querySelector(selector);
const STEPS = [["area", "Where you are"], ["compare", "Choose a clinic"], ["receipt", "Booked"]];

let map = null; // Drawn once the map data is here. The page never waits for it.
const wide = matchMedia("(min-width: 961px)");

function render({ moved = false } = {}) {
  const view = $("#view");
  // Drawing the view again removes the focused button, so remember it by what it does.
  const active = view.contains(document.activeElement) ? document.activeElement : null;
  const again = active?.id ? `#${CSS.escape(active.id)}`
    : active?.dataset.do ? `[data-do="${active.dataset.do}"]${active.dataset.value ? `[data-value="${CSS.escape(active.dataset.value)}"]` : ""}` : null;

  view.innerHTML = views[page.step](page);
  renderSteps();
  $("#tab-find").toggleAttribute("aria-current", page.step !== "hospitals");
  $("#tab-hospitals").toggleAttribute("aria-current", page.step === "hospitals");
  renderMap();

  if (moved) {
    $(".scroller").scrollTop = 0;
    if (!wide.matches) scrollTo({ top: 0 });
    // The assistant may have moved the page. Then focus stays in the chat.
    if (!document.activeElement?.closest("#assistant")) view.querySelector("h1")?.focus({ preventScroll: true });
  } else if (active) {
    (view.querySelector(again) ?? view.querySelector("h1"))?.focus({ preventScroll: true });
  }
  if (page.step !== "area") $("#announce").textContent = view.querySelector("h1")?.textContent ?? "";
}

function renderSteps() {
  const current = STEPS.findIndex(([id]) => id === page.step);
  $("#steps").hidden = current < 1; // The first page is a greeting, and hospitals are not a step.
  $("#steps").innerHTML = STEPS.map(([id, label], i) => {
    const back = i < current && !page.booking;
    return `<li class="${i < current ? "done" : ""}" ${i === current ? 'aria-current="step"' : ""}>${back ? `<button type="button" data-do="goTo" data-value="${id}">${esc(label)}</button>` : esc(label)}</li>`;
  }).join("");
}

let mapKey = "";
function renderMap() {
  if (!map) return;
  const hospitals = page.step === "hospitals";
  const start = page.data.areas.find((area) => area.id === (hospitals ? page.placeId : page.areaId));
  const at = { name: start.name, x: start.x / 1000, y: start.y / 1000 };
  if (hospitals) {
    const key = `hospitals ${start.id}`;
    if (key !== mapKey) {
      map.show({ start: at, hospitals: page.hospitalsNear() });
      zoomMap(0);
      highlight(null);
    }
    mapKey = key;
    return;
  }
  const results = page.step === "compare" && page.slotsState === "ready" ? page.results() : [];
  const chosen = page.booking?.clinicId ?? (results[0]?.ok ? results[0].clinicId : null);
  const clinics = page.data.clinics.map((clinic) => {
    const result = results.find((item) => item.clinicId === clinic.id);
    const booked = page.booking?.clinicId === clinic.id;
    return {
      id: clinic.id, x: clinic.x / 1000, y: clinic.y / 1000,
      tone: booked ? "good" : result ? toneOf(result) : "plain",
      slotStart: booked ? page.booking.slotStart : result?.slotStart,
      labelLeft: clinic.id !== "B",
    };
  });
  // Move the map only when something on it changed.
  const key = JSON.stringify([start.id, clinics]);
  if (key !== mapKey) {
    // With an answer on the page, move closer, so the drive to it is easy to follow.
    const answer = page.booking ? page.clinicFrom(chosen) : results[0]?.ok ? results[0].clinic : null;
    map.show({ start: at, clinics, zoom: answer && answer.distanceM < 11_000 ? 1 : 0 });
    zoomMap(0);
  }
  mapKey = key;
  highlight(chosen);
}

async function startMap() {
  if (!(await page.readHospitals()).ok) return; // The panel lists the same places.
  map = new AreaMap($("#map"), { data: page.realMap, onPick: pickFromMap });
  $("#map-tools").hidden = false;
  measure();
  zoomMap(0);
  renderMap();
}

function zoomMap(step) {
  const can = map.changeZoom(step);
  $("#zoom-in").disabled = !can.in;
  $("#zoom-out").disabled = !can.out;
}

function highlight(id) {
  if (!map) return;
  if (page.step === "hospitals") return map.mark(id, page.hospitalsNear().find((item) => item.id === id));
  const result = page.step === "compare" ? page.results().find((item) => item.clinicId === id) : null;
  map.mark(id, { route: page.realMap.clinic_routes[page.areaId][id], tone: result ? toneOf(result) : "good" });
}

function pickFromMap(id) {
  const hospitals = page.step === "hospitals";
  const find = () => $(hospitals ? `[data-hospital="${CSS.escape(id)}"]` : `#offer-${CSS.escape(id)}`);
  if (hospitals && !find()) page.listAllHospitals();
  highlight(id);
  const item = find();
  if (!item) return;
  for (const other of document.querySelectorAll(".rows .on")) other.classList.remove("on");
  item.classList.add("on");
  item.scrollIntoView({ behavior: "smooth", block: "center" });
}

/** Tells the map which part of the screen the glass leaves free. */
function measure() {
  if (!map) return;
  const left = wide.matches ? $("#panel").getBoundingClientRect().right : 0;
  const assistant = $("#assistant");
  const right = wide.matches && !assistant.hidden ? assistant.getBoundingClientRect().left : innerWidth;
  $("#map-tools").style.right = wide.matches ? `${innerWidth - right + 20}px` : "";
  map.setFreeSpace(wide.matches
    ? { x: left, y: 60, width: Math.max(right - left, 260), height: innerHeight - 60 }
    : { x: 0, y: 142, width: innerWidth, height: innerHeight * 0.34 });
}
addEventListener("resize", measure);

/** Opens or closes the assistant. */
function showAssistant(open, focus = true) {
  $("#assistant").hidden = !open;
  $("#assistant-open").hidden = open;
  $("#assistant-open").setAttribute("aria-expanded", String(open));
  measure();
  if (focus) (open ? $("#assistant-heading") : $("#assistant-open")).focus({ preventScroll: true });
}

/** Asks the assistant, as if the visitor had typed it there. */
function ask(text) {
  const box = $("#ns-input");
  if (!box || !text.trim()) return;
  showAssistant(true, false);
  box.value = text.trim();
  box.focus({ preventScroll: true });
  $("#ns-send").click();
}

// Every button names the page method that it calls.
document.addEventListener("click", async (event) => {
  const question = event.target.closest("[data-question]");
  if (question) return ask(question.textContent);
  const button = event.target.closest("[data-do]");
  if (!button) return;
  const result = await page[button.dataset.do](button.dataset.value);
  if (result?.ok === false) {
    page.notice = result.reason;
    if (page.step === "compare") render();
    $("#announce").textContent = result.reason;
  }
});
document.addEventListener("submit", (event) => {
  if (!event.target.matches("[data-ask]")) return;
  event.preventDefault();
  ask(event.target.elements.text.value);
});
document.addEventListener("change", (event) => {
  if (event.target.name === "area") page.chooseArea(event.target.value);
  if (event.target.name === "place") page.choosePlace(event.target.value);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !$("#assistant").hidden && !document.querySelector("dialog[open]")) showAssistant(false);
});
for (const type of ["pointerover", "focusin"]) {
  $("#view").addEventListener(type, (event) => {
    const item = event.target.closest("[data-offer], [data-hospital]")?.dataset;
    if (item) highlight(item.offer ?? item.hospital);
  });
}
$("#zoom-in").addEventListener("click", () => zoomMap(1));
$("#zoom-out").addEventListener("click", () => zoomMap(-1));
$("#sos-sheet").addEventListener("toggle", (event) => { if (event.newState === "closed") $("#sos-stopped").hidden = true; });
$("#assistant-open").addEventListener("click", () => showAssistant(true));
$("#assistant-close").addEventListener("click", () => showAssistant(false));

fillBrand(BRAND.care);
page.addEventListener("change", (event) => render(event.detail));
render();
startMap();
startGlass();
// The one-address preview shows the design only, with no assistant.
if (new URLSearchParams(location.search).has("inspect") && CLINIC_OPENS_IN === "window") {
  document.body.classList.add("inspect", "can-ask");
  showAssistant(wide.matches, false);
}
