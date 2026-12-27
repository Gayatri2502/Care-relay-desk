import { BRAND, PREVIEW } from "../../shared/config.js";
import { startGlass } from "../../shared/glass.js";
import { esc, fillBrand } from "../../shared/html.js";
import { Sheet, keepOneTab } from "../../shared/sheet.js";
import { careSheet } from "./care-views.js";
import { frameSheet } from "./frame-sheet.js";
import { hospitalRows } from "./hospital-views.js";
import { kmBetween } from "./india.js";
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
const sheet = new Sheet({ onClose: () => page.care.closeSheet() });
/** Which tab a step belongs to. */
const tabOf = (step) => ({ care: "book", hospitals: "hospitals" }[step] ?? "find");

function render({ moved = false, part = "", only = "" } = {}) {
  if (only && page.step !== only) return; // It changed behind another tab.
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
  for (const tab of ["book", "find", "hospitals"]) $(`#tab-${tab}`).toggleAttribute("aria-current", tab === tabOf(page.step));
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
  sheet.show(careSheet(page.care)); // Last, so the focus goes back to a button that still exists.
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
  const nationwide = page.step === "care" || (page.step === "hospitals" && ["list", "ask", "visits"].includes(visit.step) && visit.place);
  document.body.classList.toggle("nationwide", Boolean(nationwide));
  if (nationwide) {
    $("#zoom-in").disabled = $("#zoom-out").disabled = false;
    return renderIndia(page.step === "care" ? careOnMap() : hospitalsOnMap(visit));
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

function hospitalsOnMap(visit) {
  const asking = visit.step === "ask";
  return { place: visit.place, hospitals: asking ? [visit.chosen] : visit.matching, mark: asking ? visit.chosen.id : null };
}

/** The visitor's place with a circle for the search, and the providers that can see them. */
function careOnMap() {
  const { care } = page;
  const { lat, lon } = care.place;
  const { matches } = care.search();
  const found = care.step === "visits"
    ? care.visits.filter((item) => ["requested", "accepted", "arrived"].includes(item.status)).map((item) => care.network.provider(item.providerId)).filter(Boolean)
    : matches.map((item) => item.provider);
  const outline = Array.from({ length: 65 }, (_, i) => {
    const angle = (i / 32) * Math.PI;
    return [lon + (Math.cos(angle) * care.radiusKm) / (111.32 * Math.cos((lat * Math.PI) / 180)), lat + (Math.sin(angle) * care.radiusKm) / 111.32];
  });
  const hospitals = [...new Map(found.map((item) => [item.id, { id: item.id, name: item.name, lat: item.lat, lon: item.lon, km: kmBetween(care.place, item) }])).values()];
  return { place: { pin: `${lat} ${lon} ${care.radiusKm}`, lat, lon, outline }, hospitals, mark: care.step === "matches" ? matches[0]?.provider.id : null };
}

let indiaKey = "";
async function renderIndia({ place, hospitals, mark }) {
  try {
    india ??= import("./india-map.js").then(({ IndiaMap }) => new IndiaMap($("#india-map"), { onPick: pickFromMap }));
    const view = await india;
    const key = `${place.pin} ${hospitals.map(({ id, name }) => id + name).join()} ${mark}`;
    if (key === indiaKey) return;
    indiaKey = key;
    view.setFreeSpace(indiaSpace());
    view.show({ place, hospitals });
    if (mark) view.mark(mark);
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
    const hospital = page.step === "care" ? page.care.network.provider(id) : page.hospitals.matching.find((item) => item.id === id);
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
  const name = CSS.escape(id);
  const find = () => $(hospitals ? `[data-hospital="${name}"]` : page.step === "care" ? `[data-provider="${name}"]` : `#offer-${name}`);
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

page.hospitals.onDesk = () => {
  frameSheet(new URL("desk.html", document.baseURI).href, "Hospital desk")?.closed.then(() => page.hospitals.refresh());
};
// The hospital desk is a page in a pop-up. It says when it has answered.
new BroadcastChannel("hospital-desk").addEventListener("message", () => page.hospitals.refresh());
addEventListener("focus", () => { if (page.step === "hospitals") page.hospitals.refresh(); });

// Every button names the page method that it calls.
document.addEventListener("click", async (event) => {
  const question = event.target.closest("[data-question]");
  if (question) return ask(question.textContent);
  const button = event.target.closest("[data-do]");
  if (!button) return;
  const result = await run(button.dataset.do, button.dataset.value);
  if (result?.ok === false && !["care", "hospitals"].includes(page.step)) {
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
    const item = event.target.closest("[data-offer], [data-hospital], [data-provider]")?.dataset;
    if (item) highlight(item.offer ?? item.hospital ?? item.provider, type === "focusin");
  });
}
$("#zoom-in").addEventListener("click", () => zoomMap(1));
$("#zoom-out").addEventListener("click", () => zoomMap(-1));
$("#sos-sheet").addEventListener("toggle", (event) => { if (event.newState === "closed") $("#sos-stopped").hidden = true; });
$("#assistant-open").addEventListener("click", () => showAssistant(true));
$("#assistant-close").addEventListener("click", () => showAssistant(false));

fillBrand(BRAND.care);
page.addEventListener("change", (event) => render(event.detail));
keepOneTab();
if (new URLSearchParams(location.search).get("tab") !== "clinics") page.step = "care";
render();
startMap();
startGlass();
setInterval(() => page.care.network.tick(), 5000); // Closes requests that nobody answered in time.
setInterval(() => { // Free times pass. Leaves the page alone while someone uses it.
  if (page.step === "care" && page.care.step === "matches" && !page.care.sheet && !$("#view details[open]")) render();
}, 60_000);
// The one-address preview shows the design only, with no assistant.
if (new URLSearchParams(location.search).has("inspect") && !PREVIEW) {
  document.body.classList.add("inspect", "can-ask");
  showAssistant(wide.matches, false);
}
