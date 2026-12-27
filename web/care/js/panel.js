/**
 * What the provider's and the HQ's pages share: drawing, buttons, forms, one pop-up and the
 * records. A page gives draw() for its screen, sheets for its pop-ups, and actions for its
 * buttons. Every button names its action, and every action answers { ok, reason, field }.
 */
import { BRAND } from "../../shared/config.js";
import { startGlass } from "../../shared/glass.js";
import { esc, fillBrand } from "../../shared/html.js";
import { Sheet, input, keepOneTab, readForm, select } from "../../shared/sheet.js";
import { whenIn } from "../../shared/time-zone.js";
import { DEPARTMENTS } from "../../shared/departments.js";
import { KINDS } from "./network/seed.js";
import { Network } from "./network/store.js";

export const OK = { ok: true };
export const button = (label, action, value = "", kind = "button") =>
  `<button class="${kind}" type="button" data-do="${action}"${value === "" ? "" : ` data-value="${esc(value)}"`}>${label}</button>`;
/** Words that only a screen reader needs, such as whose visit a button is for. */
export const sr = (text) => `<span class="sr"> ${esc(text)}</span>`;
export const tag = (tone, text) => `<span class="tag ${tone}">${esc(text)}</span>`;

export function startPanel({ draw, sheets, actions, state = {} }) {
  const network = new Network();
  const view = document.querySelector("#view");
  const panel = { network, sheet: null, notice: "", ...state };
  let last = "";

  panel.when = (ms) => whenIn(ms, network.zone, network.clock());
  panel.open = (name, details = {}) => { panel.sheet = { name, problem: "", field: "", ...details }; return OK; };
  panel.close = () => { panel.sheet = null; return OK; };
  /** Shows another screen from its top. */
  panel.go = (changes) => { Object.assign(panel, changes, { sheet: null, notice: "", moved: true }); return OK; };

  const pop = new Sheet({ onClose: () => { panel.sheet = null; } });
  function render() {
    const html = draw(panel);
    if (html !== last) { // Leaves the page alone when nothing on it changed.
      const active = view.contains(document.activeElement) ? document.activeElement : null;
      const again = active?.id ? `#${CSS.escape(active.id)}` : active?.dataset.do
        ? `[data-do="${active.dataset.do}"]${active.dataset.value === undefined ? "" : `[data-value="${CSS.escape(active.dataset.value)}"]`}` : null;
      const caret = active?.selectionStart;
      view.innerHTML = last = html;
      const target = again && view.querySelector(again);
      if (active) (target ?? view.querySelector("h1"))?.focus({ preventScroll: true });
      if (target && caret != null) target.setSelectionRange?.(caret, caret);
    }
    if (panel.moved) { scrollTo({ top: 0 }); view.querySelector("h1")?.focus({ preventScroll: true }); panel.moved = false; }
    const { sheet } = panel;
    pop.show(sheet && { key: `${sheet.name} ${sheet.id ?? ""} ${sheet.version ?? 0}`, problem: sheet.problem, field: sheet.field, ...sheets[sheet.name](panel, sheet) });
  }

  let busy = false;
  async function run(name, value) {
    if (busy) return; // A second press while the first is on its way.
    busy = true;
    try {
      const answer = await (actions[name] ?? shared[name])(panel, value);
      if (!answer.ok && panel.sheet) Object.assign(panel.sheet, { problem: answer.reason, field: answer.field ?? "" });
      else panel.notice = answer.ok ? "" : answer.reason;
      document.querySelector("#announce").textContent = answer.said ?? "";
    } finally { busy = false; }
    render();
  }
  const shared = {
    closeSheet: () => panel.close(),
    askReset: () => panel.open("reset"),
    reset: async () => { await network.reset(); return panel.go({}); },
  };
  sheets.reset = () => ({
    title: "Start the demo again?",
    html: `<p>This deletes the profiles, visits and changes that you made in all three panels.</p><div class="actions">${button("Yes, start again", "reset", "", "button danger")}${button("Keep everything", "closeSheet")}</div>`,
  });

  document.addEventListener("click", (event) => {
    const pressed = event.target.closest("[data-do]");
    if (pressed) run(pressed.dataset.do, pressed.dataset.value);
  });
  document.addEventListener("submit", (event) => {
    if (!event.target.dataset.form) return;
    event.preventDefault();
    run(event.target.dataset.form, readForm(event.target));
  });
  for (const type of ["change", "input"]) {
    document.addEventListener(type, (event) => { if (event.target.dataset[type]) run(event.target.dataset[type], event.target.value); });
  }
  network.addEventListener("change", render);
  setInterval(async () => { await network.tick(); render(); }, 5000); // Times pass, and late requests close.

  fillBrand(BRAND.care);
  keepOneTab();
  render();
  startGlass();
  return panel;
}

/* ---- The profile form. HQ also sets the place. ---- */
const SIDES = { N: "North", NE: "North-east", E: "East", SE: "South-east", S: "South", SW: "South-west", W: "West", NW: "North-west" };
export function whereIs({ east, north }) {
  const turn = Math.round(Math.atan2(north, east) / (Math.PI / 4));
  return { km: Number(Math.hypot(east, north).toFixed(1)), side: ["E", "NE", "N", "NW", "W", "SW", "S", "SE"][(turn + 8) % 8] };
}
export const placeText = (provider) => { const { km, side } = whereIs(provider); return `${km} km ${SIDES[side].toLowerCase()} of the centre`; };

export function profileForm(provider, { place }) {
  const item = provider ?? { kind: "clinic", services: [], fee: 300, opens: "09:00", closes: "18:00", slotMin: 15, noticeMin: 15, east: 2, north: 0 };
  const { km, side } = whereIs(item);
  return `<form class="stack" data-form="saveProfile" novalidate>
    ${select({ name: "kind", label: "Type", value: item.kind, options: Object.entries(KINDS) })}
    ${input({ name: "name", label: "Name", value: item.name, hint: "Please use an invented name, never a real hospital or doctor.", more: 'maxlength="80"' })}
    ${input({ name: "area", label: "Area or street", value: item.area, more: 'maxlength="80"' })}
    ${place ? `<div class="pair">${input({ name: "km", label: "Distance from the centre, km", value: km, more: 'inputmode="decimal" maxlength="5"' })}${select({ name: "side", label: "Direction", value: side, options: Object.entries(SIDES) })}</div>` : ""}
    <fieldset class="ticks"><legend>Types of care</legend>${DEPARTMENTS.map(({ id, name }) => `<label><input type="checkbox" name="services" value="${id}" ${item.services.includes(id) ? "checked" : ""}> ${esc(name)}</label>`).join("")}</fieldset>
    <div class="pair">${input({ name: "opens", label: "Opens", value: item.opens, type: "time" })}${input({ name: "closes", label: "Closes", value: item.closes, type: "time", hint: "The same time twice means open all day." })}</div>
    <div class="pair">${input({ name: "fee", label: "Fee, ₹", value: item.fee, more: 'inputmode="numeric" maxlength="6"' })}${select({ name: "slotMin", label: "One visit takes", value: item.slotMin, options: [15, 20, 30, 60].map((n) => [n, `${n} minutes`]) })}</div>
    ${input({ name: "noticeMin", label: "Notice you need before a visit, minutes", value: item.noticeMin, more: 'inputmode="numeric" maxlength="4"' })}
    <div class="actions"><button class="button primary" type="submit">Save</button></div></form>`;
}
