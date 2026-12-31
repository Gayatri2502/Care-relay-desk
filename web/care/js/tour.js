/**
 * The guided demo: one rescue from the broken scanner to the patient's yes, without a sign-in.
 * The visitor takes both parts, the hospital's manager and one patient. Every step is the real one:
 * the server's rules, the three scan centres and the AI agents. See server/care/tour.js.
 */
import { BRAND } from "../../shared/config.js";
import { startGlass } from "../../shared/glass.js";
import { esc, fillBrand } from "../../shared/html.js";
import { arrive, morph } from "../../shared/morph.js";
import { press } from "../../shared/press.js";
import { keepOneTab } from "../../shared/sheet.js";
import { whenIn } from "../../shared/time-zone.js";
import { offers as question } from "./care-views.js";
import { deskSheet } from "./desk-sheet.js";
import { PanelNetwork } from "./network/panel-network.js";
import { needOf, standing, summary } from "./network/rescue.js";
import { button } from "./panel.js";
import { figures, points, priorityBox, shiftOf, whereTo } from "./rescue-views.js";

const STEPS = ["It breaks", "A new plan", "Hospital's yes", "Patient's yes", "Done"];
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Only this page's memory holds the records, so loading the page again starts a new demo.
const kept = new Map();
const network = new PanelNetwork("tour", { storage: { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: (key) => kept.delete(key) }, locks: null });
const view = document.querySelector("#view");
const tour = { network, checked: false, problem: "", planMs: 0, startedAt: 0, seconds: 0 };

const when = (ms) => whenIn(ms, network.zone, network.clock());
const plan = () => network.state.rescues.at(-1);
const nameOf = (id) => network.patient(id)?.name ?? "A patient";
/** Which scene comes next. It follows from the records, so it can never run ahead of them. */
function step() {
  const rescue = plan();
  if (!rescue) return 0;
  if (rescue.status === "planned") return tour.checked || rescue.deals.length || !rescue.asked.length ? 2 : 1;
  return network.state.guest?.status === "offered" && network.state.offers.some((item) => standing(item, network.clock()) === "offered") ? 3 : 4;
}

const table = (head, rows, label = "Patients") => `<div class="glass thick table-box"><div class="scroll plan" tabindex="0" role="region" aria-label="${label}"><table><thead><tr>${head.map((label) => `<th scope="col">${label}</th>`).join("")}</tr></thead><tbody>${rows.map(([who, ...cells]) => `<tr><th scope="row">${who}</th>${cells.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody></table></div></div>`;
const planTable = (rescue) => table(["Patient", "Old time", "New time and place"], rescue.items.map((item) => [esc(nameOf(item.patientId)), `<span class="num">${esc(when(item.from))}</span>`,
  `${item.status === "proposed" ? `<b class="num">${esc(when(item.slotStart))}</b> <span class="small num">${shiftOf(item)}</span><br>` : "<b>A person calls</b><br>"}${whereTo({ ...item, state: item.status })}`]));
/** Why a centre says yes to another organisation's patients. */
const helpTable = () => `<section class="glass thick pane stack"><h2>Why would a centre help? The help ledger</h2><p>One patient taken is one point. When the scanner of a helper fails, the other centres open extra times for it first. No money, and no patient's name.</p></section>
  ${table(["Organisation", "Balance", "If its machine fails"], network.state.help.standings.map((item) => [esc(item.name), `<b class="num">${points(item.points)}</b>`, item.places ? `${count(item.places, "extra place")} at each centre` : "Normal free times"]), "The help ledger")}`;
const scene = (role, title, html, actions) => `<section class="glass thick pane stack"><p class="small"><b>${role}</b></p><h1 tabindex="-1">${title}</h1>${html}
  ${tour.problem ? `<p class="notice" role="alert">${esc(tour.problem)}</p>` : ""}<div class="actions">${actions}</div></section>`;

const SCENES = [
  () => {
    const scans = network.state.bookings.filter((item) => item.service === "scan" && item.status === "accepted").sort((a, b) => a.slotStart - b.slotStart);
    return `${scene("You are the manager of Lantern Hill Hospital", "Your only CT scanner has just broken", `<p class="lead">${count(scans.length, "patient has", "patients have")} a scan booked on it. Normally, somebody now calls every patient and every other scan centre.</p>`, button("Report the broken scanner", "reportBroken", "", "button primary"))}
      ${table(["Patient", "Booked scan"], scans.map((item) => [esc(nameOf(item.patientId)), `<span class="num">${esc(when(item.slotStart))}</span>`]))}`;
  },
  (rescue) => {
    const { all, planned } = summary(rescue, network.clock());
    if (rescue.centre) return `${scene("The hospital, a moment later", `Now the scanner of ${esc(rescue.centre.name)} breaks too`, `<p class="lead">It had taken ${count(all, "patient")} from Lantern Hill Hospital. ${planned === all ? `${all === 1 ? "The patient has" : `All ${all} have`} another place already` : `${planned} of ${all} have another place already`}, at the other centres.</p>${priorityBox(rescue)}
      ${rescue.silent.length ? `<p class="notice">${esc(rescue.silent.join(", "))} did not answer. The plan does without.</p>` : ""}
      ${rescue.asked.length ? `<p>Our AI agent can ask ${rescue.asked.map((item) => `<b>${esc(item.name)}</b>`).join(" and ")} for a better offer again.</p>` : ""}`,
    `${button("Ask the centres' agents", "askAgents", "", "button primary")}${button("Skip the agents", "skip")}`)}
      ${figures(rescue, network.clock())}${planTable(rescue)}`;
    return `${scene("The hospital", `${planned} of ${all} patients have a new time`, `<p class="lead">The plan was ready in ${tour.planMs < 1000 ? "less than a second" : `${(tour.planMs / 1000).toFixed(1)} seconds`}. We asked ${count(rescue.asked.length, "independent scan centre")}, each with its own website: ${rescue.asked.map((item) => `<b>${esc(item.name)}</b>`).join(", ")}. They got no names. Fixed rules made this plan, not AI.</p>
      ${rescue.silent.length ? `<p class="notice">${esc(rescue.silent.join(", "))} did not answer. The plan does without.</p>` : ""}
      <p>Now our AI agent can ask the centres' own agents for a lower group fee and extra times. This takes about 10 seconds.</p>`,
    `${button("Ask the centres' agents", "askAgents", "", "button primary")}${button("Skip the agents", "skip")}`)}
      ${figures(rescue, network.clock())}${planTable(rescue)}`;
  },
  (rescue) => {
    const { planned } = summary(rescue, network.clock());
    const { deals } = rescue;
    return `${scene("You are still the manager", planned ? "Nothing has changed yet. Do you approve?" : "No patient can be moved by this plan", `${deals.length ? `<p><b>Group offers are in this plan:</b> ${deals.map((item) => `${esc(item.name)}, <span class="num">₹${item.fee} instead of ₹${item.usual}</span>`).join("; ")}.</p>` : ""}
      ${rescue.asked.length ? "" : '<p class="notice">No scan centre answered, so nobody could be moved.</p>'}
      <p class="lead">${planned ? "After your yes, each patient is asked. A scan moves only when the patient says yes too. Urgent patients are never moved by software: a person calls them." : "The team calls these patients."}</p>`,
    button(planned ? `Approve, and ask ${count(planned, "patient")}` : "Close the plan and start calling", "approvePlan", "", "button primary"))}
      ${figures(rescue, network.clock())}${planTable(rescue)}`;
  },
  () => {
    const { guest, offers } = network.state;
    return `${scene("Now you are a patient", `${esc(guest.name)}'s phone`, '<p class="lead">Each patient is asked separately, and decides alone. Please answer for this one.</p>', "")}
      <div class="handset"><p class="who small"><b>${esc(guest.name)}</b>, signed in</p>${question({ when, offers: offers.map((item) => ({ ...item, open: true })) })}</div>`;
  },
  (rescue) => {
    const { guest } = network.state;
    const { waiting, call } = summary(rescue, network.clock());
    const from = rescue.centre?.name ?? "Lantern Hill Hospital";
    const item = rescue.items.find((one) => one.bookingId === guest?.bookingId);
    const [title, text] = item?.status === "accepted"
      ? [`${esc(guest.name)}'s scan has moved`, `The scan was at ${esc(from)}, <span class="num">${esc(when(item.from))}</span>. Now it is at <b>${esc(item.place.name)}</b>, a different organisation, <b class="num">${esc(when(item.slotStart))}</b>. The centre's own reference is <b class="num">${esc(item.reference)}</b>.`]
      : item?.status === "refused" ? [`${esc(guest.name)} said no, so nothing moved`, "The hospital's list now says: please call. The centre has its time back."]
        : ["Nobody was moved", "The time to answer is over, or no time was left. The team calls these patients."];
    return `${scene("The result", title, `<p class="lead">${text}</p>
      <p>${waiting ? `${count(waiting, "other patient")} can still answer. ` : ""}${call ? `The team calls ${call}.` : ""} ${rescue.centre ? (item?.status === "accepted" ? "Two scanners failed, and the patient still has a scan." : "") : `You saw the whole rescue in ${tour.seconds} seconds.`}</p>
      <ul class="rules"><li>${item?.status === "accepted" ? "Two people said yes before one scan moved." : "No scan moves without the patient's yes."}</li><li>The centres got numbers and times, never a name.</li><li>${rescue.deals.length ? "AI agents got better offers from the centres. Fixed rules made the plan." : "Fixed rules made the plan, not AI."}</li><li>The same steps work for a closed room or an absent doctor.</li></ul>`,
    `${!rescue.centre && item?.status === "accepted" ? button(`What if ${esc(item.place.name)} fails too?`, "centreBreaks", "", "button primary") : ""}${button("Start again", "start", "", rescue.centre || item?.status !== "accepted" ? "button primary" : "button")}<a class="button" href="results.html">See 1000 measured breakdowns</a>`)}
      ${figures(rescue, network.clock())}${helpTable()}`;
  },
];

let last = "";
let shown = -1;
function render() {
  if (!network.fresh) {
    view.innerHTML = `<section class="glass thick pane narrow stack"><h1 tabindex="-1">${network.problem ? "The demo can't start" : "One moment"}</h1>${network.problem ? `<p>${esc(network.problem)}</p><div>${button("Try again", "start", "", "button primary")}</div>` : ""}</section>`;
    return;
  }
  const now = step();
  if (now === 4 && shown !== 4) tour.seconds = Math.round((performance.now() - tour.startedAt) / 1000);
  const html = `<ol class="steps" aria-label="Your progress">${(plan()?.centre ? ["It breaks too", ...STEPS.slice(1)] : STEPS).map((label, i) => `<li class="${i < now ? "done" : ""}" ${i === now ? 'aria-current="step"' : ""}>${label}</li>`).join("")}</ol>${SCENES[now](plan())}`;
  if (html === last) return;
  if (now === shown) morph(view, html); else view.innerHTML = html;
  last = html;
  if (now !== shown && shown !== -1) {
    scrollTo({ top: 0 });
    arrive(...[...view.children].slice(1)); // The row of steps stays where it is.
    view.querySelector("h1").focus({ preventScroll: true });
  }
  shown = now;
}

const ACTIONS = {
  start: async () => {
    const answer = await network.do("start");
    if (answer.ok) Object.assign(tour, { checked: false, startedAt: performance.now() });
    return answer;
  },
  reportBroken: async () => {
    const from = performance.now();
    const answer = network.do("reportBroken").finally(() => { tour.planMs = performance.now() - from; });
    return answer;
  },
  askAgents: () => { deskSheet(tour, plan().id, (rescue) => needOf(rescue, (id) => network.booking(id), network.clock())); return { ok: true }; },
  centreBreaks: async () => {
    const answer = await network.do("centreBreaks");
    if (answer.ok) tour.checked = false;
    return answer;
  },
  skip: () => { tour.checked = true; return { ok: true }; },
  approvePlan: () => network.do("approvePlan"),
  "care.acceptOffer": () => network.do("answerOffer", { yes: true }),
  "care.refuseOffer": () => network.do("answerOffer", { yes: false }),
};
document.addEventListener("click", async ({ target }) => {
  const pressed = target.closest("[data-do]");
  if (!Object.hasOwn(ACTIONS, pressed?.dataset.do ?? "")) return;
  const answer = await press("tour", ACTIONS[pressed.dataset.do], { from: pressed }); // One key: one step at a time.
  if (!answer) return;
  tour.problem = answer.ok ? "" : answer.reason;
  render();
});
network.addEventListener("change", render);

fillBrand(BRAND.care);
keepOneTab();
startGlass();
render();
ACTIONS.start().then(render);
