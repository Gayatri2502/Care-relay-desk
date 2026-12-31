/**
 * What the provider's and the HQ's pages share: drawing, buttons, forms, tables, one pop-up and
 * the records. A page gives draw() for its screen, sheets for its pop-ups, and actions for its
 * buttons. Every button names its action, and every action answers { ok, reason, field }.
 *
 * An answer can also have "said", a small notice such as "Changes saved".
 */
import { BRAND } from "../../shared/config.js";
import { startGlass } from "../../shared/glass.js";
import { esc, fillBrand } from "../../shared/html.js";
import { arrive, morph, showChosen } from "../../shared/morph.js";
import { press } from "../../shared/press.js";
import { Sheet, input, keepOneTab, markProblems, readForm, select, ticks } from "../../shared/sheet.js";
import { whenIn } from "../../shared/time-zone.js";
import { toast } from "../../shared/toast.js";
import { DEPARTMENTS } from "../../shared/departments.js";
import { KINDS } from "./network/records.js";
import { PanelNetwork } from "./network/panel-network.js";
import { codeInAddress, demoAccounts, demoCode, newAccountFields, openDemoForm, passwordForm, signInForm } from "./sign-in.js";
import { tableActions } from "./table.js";

export const OK = { ok: true };
export const button = (label, action, value = "", kind = "button", more = "") =>
  `<button class="${kind}" type="button" data-do="${action}"${value === "" ? "" : ` data-value="${esc(value)}"`} ${more}>${label}</button>`;
/** Words that only a screen reader needs, such as whose visit a button is for. */
export const sr = (text) => `<span class="sr"> ${esc(text)}</span>`;
export const tag = (tone, text) => `<span class="tag ${tone}">${esc(text)}</span>`;
export const link = (text, action, value) => button(esc(text), action, value, "link");
/** A question before something happens. "no" always keeps everything as it is, and has the focus. */
export const ask = ({ title, html, yes, action, value = "", no = "No, keep it", back = "closeSheet", danger = true }) => ({
  title, tone: danger ? "danger" : "ask",
  html: `${html}<div class="actions">${button(yes, action, value, `button ${danger ? "danger" : "primary"}`)}${button(no, back, back === "closeSheet" ? "" : value, "button", "data-focus")}</div>`,
});
/** Runs "next" only after the server said yes. */
export const then = async (work, next) => { const answer = await work; return answer.ok ? { ...answer, ...next(answer) } : answer; };
export const said = (text) => () => ({ said: text });

/** What is new after a change of section. The menu and the title row stay where they are. */
const screenParts = (view) => [...view.children].filter((item) => !item.matches("nav, .head"));

/** The first screen of each panel: its own accounts, and only those. */
export const signInScreen = (panel, { title, note, more = "" }) => `
  <section class="glass thick pane narrow stack">
    <h1 tabindex="-1">${esc(title)}</h1>
    ${panel.network.problem && !panel.network.fresh ? `<p class="notice" role="alert">${esc(panel.network.problem)} ${button("Try again", "look", "", "text-button inline")}</p>` : ""}
    ${demoAccounts(panel.network.demo, note)}
    <h2>Sign in with your own account</h2>
    ${signInForm()}${more}${openDemoForm(panel.network)}
  </section>`;

export function startPanel(name, { draw, signedOut, sheets, actions, state = {} }) {
  const network = new PanelNetwork(name);
  const view = document.querySelector("#view");
  const sign = document.querySelector("#sign");
  const panel = { network, sheet: null, tables: {}, ...state };
  let last = "";

  panel.when = (ms) => whenIn(ms, network.zone, network.clock());
  panel.open = (name, details = {}) => { panel.sheet = { name, problem: "", field: "", ...details }; return OK; };
  panel.close = () => { panel.sheet = null; return OK; };
  /** Shows another screen from its top. */
  panel.go = (changes) => { Object.assign(panel, changes, { sheet: null, moved: true }); return OK; };

  const pop = new Sheet({ onClose: () => { panel.sheet = null; } });
  function screen() {
    if (!network.fresh && network.expected) { // Someone was signed in here. The server knows who.
      return `<section class="glass thick pane narrow stack waiting"><h1 tabindex="-1">${network.problem ? "We can't open this page" : "One moment"}</h1>${network.problem ? `<p>${esc(network.problem)}</p><div>${button("Try again", "look", "", "button primary")}</div>` : ""}</section>`;
    }
    if (!network.session) return signedOut(panel);
    if (network.session.temporary) return newPassword;
    return draw(panel);
  }
  function render() {
    const who = network.session?.who ?? null;
    if (who !== panel.me) Object.assign(panel, structuredClone(state), { tables: {}, me: who, sheet: null, moved: network.fresh && panel.me !== undefined }); // Someone else is here now.
    document.body.classList.toggle("in", Boolean(who));
    if (sign) sign.textContent = who ? "Sign out" : "Sign in";
    for (const part of document.querySelectorAll("[data-signed-in]")) part.hidden = !who;
    for (const part of document.querySelectorAll("[data-who]")) part.textContent = network.session?.name ?? "";
    const html = screen();
    if (html !== last) { // Leaves the page alone when nothing on it changed.
      const active = view.contains(document.activeElement) ? document.activeElement : null;
      const again = active?.id ? `#${CSS.escape(active.id)}` : active?.dataset.do
        ? `[data-do="${active.dataset.do}"]${active.dataset.value === undefined ? "" : `[data-value="${CSS.escape(active.dataset.value)}"]`}` : null;
      const caret = active?.selectionStart;
      morph(view, last = html);
      const target = again && view.querySelector(again);
      if (active && document.activeElement !== active) (target ?? view.querySelector("h1"))?.focus({ preventScroll: true });
      if (target && caret != null) target.setSelectionRange?.(caret, caret);
    }
    if (panel.moved) {
      scrollTo({ top: 0 });
      showChosen(view, ".segments, .side");
      arrive(...screenParts(view));
      view.querySelector("h1")?.focus({ preventScroll: true });
      panel.moved = false;
    }
    const { sheet } = panel;
    pop.show(sheet && { key: `${sheet.name} ${sheet.id ?? ""} ${sheet.version ?? 0}`, problem: sheet.problem, field: sheet.field, turn: sheet.turn, ...sheets[sheet.name](panel, sheet) });
  }

  async function run(name, value, from, form = null) {
    const { sheet } = panel;
    const answer = await press(`${name} ${typeof value === "string" ? value : ""}`, () => (actions[name] ?? shared[name])(panel, value, from), { from, form });
    if (!answer) return;
    if (answer.ok) toast(answer.said);
    else if (sheet && panel.sheet === sheet) Object.assign(sheet, { problem: answer.reason, field: answer.field ?? "", turn: (sheet.turn ?? 0) + 1 });
    else if (form?.isConnected) markProblems(form, [answer]);
    else toast(answer.reason, "bad");
    render();
  }
  const enter = (values) => then(network.do("signIn", values), () => ({ said: `Welcome, ${network.session.name}.` }));
  const shared = {
    ...tableActions,
    closeSheet: () => panel.close(),
    askReset: () => panel.open("reset"),
    reset: () => then(network.do("reset"), () => { panel.close(); return { said: "The demo starts again. Please sign in." }; }),
    look: () => network.look(),
    signIn: (_, values) => enter(values),
    demoIn: (_, user) => enter(network.demo.find((item) => item.user === user)),
    openDemo: (_, values) => then(network.do("openDemo", values), said("This page now shows the other device's demo.")),
    /** The black button at the top right. */
    sign: () => {
      if (network.session) return then(network.do("signOut"), said("You are signed out."));
      view.querySelector("#f-user")?.focus();
      return OK;
    },
    signOut: () => shared.sign(),
    account: () => panel.open("account"),
    askPassword: () => panel.open("password"),
    changePassword: (_, values) => then(network.do("changePassword", values), () => { panel.go({}); return { said: "Your new password works from now on." }; }),
  };
  sheets.account = () => ({
    title: network.session.name,
    html: `<p>You are signed in as <b>${esc(network.session.user)}</b>. We sign you out after 30 minutes without use.</p>
      <div class="actions">${button("Change password", "askPassword")}</div>${demoCode(network)}`,
  });
  sheets.password = () => ({ title: "Change your password", html: passwordForm() });
  sheets.reset = () => ask({ title: "Start the demo again?", yes: "Yes, start again", action: "reset", no: "No, keep everything", html: "<p>This deletes every account, profile and visit that was made in this demo, on the patient and provider side too. Everyone is signed out.</p>" });

  document.addEventListener("click", (event) => {
    const pressed = event.target.closest("[data-do]");
    if (pressed && !(pressed.matches("tr") && getSelection().toString())) run(pressed.dataset.do, pressed.dataset.value, pressed);
  });
  document.addEventListener("submit", (event) => {
    if (!event.target.dataset.form) return;
    event.preventDefault();
    run(event.target.dataset.form, readForm(event.target), null, event.target);
  });
  for (const type of ["change", "input"]) {
    document.addEventListener(type, (event) => { if (event.target.dataset[type]) run(event.target.dataset[type], event.target.value, event.target); });
  }
  network.addEventListener("change", render);
  const code = codeInAddress();
  if (code) run("openDemo", { code });
  network.follow();
  setInterval(async () => { await network.tick(); render(); }, 5000); // Times pass, and late requests close.

  fillBrand(BRAND.care);
  keepOneTab();
  render();
  startGlass();
  return panel;
}

/** A first password from headquarters opens this screen only. */
const newPassword = `<section class="glass thick pane narrow stack"><h1 tabindex="-1">Choose your own password</h1>
  <p>Headquarters gave you a password for the first time only. Choose one that nobody else knows.</p>${passwordForm()}</section>`;

/* ---- The profile form. HQ also sets the place. ---- */
const SIDES = { N: "North", NE: "North-east", E: "East", SE: "South-east", S: "South", SW: "South-west", W: "West", NW: "North-west" };
export function whereIs({ east, north }) {
  const turn = Math.round(Math.atan2(north, east) / (Math.PI / 4));
  return { km: Number(Math.hypot(east, north).toFixed(1)), side: ["E", "NE", "N", "NW", "W", "SW", "S", "SE"][(turn + 8) % 8] };
}
export const placeText = (provider) => { const { km, side } = whereIs(provider); return `${km} km ${SIDES[side].toLowerCase()} of the centre`; };
export const hoursText = ({ opens, closes }) => (opens === closes ? "All day" : `${opens} to ${closes}`);
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const DAYS = [1, 2, 3, 4, 5, 6, 0].map((day) => [day, DAY_NAMES[day]]); // The week starts on Monday.
export function daysText(days) {
  if (days.length === 7) return "Every day";
  if (days.length === 6 && !days.includes(0)) return "Mon to Sat";
  return DAYS.filter(([day]) => days.includes(day)).map(([, name]) => name).join(", ");
}

export function profileForm(provider, { place, account = false, action = "saveProfile" }) {
  const item = provider ?? { kind: "clinic", services: [], fee: 300, opens: "09:00", closes: "18:00", slotMin: 15, noticeMin: 15, east: 2, north: 0, instant: true };
  const { km, side } = whereIs(item);
  return `<form class="stack" data-form="${action}" novalidate>
    <div class="pair">${input({ name: "name", label: "Name", value: item.name, more: 'maxlength="80" required' })}${select({ name: "kind", label: "Type", value: item.kind, options: Object.entries(KINDS) })}</div>
    ${provider ? "" : '<p class="small">Please use an invented name, never a real hospital or doctor.</p>'}
    ${input({ name: "area", label: "Area or street", value: item.area, more: 'maxlength="80"' })}
    ${place ? `<div class="pair">${input({ name: "km", label: "Distance from the centre, km", value: km, more: 'inputmode="decimal" maxlength="5" required' })}${select({ name: "side", label: "Direction", value: side, options: Object.entries(SIDES) })}</div>` : ""}
    ${ticks({ name: "services", label: "Types of care", options: DEPARTMENTS.map(({ id, name }) => [id, name]), chosen: item.services })}
    <div class="pair">${input({ name: "opens", label: "Opens", value: item.opens, type: "time", more: "required" })}${input({ name: "closes", label: "Closes", value: item.closes, type: "time", more: "required" })}</div>
    <p class="small">The same time twice means open all day.</p>
    <div class="pair">${input({ name: "fee", label: "Fee, ₹", value: item.fee, more: 'inputmode="numeric" maxlength="6" required' })}${select({ name: "slotMin", label: "One visit takes", value: item.slotMin, options: [15, 20, 30, 60].map((n) => [n, `${n} minutes`]) })}</div>
    <div class="pair">${input({ name: "noticeMin", label: "Notice before a visit, minutes", value: item.noticeMin, more: 'inputmode="numeric" maxlength="4" required' })}
    ${select({ name: "instant", label: "New bookings", value: item.instant, options: [[true, "Confirm at once"], [false, "We answer each one"]] })}</div>
    ${select({ name: "stepFree", label: "Entrance", value: item.stepFree ?? false, options: [[false, "Has steps, or not checked"], [true, "Step-free"]] })}
    ${account ? newAccountFields : ""}
    <div class="actions"><button class="button primary" type="submit">Save</button></div></form>`;
}
