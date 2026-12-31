/**
 * The day before the lights go out. The hospital's manager locks a copy of the coming scans and
 * leaves it with a partner. Then every screen of the hospital goes dark, and the manager goes on at
 * the partner's own website (web/scans/lights-out.html).
 *
 * The browser makes the code and locks the list. Our server passes on what it cannot read, and
 * never gets the code.
 */
import { BRAND } from "../../shared/config.js";
import { startGlass } from "../../shared/glass.js";
import { esc, fillBrand } from "../../shared/html.js";
import { lockCopy, makeCode } from "../../shared/locked-copy.js";
import { press } from "../../shared/press.js";
import { keepOneTab } from "../../shared/sheet.js";
import { whenIn } from "../../shared/time-zone.js";
import { PanelNetwork } from "./network/panel-network.js";
import { button } from "./panel.js";

const STEPS = ["Before", "Locked away", "Lights out"];
const kept = new Map(); // Only this page's memory holds the demo.
const network = new PanelNetwork("tour", { storage: { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: (key) => kept.delete(key) }, locks: null });
const view = document.querySelector("#view");
const page = { step: 0, list: null, code: "", sealed: "", places: [], problem: "" };
const when = (ms) => whenIn(ms, page.list.zone, network.clock());

const scene = (role, title, html, actions) => `<section class="glass thick pane stack"><p class="small"><b>${role}</b></p><h1 tabindex="-1">${title}</h1>${html}
  ${page.problem ? `<p class="notice" role="alert">${esc(page.problem)}</p>` : ""}<div class="actions">${actions}</div></section>`;
const names = () => page.places.map((item) => `<b>${esc(item.name)}</b>`).join(" and ");

const SCENES = [
  () => `${scene("You are the manager of Lantern Hill Hospital", "One day, every screen here may be dark", `<p class="lead">After a cyber attack or a long power cut, a hospital can't even see who is coming tomorrow. So leave a locked copy of your coming scans with a partner, before that day.</p>
      <p>This is all that goes into the copy. No name, no age and no reason for the scan.</p>`, button("Lock the copy and store it", "lock", "", "button primary"))}
    <div class="glass thick table-box"><div class="scroll plan" tabindex="0" role="region" aria-label="Coming scans"><table><thead><tr>${["Patient number", "Booked time", "Phone", "Needs"].map((name) => `<th scope="col">${name}</th>`).join("")}</tr></thead><tbody>${page.list.rows.map((item) => `<tr><th scope="row">${esc(item.who)}</th><td class="num">${esc(when(item.at))}</td><td class="num">${esc(item.phone)}</td><td>${[item.urgent && "urgent", item.contrast && "contrast", item.stepFree && "step-free"].filter(Boolean).join(", ") || "none"}</td></tr>`).join("")}</tbody></table></div></div>`,
  () => `${scene("Still the manager", "Print this code, and put it in the safe", `<p class="recovery num">${esc(page.code)}</p>
      <p class="lead">Your browser made the code and locked the list with it. ${names()} ${page.places.length === 1 ? "keeps" : "keep"} the locked copy for two days, and can't open it. We can't either: the code never left this page.</p>
      <p>Whoever has this paper can open the list. In real use, two people should keep half of it each.</p>`,
    `${button("Now switch everything off", "dark", "", "button primary")}${button("Print the code", "print")}`)}
    <section class="glass thick pane stack"><h2>What ${names()} can see</h2><p class="sealed small">${esc(page.sealed.slice(0, 420))}…</p></section>`,
  () => {
    const [place] = page.places;
    return scene("Later, without warning", "Lantern Hill Hospital is dark", `<p class="lead">No booking system, no website, no patient list. ${esc(BRAND.care)} is down too. You have a phone with internet, and the paper from the safe:</p><p class="recovery num">${esc(page.code)}</p>
      <p>The next page is on ${esc(place.name)}'s own website. It never asks ${esc(BRAND.care)} for anything. We don't really switch this website off, because other visitors use it now. But the next page has a security rule that lets it talk only to its own server.</p>`,
    `<a class="button primary" data-leave href="${esc(new URL("lights-out.html", place.url).href)}#${esc(page.code)}">Go to ${esc(place.name)}</a>`);
  },
];

let shown = -1;
function render() {
  document.body.classList.toggle("dark-day", page.step === 2);
  view.innerHTML = page.list
    ? `<ol class="steps" aria-label="Your progress">${STEPS.map((label, i) => `<li class="${i < page.step ? "done" : ""}" ${i === page.step ? 'aria-current="step"' : ""}>${label}</li>`).join("")}</ol>${SCENES[page.step]()}`
    : `<section class="glass thick pane narrow stack"><h1 tabindex="-1">${page.problem ? "The demo can't start" : "One moment"}</h1>${page.problem ? `<p>${esc(page.problem)}</p><div>${button("Try again", "start", "", "button primary")}</div>` : ""}</section>`;
  if (page.list && shown !== page.step && shown !== -1) {
    scrollTo({ top: 0 });
    view.querySelector("h1").focus({ preventScroll: true });
  }
  if (page.list) shown = page.step;
}

const ACTIONS = {
  async start() {
    const begun = await network.do("start");
    const answer = begun.ok ? await network.do("listToLock") : begun;
    if (answer.ok) Object.assign(page, { list: answer.list, step: 0 });
    return answer;
  },
  async lock() {
    const code = makeCode();
    const { id, sealed } = await lockCopy(code, page.list);
    const answer = await network.do("storeCopy", { id, sealed });
    if (answer.ok) Object.assign(page, { code, sealed, places: answer.kept, step: 1 });
    return answer;
  },
  print() { print(); return { ok: true }; },
  dark() { page.step = 2; return { ok: true }; },
};
async function run(action, from = null) {
  const answer = await press("lights-out", ACTIONS[action], { from });
  if (!answer) return;
  page.problem = answer.ok ? "" : answer.reason;
  render();
}
document.addEventListener("click", ({ target }) => {
  const pressed = target.closest("[data-do]");
  if (Object.hasOwn(ACTIONS, pressed?.dataset.do ?? "")) run(pressed.dataset.do, pressed);
});

fillBrand(BRAND.care);
keepOneTab();
startGlass();
render();
run("start");
