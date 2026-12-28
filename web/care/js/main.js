import { BRAND, PREVIEW } from "../../shared/config.js";
import { startGlass } from "../../shared/glass.js";
import { esc, fillBrand } from "../../shared/html.js";
import { press } from "../../shared/press.js";
import { Sheet, keepOneTab } from "../../shared/sheet.js";
import { toast } from "../../shared/toast.js";
import { careRows, careSheet } from "./care-views.js";
import { hospitalRows } from "./hospital-views.js";
import { kmBetween } from "./india.js";
import { AreaMap } from "./map.js";
import { showEmergency } from "./emergency.js";
import { soundsLikeEmergency } from "./safety.js";
import { page } from "./session.js";
import { codeInAddress } from "./sign-in.js";
import { screenOf, toneOf, views } from "./views.js";

const $ = (selector) => document.querySelector(selector);
const MIDDLE = { name: "", x: 6, y: 3 }; // Between the clinics, in kilometres from the middle of Satara.
const STEPS = [["area", "Where you are"], ["compare", "Choose a clinic"], ["receipt", "Booked"]];
const HOSPITAL_STEPS = ["Sign in", "Choose a hospital", "Your visits"];

let map = null; // The map of Satara, for the Clinics tab. Loaded when that tab first opens.
let india = null; // The map for the other tabs. The page never waits for either of them.
const wide = matchMedia("(min-width: 961px)");
const sheet = new Sheet({ onClose: () => page.care.closeSheet() });
/** Which tab the page shows. */
const tab = () => ({ care: page.care.step === "visits" ? "visits" : "book", hospitals: "hospitals" }[page.step] ?? "find");
/** Lists that change while someone types in the search field above them: [their place, their text]. */
const LISTS = {
  care: ["#care-rows", () => careRows(page.care)],
  hospitals: ["#hospital-rows", () => hospitalRows(page.hospitals)],
};

function render({ moved = false, part = "", only = "" } = {}) {
  if (!only || page.step === only || (only === "hospitals" && screenOf(page) === "signIn")) renderView(moved, part); // Otherwise it changed behind another tab.
  $("#sign").textContent = page.care.network.session ? "Sign out" : "Sign in";
  sheet.show(careSheet(page.care)); // Last, so the focus goes back to a button that still exists.
}

let last = "";
function renderView(moved, part) {
  const view = $("#view");
  if (part === "rows" && $(LISTS[page.step]?.[0])) {
    const [place, text] = LISTS[page.step];
    $(place).innerHTML = text();
    last = "";
    return renderMap();
  }
  const screen = screenOf(page);
  const html = views[screen](page);
  const wrong = ["hospitals", "signIn"].includes(screen) && page.hospitals.problemField;
  if (html !== last) { // Leaves the page alone when nothing on it changed.
    // Drawing the view again removes the focused button, so remember it by what it does.
    const active = view.contains(document.activeElement) ? document.activeElement : null;
    const again = active?.id ? `#${CSS.escape(active.id)}`
      : active?.dataset.do ? `[data-do="${active.dataset.do}"]${active.dataset.value ? `[data-value="${CSS.escape(active.dataset.value)}"]` : ""}` : null;
    const caret = active?.type === "search" ? active.selectionStart : null;
    view.innerHTML = last = html;
    if (active && !moved) {
      // A form's own button has neither an id nor a name of what it does, so its words find it.
      const target = again ? view.querySelector(again) : [...view.querySelectorAll(active.tagName)].find((item) => item.textContent === active.textContent);
      (target ?? view.querySelector("h1"))?.focus({ preventScroll: true });
      if (target && caret !== null) target.setSelectionRange(caret, caret);
    }
  }
  renderSteps();
  for (const name of ["book", "visits", "find", "hospitals"]) $(`#tab-${name}`).toggleAttribute("aria-current", name === tab());
  renderMap();

  if (moved) {
    $(".scroller").scrollTop = 0;
    if (!wide.matches) scrollTo({ top: 0 });
    // The assistant may have moved the page. Then focus stays in the chat.
    if (!document.activeElement?.closest("#assistant")) view.querySelector("h1")?.focus({ preventScroll: true });
  } else if (wrong && page.hospitals.problem) {
    view.querySelector(`#${CSS.escape(wrong)}`)?.focus();
  }
  if (screen !== "area") $("#announce").textContent = view.querySelector("h1")?.textContent ?? "";
}

function renderSteps() {
  if (page.step === "hospitals") {
    const { stage, patient } = page.hospitals;
    $("#steps").hidden = !patient;
    $("#steps").innerHTML = HOSPITAL_STEPS.map((label, i) => `<li class="${i < stage ? "done" : ""}" ${i === stage ? 'aria-current="step"' : ""}>${label}</li>`).join("");
    return;
  }
  const current = STEPS.findIndex(([id]) => id === page.step);
  $("#steps").hidden = current < 1 || !page.patient; // The first page is a greeting, and hospitals are not a step.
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
  $("#map-tools").hidden = !nationwide && !map;
  if (nationwide) {
    $("#zoom-in").disabled = $("#zoom-out").disabled = false;
    return renderIndia(page.step === "care" ? careOnMap() : hospitalsOnMap(visit));
  }
  if (!map) return startMap();
  zoomMap(0);
  const nobody = !page.patient || page.placeState !== "ready" || !page.isCovered;
  const at = nobody ? MIDDLE : { name: page.place.name, x: page.place.x / 1000, y: page.place.y / 1000 };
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
  const key = JSON.stringify([at, clinics]);
  if (key !== mapKey) {
    // With an answer on the page, move closer, so the drive to it is easy to follow.
    const answer = page.booking ? page.clinicFrom(chosen) : results[0]?.ok ? results[0].clinic : null;
    map.show({ start: at, clinics, nobody, zoom: answer && answer.distanceM < 11_000 ? 1 : 0 });
    zoomMap(0);
  }
  mapKey = key;
  $("#map").classList.toggle("can-move", canMove());
  highlight(chosen);
}

/** A press on the map says where the patient is: on the Clinics tab until there is a booking. */
const canMove = () => ["area", "compare"].includes(screenOf(page)) && Boolean(page.roads) && !page.placeIsFixed;
function moveOnMap(point) { if (canMove()) page.chooseOnMap(point); }
function moveOnIndia(point) { if (page.step === "care" && page.care.step === "find" && page.care.network.ready) page.care.usePoint(point); }

function hospitalsOnMap(visit) {
  const asking = visit.step === "ask";
  return { place: visit.place, hospitals: asking ? [visit.chosen] : visit.matching, mark: asking ? visit.chosen.id : null };
}

/** The visitor's place with a circle for the search, and the providers that can see them. */
function careOnMap() {
  const { care } = page;
  const { lat, lon } = care.place;
  const { matches } = care.search();
  const found = care.step === "visits" ? care.upcoming.map((item) => care.network.provider(item.providerId)).filter(Boolean) : matches.map((item) => item.provider);
  const outline = Array.from({ length: 65 }, (_, i) => {
    const angle = (i / 32) * Math.PI;
    return [lon + (Math.cos(angle) * care.radiusKm) / (111.32 * Math.cos((lat * Math.PI) / 180)), lat + (Math.sin(angle) * care.radiusKm) / 111.32];
  });
  const hospitals = [...new Map(found.map((item) => [item.id, { id: item.id, name: item.name, lat: item.lat, lon: item.lon, km: kmBetween(care.place, item) }])).values()];
  return { place: { pin: `${lat} ${lon} ${care.radiusKm}`, lat, lon, outline }, hospitals, mark: care.step === "find" ? matches[0]?.provider.id : hospitals[0]?.id };
}

/** Why the map is empty, and what helps. The lists never need the map. */
const MAP_NOTES = {
  off: ["This browser can't draw the map: its 3D graphics (WebGL) are off. The list has the same places.", false],
  failed: ["The map didn't load. The list has the same places.", true],
  streets: ["The streets didn't load. The places and the list still work.", true],
};
let mapNote = "";
function noteOnMap(name) {
  if (name === mapNote) return;
  mapNote = name;
  const [text, again] = MAP_NOTES[name] ?? ["", false];
  $("#map-note span").textContent = text;
  $("#map-again").hidden = !again;
  $("#map-note").hidden = !text;
}
async function mapAgain() {
  const failed = mapNote === "failed";
  noteOnMap("");
  if (failed) return renderMap();
  (await india)?.again();
}

let indiaKey = "";
async function renderIndia({ place, hospitals, mark }) {
  if (["off", "failed"].includes(mapNote)) return; // Until the visitor asks for it again.
  try {
    india ??= import("./india-map.js").then(({ IndiaMap }) => (IndiaMap.possible() ? new IndiaMap($("#india-map"), { onPick: pickFromMap, onPoint: moveOnIndia, onTiles: (well) => noteOnMap(well ? "" : "streets") }) : null));
    const view = await india;
    if (!view) { india = null; return noteOnMap("off"); }
    const key = `${place.pin} ${hospitals.map(({ id, name }) => id + name).join()} ${mark}`;
    if (key === indiaKey) return;
    indiaKey = key;
    view.setFreeSpace(indiaSpace());
    view.show({ place, hospitals });
    if (mark) view.mark(mark);
  } catch (error) {
    india = null; // The panel lists the same places.
    noteOnMap("failed");
    console.error("The map did not load", error);
  }
}

let starting = false;
async function startMap() {
  if (starting) return;
  starting = true;
  const { ok } = await page.readHospitals();
  if (!ok) { // The panel lists the same places. The next time that the page draws it, it tries again.
    setTimeout(() => { starting = false; }, 5000);
    return;
  }
  map = new AreaMap($("#map"), { data: page.realMap, onPick: pickFromMap, onPoint: moveOnMap });
  measure();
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
  if (!map || page.step === "hospitals" || !page.patient) return map?.mark(null);
  const result = page.step === "compare" ? page.results().find((item) => item.clinicId === id) : null;
  map.mark(id, { route: page.drives.get(id)?.route, tone: result ? toneOf(result) : "good" });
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
  india?.then((view) => view?.setFreeSpace(indiaSpace())).catch(() => {});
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
  if (soundsLikeEmergency(text)) return showEmergency({ notSent: true });
  showAssistant(true, false);
  box.value = text.trim();
  box.focus({ preventScroll: true });
  $("#ns-send").click();
}

/** "restart" is a method of the page, and "hospitals.open" is one of the Hospitals tab. */
async function run(name, value, options) {
  const [first, second] = name.split(".");
  const answer = await press(`${name} ${typeof value === "string" ? value : ""}`, () => (second ? page[first][second](value) : page[first](value)), options);
  if (answer?.emergency) showEmergency({ notSent: true });
  if (answer?.ok !== false || second) return; // The Book and Hospitals tabs say their own problems.
  page.notice = answer.reason;
  if (page.step === "compare") render();
  $("#announce").textContent = answer.reason;
}

document.addEventListener("submit", (event) => {
  const { form } = event.target.dataset;
  if (!form) return;
  event.preventDefault();
  run(form, Object.fromEntries(new FormData(event.target)), { form: event.target });
});
document.addEventListener("input", (event) => { if (event.target.dataset.input) run(event.target.dataset.input, event.target.value); });
document.addEventListener("change", (event) => { if (event.target.dataset.change) run(event.target.dataset.change, event.target.value); });

addEventListener("focus", () => { if (page.step === "hospitals") page.hospitals.refresh(); });

// Every button names the page method that it calls.
document.addEventListener("click", (event) => {
  const question = event.target.closest("[data-question]");
  if (question) return ask(question.textContent);
  const button = event.target.closest("[data-do]");
  if (button) run(button.dataset.do, button.dataset.value, { from: button });
});
document.addEventListener("submit", (event) => {
  if (!event.target.matches("[data-ask]")) return;
  event.preventDefault();
  ask(event.target.elements.text.value);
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
$("#map-again").addEventListener("click", mapAgain);
$("#sos-sheet").addEventListener("toggle", (event) => { if (event.newState === "closed") { $("#sos-stopped").hidden = true; page.hand?.offer(""); } });
$("#assistant-open").addEventListener("click", () => showAssistant(true));
$("#assistant-close").addEventListener("click", () => showAssistant(false));

fillBrand(BRAND.care);
page.addEventListener("change", (event) => render(event.detail));
keepOneTab();
if (new URLSearchParams(location.search).get("tab") !== "clinics") page.step = "care";
page.care.tell = toast;
render();
startGlass();
const code = codeInAddress();
if (code) page.care.openDemo({ code });
page.care.network.follow().then(() => {
  if (page.step !== "care" && !page.patient) page.hospitals.open(); // The sign-in with an ID, on the tab that is open.
  // After the first screen, so the page opens as fast as before.
  (window.requestIdleCallback ?? setTimeout)(() => page.readRoads());
});
setInterval(async () => { // Times pass, reminders fall due, and a session can end.
  await page.care.network.tick();
  page.care.remind();
  if (page.step === "care" && !$("#view details[open]")) render();
}, 5000);
// The one-address preview shows the design only, with no assistant.
if (new URLSearchParams(location.search).has("inspect") && !PREVIEW) {
  document.body.classList.add("inspect", "can-ask");
  showAssistant(wide.matches, false);
}
