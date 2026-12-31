// The "Disruptions" part of a hospital's panel: what broke, where everyone can go, the manager's
// yes, and who still needs a call. The rules are in network/rescue.js and on the server.
import { departmentName } from "../../shared/departments.js";
import { esc } from "../../shared/html.js";
import { select } from "../../shared/sheet.js";
import { longText } from "../../shared/time-zone.js";
import { MINUTE } from "../../shared/time.js";
import { BACK, WHY_PERSON, needOf, needsCall, standing, summary } from "./network/rescue.js";
import { HELP_DAYS } from "./network/help.js";
import { deskSheet } from "./desk-sheet.js";
import { ask, button, link, sr, tag, then } from "./panel.js";
import { table } from "./table.js";

const nameOf = (panel, id) => panel.network.patient(id)?.name ?? "A patient";
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const OUT = { machine: "is out of use", room: "is closed", doctor: "is away" };

export const openRescues = (panel) => panel.network.state.rescues.filter((item) => item.status !== "closed");
/** How many decisions wait for this hospital: a plan without a yes, and calls. */
export const waitingRescues = (panel) => {
  const now = panel.network.clock();
  return openRescues(panel).reduce((sum, item) => sum + (item.status === "planned" ? 1 : item.items.filter((one) => needsCall(one, now)).length), 0);
};

const STATE = {
  proposed: ["wait", "In the plan"], offered: ["wait", "Asked"], accepted: ["good", "Said yes, moved"], person: ["late", "Call"], refused: ["late", "Call"], late: ["late", "Call"],
  called: ["off", "Called"], again: ["off", "In the second plan"], kept: ["off", "Keeps the old time"], over: ["off", "Cancelled before"],
};
export const shiftOf = ({ slotStart, from }) => (slotStart === from ? "Same time" : `${longText(Math.abs(slotStart - from) / MINUTE)} ${slotStart > from ? "later" : "earlier"}`);
const placeOf = ({ place, doctorName }) => `${esc(place.name)}${place.own ? ' <span class="small">(here)</span>' : ""}${doctorName && doctorName !== place.name ? `<br><span class="small">${esc(doctorName)}</span>` : ""}`;

const hasPlace = (item) => item.place && ["proposed", "offered", "accepted"].includes(item.state);
/** The new place, or why there is none. */
export const whereTo = (item) => (hasPlace(item) ? placeOf(item) : `<span class="small">${esc(WHY_PERSON[item.why] ?? "")}</span>`);

export function figures(rescue, now) {
  const { all, planned, waiting, moved, call, shift } = summary(rescue, now);
  const figure = (value, label, note, tone = "") => `<div class="figure ${tone}"><span class="value num">${value}</span><span><b>${label}</b><span class="small">${note}</span></span></div>`;
  return `<div class="figures glass thick">
    ${figure(all, "Affected", "Booked visits")}
    ${rescue.status === "planned" ? figure(planned, "New time found", shift === null ? "" : `About ${longText(shift)} away from the old time`) : figure(waiting, "Waiting", "For the patient's answer") + figure(moved, "Moved", "The patient said yes")}
    ${figure(call, rescue.status === "planned" ? "Need a call" : "To call", call ? "No time that fits, or urgent" : "Nobody", call ? "hot" : "")}
  </div>`;
}

/** The group offers that the centres' agents made, or the way to ask for them. */
function offers(panel, rescue) {
  if (rescue.kind !== "machine" || rescue.status !== "planned" || !rescue.asked.length || !rescue.items.some((item) => item.why !== "urgent")) return "";
  const { deals = [] } = rescue;
  return `<div class="decide"><p>${deals.length ? `<b>Group offers are in this plan:</b> ${deals.map((item) => `${esc(item.name)}, <span class="num">₹${item.fee} instead of ₹${item.usual}, until ${esc(panel.when(item.until))}</span>`).join("; ")}.`
    : "<b>Can the centres do more for all your patients together?</b> Our AI agent can ask their agents for a lower fee and for times that are not on their lists."}</p>
    <div class="row-actions">${deals.length ? button("Back to the plan without offers", "dropOffers", rescue.id) : ""}${button(deals.length ? "Ask again" : "Ask the centres' agents", "askAgents", rescue.id)}</div></div>`;
}

const planText = ({ placed, call, shift, drive }) => `${count(placed, "patient")} with a new time${placed ? `, on average ${longText(shift)} away from the old one, with a drive of ${longText(drive)}` : ""}${call ? `, and ${count(call, "call")}` : ""}`;
/** What the centre's own help for others is worth now that its scanner failed. */
export function priorityBox({ centre, priority }) {
  if (!centre) return "";
  const { places, points, times, now, without } = priority;
  if (!places) return `<p class="small">${esc(centre.name)} has not helped others more than it was helped, so it gets the normal free times.</p>`;
  if (!times) return `<p class="notice">${esc(centre.name)} has earned extra times, but the other centres could not check that right now. This plan uses the normal free times.</p>`;
  return `<div class="priority"><p><b>${esc(centre.name)} helped before, so it gets help first now.</b> It took ${count(points, "patient")} more than it gave away. The other centres open ${count(times, "extra time")} that they keep for helpers.</p>
    <dl class="versus"><div><dt>With the help ledger</dt><dd>${planText(now)}</dd></div><div><dt>Without it</dt><dd>${planText(without)}</dd></div></dl></div>`;
}

export const points = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");
/** The help ledger: who took whose patients. "me" is this organisation, or nothing at headquarters. */
export function ledgerView(panel, me = "") {
  const { standings, lines } = panel.network.state.help;
  return `${table(panel, {
    id: "help", title: "Help ledger", rows: standings, sort: ["points", true], empty: "Nobody has taken a patient yet.",
    columns: [
      { id: "name", label: "Organisation", cell: (item) => `<b>${esc(item.name)}</b>${item.id === me ? ' <span class="small">(you)</span>' : ""}`, value: (item) => item.name },
      { id: "gave", label: "Took from others", num: true, wide: true, cell: (item) => `<span class="num">${item.gave}</span>`, value: (item) => item.gave },
      { id: "got", label: "Gave to others", num: true, wide: true, cell: (item) => `<span class="num">${item.got}</span>`, value: (item) => item.got },
      { id: "points", label: "Balance", cell: (item) => `<b class="num">${points(item.points)}</b>`, value: (item) => item.points },
      { id: "places", label: "If its machine fails", cell: (item) => (item.places ? tag("good", `${count(item.places, "extra place")} at each centre`) : tag("off", "Normal free times")), value: (item) => item.places },
    ],
  })}
  <section class="glass thick pane stack"><h2>How it works</h2>
    <p>Whoever takes a patient of another organisation gets one point, once the patient said yes. Whoever gives a patient away loses one. When a machine of an organisation above zero fails, the scan centres open extra times for it that they keep for helpers. Nobody loses a normal free time, and no money moves. Points count for ${HELP_DAYS} days.</p>
    ${lines.length ? `<h3>Latest</h3><ol class="line-list">${together(lines).slice(0, 8).map((item) => `<li><time class="num small">${esc(panel.when(item.day).replace(/,? \d\d:\d\d$/, ""))}</time> <span><b>${esc(item.by)}</b> took ${count(item.n, "patient")} from ${esc(item.of)}</span></li>`).join("")}</ol>` : ""}
    <p class="small">The ledger has organisations and days, never a patient.</p></section>`;
}
/** Several patients on one day between the same two are one line, the newest first. */
function together(lines) {
  const found = new Map();
  for (const item of lines) {
    const key = `${item.day} ${item.by} ${item.of}`;
    found.set(key, { ...item, n: (found.get(key)?.n ?? 0) + 1 });
  }
  return [...found.values()].reverse();
}

/** Which organisations were asked, and who did not answer. */
function asked({ asked: centres, silent, kind, centre }) {
  if (kind !== "machine") return "<p class=\"small\">We looked at your own free doctors, and at every other provider in the network that confirms at once.</p>";
  if (!centres.length && !silent.length) return '<p class="notice">No scan centre is connected yet, so nobody could be moved.</p>';
  return `<p class="small">${centres.length ? `We asked ${count(centres.length, "independent scan centre")}: ${centres.map((item) => `<b>${esc(item.name)}</b> (${count(item.free, "free time")})`).join(", ")}. They got no names.` : ""}</p>
    ${silent.length ? `<p class="notice">${esc(silent.join(", "))} did not answer. The plan does without ${silent.length === 1 ? "it" : "them"}.</p>` : ""}`;
}

/** The demo's second breakdown: only when a centre has a patient, and one at a time. */
const canFail = (panel, rescue) => rescue.status === "offered" && !rescue.centre && !openRescues(panel).some((item) => item.centre)
  && rescue.items.some((item) => item.place?.kind === "centre" && ["offered", "accepted"].includes(standing(item, panel.network.clock())));

function rescueView(panel, rescue) {
  const now = panel.network.clock();
  const planned = rescue.status === "planned";
  const skip = panel.callFirst;
  const rows = rescue.items.map((item) => ({ ...item, id: item.bookingId, state: planned && skip.includes(item.bookingId) ? "person" : standing(item, now), why: planned && skip.includes(item.bookingId) ? "chosen" : standing(item, now) === "late" ? "late" : item.why }));
  const send = rows.filter((item) => item.state === "proposed").length;
  const act = (item) => {
    const who = sr(nameOf(panel, item.patientId));
    if (planned && item.status === "proposed") return button(`${skip.includes(item.id) ? "Use the plan" : "Call instead"}${who}`, "callInstead", item.id, "button mini");
    return !planned && ["person", "refused", "late"].includes(item.state) ? button(`Called${who}`, "settleCall", `${rescue.id} ${item.id}`, "button mini primary") : "";
  };
  return `
  <section class="glass thick pane stack" aria-label="${esc(rescue.name)}">
    <div class="pane-top"><h2>${esc(rescue.name)} ${OUT[rescue.kind]}</h2>${rescue.centre ? (rescue.status === "offered" ? button("Close this plan", "worksAgain", rescue.id, "button mini") : "") : button(rescue.kind === "doctor" ? "Is back" : "Works again", "askWorksAgain", rescue.id, "button mini")}</div>
    ${rescue.centre ? `<p class="num">It failed ${esc(panel.when(rescue.reportedAt))}, after it had taken your patients. They need another place, and they are the only ones in this plan.</p>` : `<p class="num">Reported ${esc(panel.when(rescue.reportedAt))}. ${rescue.until === "unknown" ? "Nobody knows yet when it ends, so we planned for two days." : `Expected to end: ${esc(panel.when(rescue.backAt))}.`} New visits are stopped.</p>`}
    ${asked(rescue)}
    ${priorityBox(rescue)}
    ${rescue.items.length ? "" : "<p><b>No booked visit is affected.</b></p>"}
    ${offers(panel, rescue)}
    ${planned && rescue.items.length ? `<div class="decide"><p><b>${send ? "Nothing has changed yet." : "Nobody can be moved by this plan."}</b> ${send ? "After your yes, each patient is asked. A visit moves only when the patient says yes too." : "Please call these patients."}</p>${button(send ? `Approve, and ask ${count(send, "patient")}` : "Close the plan and start calling", "approvePlan", rescue.id, "button primary")}</div>` : ""}
    ${canFail(panel, rescue) ? `<div class="decide"><p><b>What if a second scanner fails?</b> For this demo you can break the centre that has most of your patients. They get a new plan at once.</p>${button("Break a centre's scanner", "centreBreaks", rescue.id)}</div>` : ""}
  </section>
  ${rescue.items.length ? `${figures({ ...rescue, items: rows.map((item) => ({ ...item, status: item.state === "late" ? "offered" : item.state })) }, now)}
  ${table(panel, {
    id: `rescue-${rescue.id}`, title: planned ? "The plan" : "Patients", rows, sort: ["from"], size: 30,
    filters: planned ? [] : [{ id: "state", label: "Show", options: [["call", "To call"], ["offered", "Waiting"], ["accepted", "Moved"]], fits: (item, value) => (value === "call" ? ["person", "refused", "late"].includes(item.state) : item.state === value) }],
    columns: [
      { id: "who", label: "Patient", cell: (item) => (panel.network.booking(item.id) ? link(nameOf(panel, item.patientId), "openVisit", item.id) : `<b>${esc(nameOf(panel, item.patientId))}</b>`), value: (item) => nameOf(panel, item.patientId) },
      { id: "from", label: "Old time", wide: !planned, cell: (item) => `<span class="num">${esc(panel.when(item.from))}</span>`, value: (item) => item.from },
      { id: "needs", label: "Needs", wide: true, cell: (item) => { return `<span class="small">${esc([departmentName(item.service), item.contrast && "contrast", item.stepFree && "step-free"].filter(Boolean).join(", "))}</span>`; } },
      { id: "to", label: "New time", cell: (item) => `${hasPlace(item) ? `<b class="num">${esc(panel.when(item.slotStart))}</b><br><span class="small num">${shiftOf(item)}</span>` : '<span class="small wide-only">None</span>'}<span class="phone">${whereTo(item)}</span>`, value: (item) => item.slotStart || Infinity },
      { id: "place", label: "New place", wide: true, cell: whereTo, value: (item) => item.place?.name ?? "" },
      { id: "state", label: "Status", wide: planned, cell: (item) => `${tag(...STATE[item.state])}${item.state === "offered" ? `<br><span class="small num">Answer by ${esc(panel.when(item.keptUntil))}</span>` : item.reference ? `<br><span class="small num">${esc(item.reference)}</span>` : ""}`, value: (item) => STATE[item.state][1] },
      { id: "do", label: "", cell: act },
    ],
  })}` : ""}`;
}

export function rescueScreen(panel) {
  const open = openRescues(panel);
  const past = panel.network.state.rescues.filter((item) => item.status === "closed").toReversed();
  return `<div class="stack">
    ${open.length ? open.toReversed().map((item) => rescueView(panel, item)).join("") : `<section class="glass thick pane stack"><h2>Nothing is broken</h2>
      <p>When a machine fails, a room closes or a doctor is away, report it here. You get one plan that moves every booked visit to a free time somewhere else, also at other organisations. You approve it, and then each patient says yes or no.</p>
      <div>${button("Something broke", "somethingBroke", "", "button primary")}</div></section>`}
    ${past.length ? `<section class="glass thick pane stack"><h2>Over</h2><ul class="todo">${past.map((item) => `<li><div><b>${esc(item.name)}</b><p class="small num">${esc(panel.when(item.reportedAt))} to ${esc(panel.when(item.closedAt))}. ${count(item.items.length, "visit")} affected, ${item.items.filter((one) => one.status === "accepted").length} moved, ${item.items.filter((one) => one.status === "called").length} called.</p></div></li>`).join("")}</ul></section>` : ""}
    ${ledgerView(panel, panel.me)}
  </div>`;
}

/* ---- Pop-ups and buttons ---- */
export const rescueSheets = {
  broke(panel, { id = "" }) {
    const me = panel.network.provider(panel.me);
    const down = new Set(openRescues(panel).map((item) => item.thingId));
    const coming = (uses) => panel.network.state.bookings.filter((item) => uses.includes(item.doctorId) && ["requested", "accepted"].includes(item.status) && item.slotStart > panel.network.clock()).length;
    const all = [...me.things.map((item) => [item.id, item.name, item.kind === "machine" ? [item.id] : item.doctors]), ...me.doctors.map((item) => [item.id, `${item.name} is away`, [item.id]])].filter(([one]) => !down.has(one));
    if (!all.length) return { title: "Something broke", html: `<p>${me.doctors.length || me.things.length ? "You reported everything already." : "Please add a doctor first."}</p><div class="actions">${button("Close", "closeSheet")}</div>` };
    return { title: "Something broke", html: `<form class="stack" data-form="reportBroken" novalidate>
      ${select({ name: "id", label: "What can't be used?", value: id, options: all.map(([one, name, uses]) => [one, `${name} (${count(coming(uses), "coming visit")})`]) })}
      ${select({ name: "until", label: "Until when?", options: Object.entries(BACK) })}
      <p class="small">New visits there stop at once. You see a plan first: no patient hears anything before your yes.</p>
      <div class="actions"><button class="button primary" type="submit">Stop new visits and make a plan</button>${button("Discard", "closeSheet")}</div></form>` };
  },
  worksAgain(panel, { id }) {
    const rescue = openRescues(panel).find((item) => item.id === id);
    if (!rescue) return { title: "This is over already", html: `<div class="actions">${button("Close", "closeSheet")}</div>` };
    const { waiting, moved } = summary(rescue, panel.network.clock());
    return ask({ title: rescue.kind === "doctor" ? `Is ${rescue.name} back?` : `Does ${rescue.name} work again?`, yes: "Yes, open it again", action: "worksAgain", value: id, no: "No, not yet", danger: false,
      html: `<p>Patients can book there again. ${waiting ? `${count(waiting, "patient has", "patients have")} not answered yet, and will keep the old time. ` : ""}${moved ? `${count(moved, "visit that moved stays", "visits that moved stay")} at the new place.` : ""}</p>` });
  },
};

export const rescueActions = {
  somethingBroke: (panel) => panel.open("broke"),
  reportBroken: (panel, values) => then(panel.network.do("reportBroken", values), () => { panel.go({ tab: "rescues", callFirst: [] }); return { said: "New visits there are stopped. Please check the plan." }; }),
  askAgents: (panel, id) => { deskSheet(panel, id, (rescue) => needOf(rescue, (one) => panel.network.booking(one), panel.network.clock())); return { ok: true }; },
  dropOffers: (panel, id) => then(panel.network.do("useOffers", { id, offers: {} }), () => ({ said: "The plan is back to the normal times and fees." })),
  centreBreaks: (panel, id) => then(panel.network.do("centreBreaks", { id }), () => { panel.callFirst = []; return { said: "A centre's scanner is out of use. Please check the new plan." }; }),
  callInstead: (panel, id) => { panel.callFirst = panel.callFirst.includes(id) ? panel.callFirst.filter((one) => one !== id) : [...panel.callFirst, id]; return { ok: true }; },
  approvePlan: (panel, id) => then(panel.network.do("approvePlan", { id, call: panel.callFirst }), ({ asked: sent, call }) => { panel.callFirst = []; return { said: `${count(sent, "patient was", "patients were")} asked. ${call ? `Please call ${call}.` : ""}` }; }),
  settleCall: (panel, value) => { const [id, bookingId] = value.split(" "); return then(panel.network.do("settleCall", { id, bookingId }), () => ({ said: "Marked as called." })); },
  askWorksAgain: (panel, id) => panel.open("worksAgain", { id }),
  worksAgain: (panel, id) => then(panel.network.do("worksAgain", { id }), () => { panel.close(); return { said: "It is open for visits again." }; }),
};
