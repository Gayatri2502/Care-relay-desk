import { BRAND, CLINIC_OPENS_IN } from "../../shared/config.js";
import { startGlass } from "../../shared/glass.js";
import { esc, fillBrand } from "../../shared/html.js";
import { hospitalRows } from "./hospital-views.js";
import { AreaMap } from "./map.js";
import { soundsLikeEmergency } from "./safety.js";
import { page } from "./session.js";
import { toneOf, views } from "./views.js";

const $ = (selector) => document.querySelector(selector);
const STEPS = [["area", "Where you are"], ["compare", "Choose a clinic"], ["receipt", "Booked"]];
const HOSPITAL_STEPS = ["Sign in", "Choose a hospital", "Your visits"];

let map = null; // The map of Satara. Drawn once its data is here. The page never waits for it.
let india = null; // The map for any PIN code. Loaded when a visitor first needs it.
const wide = matchMedia("(min-width: 961px)");

function render({ moved = false, part = "", hospitals = false } = {}) {
  if (hospitals && page.step !== "hospitals") return; // It changed behind the other tab.
  const view = $("#view");
  if (part === "rows" && $("#hospital-rows")) { // Keeps the search box as it is while someone types.
    $("#hospital-rows").innerHTML = hospitalRows(page.hospitals);
    return renderMap();
  }
  // Drawing the view again removes the focused button, so remember it by what it does.
  const active = view.contains(document.activeElement) ? document.activeElement : null;
  const wrong = page.step === "hospitals" && page.hospitals.problemField;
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
  } else if (wrong && page.hospitals.problem) {
    view.querySelector(`#${CSS.escape(wrong)}`)?.focus();
  } else if (active) {
    (view.querySelector(again) ?? view.querySelector("h1"))?.focus({ preventScroll: true });
  }
  if (page.step !== "area") $("#announce").textContent = view.querySelector("h1")?.textContent ?? "";
}

function renderSteps() {
  if (page.step === "hospitals") {
    const { stage, patient } = page.hospitals;
    $("#steps").hidden = !patient;
    $("#steps").innerHTML = HOSPITAL_STEPS.map((label, i) => `<li class="${i < stage ? "done" : ""}" ${i === stage ? 'aria-current="step"' : ""}>${label}</li>`).join("");
    return;
  }
  const current = STEPS.findIndex(([id]) => id === page.step);
  $("#steps").hidden = current < 1; // The first page is a greeting, and hospitals are not a step.
  $("#steps").innerHTML = STEPS.map(([id, label], i) => {
    const back = i < current && !page.booking;
    return `<li class="${i < current ? "done" : ""}" ${i === current ? 'aria-current="step"' : ""}>${back ? `<button type="button" data-do="goTo" data-value="${id}">${esc(label)}</button>` : esc(label)}</li>`;
  }).join("");
}

let mapKey = "";
function renderMap() {
  const visit = page.hospitals;
  const nationwide = page.step === "hospitals" && ["list", "ask", "visits"].includes(visit.step) && visit.place;
  document.body.classList.toggle("nationwide", Boolean(nationwide));
  if (nationwide) {
    $("#zoom-in").disabled = $("#zoom-out").disabled = false;
    return renderIndia(visit);
  }
  zoomMap(0);
  if (!map) return;
  const start = page.area;
  const at = { name: start.name, x: start.x / 1000, y: start.y / 1000 };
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

let indiaKey = "";
async function renderIndia(visit) {
  try {
    india ??= import("./india-map.js").then(({ IndiaMap }) => new IndiaMap($("#india-map"), { onPick: pickFromMap }));
    const view = await india;
    const hospitals = visit.step === "ask" ? [visit.chosen] : visit.matching;
    const key = `${visit.place.pin} ${hospitals.map(({ id }) => id).join()}`;
    if (key === indiaKey) return;
    indiaKey = key;
    view.setFreeSpace(indiaSpace());
    view.show({ place: visit.place, hospitals });
    if (visit.step === "ask") view.mark(visit.chosen.id);
  } catch (error) {
    india = null; // The panel lists the same places.
    console.error("The map did not load", error);
  }
}

async function startMap() {
  if (!(await page.readHospitals()).ok) return; // The panel lists the same places.
  map = new AreaMap($("#map"), { data: page.realMap, onPick: pickFromMap });
  $("#map-tools").hidden = false;
  measure();
  zoomMap(0);
  renderMap();
}

async function zoomMap(step) {
  if (!map && !india) return;
  if (document.body.classList.contains("nationwide")) {
    return (await india)?.zoomBy(step);
  }
  const can = map.changeZoom(step);
  $("#zoom-in").disabled = !can.in;
  $("#zoom-out").disabled = !can.out;
}

async function highlight(id, bring = false) {
  if (document.body.classList.contains("nationwide")) {
    const view = await india;
    const hospital = page.hospitals.matching.find((item) => item.id === id);
    if (!view || !hospital) return;
    view.mark(id);
    if (bring) view.bringIntoView(hospital);
    return;
  }
  if (!map || page.step === "hospitals") return;
  const result = page.step === "compare" ? page.results().find((item) => item.clinicId === id) : null;
  map.mark(id, { route: page.realMap.clinic_routes[page.areaId][id], tone: result ? toneOf(result) : "good" });
}

function pickFromMap(id) {
  const hospitals = page.step === "hospitals";
  const find = () => $(hospitals ? `[data-hospital="${CSS.escape(id)}"]` : `#offer-${CSS.escape(id)}`);
  if (hospitals && !find()) page.hospitals.reveal(id);
  highlight(id);
  const item = find();
  if (!item) return;
  for (const other of document.querySelectorAll(".rows .on")) other.classList.remove("on");
  item.classList.add("on");
  item.scrollIntoView({ behavior: "smooth", block: "center" });
}

/** The part of the screen that the glass leaves free. */
function freeSpace() {
  const left = wide.matches ? $("#panel").getBoundingClientRect().right : 0;
  const assistant = $("#assistant");
  const right = wide.matches && !assistant.hidden ? assistant.getBoundingClientRect().left : innerWidth;
  return wide.matches
    ? { x: left, y: 60, width: Math.max(right - left, 260), height: innerHeight - 60 }
    : { x: 0, y: 142, width: innerWidth, height: innerHeight * 0.34 };
}

/** On a phone, the credit and the zoom buttons cover the lower part of the map. */
function indiaSpace() {
  const free = freeSpace();
  return wide.matches ? free : { ...free, height: free.height - 64 };
}

/** Tells both maps about it. */
function measure() {
  const free = freeSpace();
  $("#map-tools").style.right = wide.matches ? `${innerWidth - free.x - free.width + 20}px` : "";
  map?.setFreeSpace(free);
  india?.then((view) => view.setFreeSpace(indiaSpace())).catch(() => {});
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
  if (soundsLikeEmergency(text)) return showEmergency();
  showAssistant(true, false);
  box.value = text.trim();
  box.focus({ preventScroll: true });
  $("#ns-send").click();
}

/** "restart" is a method of the page, and "hospitals.open" is one of the Hospitals tab. */
function run(name, value) {
  const [first, second] = name.split(".");
  return second ? page[first][second](value) : page[first](value);
}

let sending = false;
/** Forms and fields of the Hospitals tab name their method in the same way. */
document.addEventListener("submit", async (event) => {
  const { form } = event.target.dataset;
  if (!form) return;
  event.preventDefault();
  if (sending) return; // A second press while the first is on its way.
  sending = true;
  const answer = await run(form, Object.fromEntries(new FormData(event.target))).finally(() => { sending = false; });
  if (answer.emergency) showEmergency();
});
document.addEventListener("input", (event) => { if (event.target.dataset.input) run(event.target.dataset.input, event.target.value); });
document.addEventListener("change", (event) => { if (event.target.dataset.change) run(event.target.dataset.change, event.target.value); });

function showEmergency() {
  $("#sos-stopped").hidden = false;
  $("#sos-sheet").showPopover();
}

// The hospital desk is another window of this browser. It says when it has answered.
new BroadcastChannel("hospital-desk").addEventListener("message", () => page.hospitals.refresh());
addEventListener("focus", () => { if (page.step === "hospitals") page.hospitals.refresh(); });

// Every button names the page method that it calls.
document.addEventListener("click", async (event) => {
  const question = event.target.closest("[data-question]");
  if (question) return ask(question.textContent);
  const button = event.target.closest("[data-do]");
  if (!button) return;
  const result = await run(button.dataset.do, button.dataset.value);
  if (result?.ok === false && page.step !== "hospitals") {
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
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !$("#assistant").hidden && !document.querySelector("dialog[open]")) showAssistant(false);
});
for (const type of ["pointerover", "focusin"]) {
  $("#view").addEventListener(type, (event) => {
    const item = event.target.closest("[data-offer], [data-hospital]")?.dataset;
    if (item) highlight(item.offer ?? item.hospital, type === "focusin");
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
