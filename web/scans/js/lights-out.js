/**
 * Lights-out help on a scan centre's site. The website of a hospital is down. Its manager types the
 * printed code here, and this browser opens the locked copy that this centre keeps. Then every
 * patient gets a new place, and the team calls each one.
 *
 * It works without the hospital's website and without the care network's website: the plan is made
 * in this browser, and only this centre's own server is asked (/api/copies). That server never
 * sees the code or anything about a patient. Nothing here is saved, so closing the page forgets it.
 */
import { BRAND } from "../../shared/config.js";
import { startGlass } from "../../shared/glass.js";
import { esc, fillBrand } from "../../shared/html.js";
import { copyId, openCopy, readCode } from "../../shared/locked-copy.js";
import { press } from "../../shared/press.js";
import { longText, whenIn } from "../../shared/time-zone.js";
import { WHY_PERSON, plan } from "../planner/network/rescue.js";

const MINUTE = 60_000;
const LOST = "This centre's server did not answer. Please try again.";
const view = document.querySelector("#view");
const page = { list: null, id: "", late: 0, centres: [], silent: [], lines: [], step: "code", problem: "", field: "", records: {}, ahead: 0, removed: false };
const now = () => Date.now() + page.ahead;
const when = (ms) => whenIn(ms, page.list.zone, now());
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

async function ask(body) {
  try {
    const response = await fetch("api/copies", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, records: page.records }), signal: AbortSignal.timeout(20_000) });
    if (!response.ok) return { ok: false, reason: response.status === 503 ? await response.text() : LOST };
    const sent = await response.json();
    page.records = sent.records;
    page.ahead = sent.now - Date.now();
    return sent.answer;
  } catch {
    return { ok: false, reason: LOST };
  }
}

/* ---- What the page shows ---- */
const button = (label, action, kind = "button", value = "") => `<button class="${kind}" type="button" data-do="${action}" data-value="${esc(value)}">${label}</button>`;
const needs = (item) => [item.urgent && "urgent", item.contrast && "contrast", item.stepFree && "step-free"].filter(Boolean).join(", ") || "none";
const panel = (role, title, html, actions = "") => `<section class="glass thick panel stack"><p class="small"><b>${role}</b></p><h1 tabindex="-1">${title}</h1>${html}
  ${page.problem ? `<p class="notice" role="alert">${esc(page.problem)}</p>` : ""}${actions ? `<div class="actions">${actions}</div>` : ""}</section>`;
const table = (label, head, rows) => `<section class="glass thick panel"><div class="scroll" tabindex="0" role="region" aria-label="${label}"><table><thead><tr>${head.map((name) => `<th scope="col">${name}</th>`).join("")}</tr></thead><tbody>${rows.map(([who, ...cells]) => `<tr><th scope="row">${esc(who)}</th>${cells.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody></table></div></section>`;
const place = (line) => `<b class="num">${esc(when(line.newAt))}</b><br>${esc(line.place.name)} <span class="small">${line.travelMin} min drive</span>`;

/** One patient on the call list: whom to call, what to say, and what came out of it. */
function callLine(line, i) {
  const open = line.status === "kept" && line.until > now();
  const what = {
    kept: () => open ? `Offer: <b class="num">${esc(when(line.newAt))}</b> at <b>${esc(line.place.name)}</b>, ${esc(line.place.area)}. Kept until <span class="num">${esc(when(line.until))}</span>.` : "The kept time is over. Please find new times.",
    booked: () => `Booked: <b class="num">${esc(when(line.newAt))}</b> at <b>${esc(line.place.name)}</b>. Reference <b class="num">${esc(line.reference)}</b>`,
    refused: () => "Said no. The centre has its time back.",
    unclear: () => `Nobody knows if ${esc(line.place?.name ?? "the centre")} booked this. Please call the centre.`,
    person: () => esc(line.why),
  }[line.status]();
  return `<li><div><p><b>${esc(line.who)}</b> <span class="num">${esc(line.phone)}</span> <span class="small">old time <span class="num">${esc(when(line.at))}</span>, needs: ${needs(line)}</span></p><p>${what}</p></div>
    ${open ? `<div class="actions">${button(`Said yes<span class="sr"> ${esc(line.who)}</span>`, "yes", "button primary mini", i)}${button(`Said no<span class="sr"> ${esc(line.who)}</span>`, "no", "button mini", i)}</div>` : ""}</li>`;
}

const SCENES = {
  code: () => panel(`Lights-out help at ${esc(BRAND.scans)}`, "Your hospital's website is down?", `<p class="lead">If your hospital left a locked copy of its bookings here, you can open it now. You need the printed recovery code.</p>
    <form class="stack" novalidate><div class="field"><label for="code">Recovery code, 20 letters and numbers</label><input id="code" name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="40" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX" value="${esc(page.field)}" ${page.problem ? 'aria-invalid="true"' : ""}></div>
    <div class="actions"><button class="button primary" type="submit">Open the copy</button></div></form>
    <ul class="small stack tight"><li>The code stays in this browser. ${esc(BRAND.scans)} cannot read your list, before or after.</li><li>This page asks only this centre's own server. It does not need your hospital's website or the care network's website.</li></ul>`),
  list: () => {
    const { list } = page;
    const rows = page.lines;
    return panel(`${esc(list.hospital)}, on ${esc(BRAND.scans)}'s website`, rows.length ? `Your list is open: ${count(rows.length, "coming scan")}` : "No scan in this copy is still to come", `<p class="lead">The copy was made ${now() - list.madeAt < MINUTE ? "just now" : `${longText((now() - list.madeAt) / MINUTE)} ago`}. Anything booked or changed after that is not in it. ${page.late ? `${count(page.late, "scan was", "scans were")} earlier than now.` : ""}</p>
      <p>It has no names: the numbers are your hospital's own patient numbers.</p>`, rows.length ? button("Find new places", "find", "button primary") : button("Close the list", "close", "button primary"))
      + (rows.length ? table("Coming scans", ["Patient", "Booked time", "Phone", "Needs"], rows.map((item) => [item.who, `<span class="num">${esc(when(item.at))}</span>`, `<span class="num">${esc(item.phone)}</span>`, needs(item)])) : "");
  },
  plan: () => {
    const placed = page.lines.filter((item) => item.status === "proposed").length;
    return panel("You are the manager", placed ? `${placed} of ${page.lines.length} patients can get a new time` : "No patient can be moved by this plan", `<p class="lead">${count(page.centres.length, "independent centre")} answered: ${page.centres.map((item) => `<b>${esc(item.name)}</b>`).join(", ") || "none"}. They got no patient numbers and no phone numbers. Fixed rules made this plan in your browser, not AI.</p>
      ${page.silent.length ? `<p class="notice">${esc(page.silent.join(", "))} did not answer. The plan does without.</p>` : ""}
      <p>Nothing is kept yet. After your yes, the centres keep these times, and your team calls each patient.</p>`,
    `${placed ? button(`Approve, and keep ${count(placed, "time")}`, "approve", "button primary") : button("Close the plan and start calling", "approve", "button primary")}${button("Look again", "find")}`)
      + table("The plan", ["Patient", "Old time", "New time and place"], page.lines.map((item) => [item.who, `<span class="num">${esc(when(item.at))}</span>`, item.status === "proposed" ? place(item) : `<b>A person calls</b><br><span class="small">${esc(item.why)}</span>`]));
  },
  calls: () => {
    const of = (status) => page.lines.filter((item) => item.status === status).length;
    const open = page.lines.filter((item) => item.status === "kept" && item.until > now()).length;
    const again = page.lines.some((item) => item.status === "kept" && item.until <= now());
    return panel(esc(page.list.hospital), open ? `Now call your patients: ${open} to go` : "The call list is done", `<p class="lead">Say: "Our computers are down, so your scan can't happen here. Can you come to this centre at this time instead?" A time is booked only when the patient says yes.</p>
      <p>${count(of("booked"), "scan")} booked, ${count(of("refused"), "patient")} said no, ${count(of("person"), "patient")} without a new place.</p>
      <p class="notice">${page.removed ? "The locked copy is deleted. " : ""}Keep this page open, or print it. It saves nothing.</p>`,
    `${button("Print the list", "print")}${again ? button("Find new times", "find", "button primary") : ""}${page.removed ? "" : button("Delete the locked copy here", "remove")}${open ? "" : button("Close the list", "close", "button primary")}`)
      + `<section class="glass thick panel"><ul class="calls">${page.lines.map(callLine).join("")}</ul></section>`;
  },
};

let shown = "";
function render() {
  view.innerHTML = SCENES[page.step]();
  if (shown && shown !== page.step) {
    scrollTo({ top: 0 });
    view.querySelector("h1").focus({ preventScroll: true });
  }
  shown = page.step;
}

/* ---- What each button does ---- */
const ACTIONS = {
  async open() {
    page.field = view.querySelector("#code").value;
    const code = readCode(page.field);
    if (!code) return { ok: false, reason: "The code has 20 letters and numbers. It never has an I, L, O, 0 or 1." };
    const id = await copyId(code);
    const answer = await ask({ do: "open", id });
    if (!answer.ok) return answer;
    const list = await openCopy(code, answer.sealed);
    if (!list) return { ok: false, reason: "This copy was changed, so it does not open. Please use your hospital's own paper list." };
    const coming = list.rows.filter((item) => item.at > now());
    Object.assign(page, { list, id, field: "", late: list.rows.length - coming.length, lines: coming.map((item) => ({ ...item, status: "open" })), step: "list" });
    return { ok: true };
  },
  async find() {
    const answer = await ask({ do: "look" });
    if (!answer.ok) return answer;
    // Somebody who has a new time, or said no, stays as they are. The others get a new plan.
    const open = page.lines.filter((item) => ["open", "proposed", "person"].includes(item.status) || (item.status === "kept" && item.until <= now()));
    const visits = open.map((item) => ({ id: item.who, service: "scan", slotStart: item.at, from: { lat: item.lat, lon: item.lon }, contrast: item.contrast, stepFree: item.stepFree, before: item.before, urgent: item.urgent, busy: [] }));
    const times = answer.centres.flatMap((centre) => centre.free.map((at) => ({ place: centre, at, services: ["scan"] })));
    plan({ visits, times, now: now() }).forEach(({ time, travelMin, why }, i) => Object.assign(open[i], time ? { status: "proposed", newAt: time.at, place: time.place, travelMin } : { status: "person", why: WHY_PERSON[why], place: null }));
    Object.assign(page, { centres: answer.centres, silent: answer.silent, step: "plan" });
    return { ok: true };
  },
  async approve() {
    const wanted = page.lines.filter((item) => item.status === "proposed");
    if (wanted.length) {
      const answer = await ask({ do: "keep", places: wanted.map((item) => ({ origin: item.place.id, at: item.newAt, contrast: item.contrast, stepFree: item.stepFree })) });
      if (!answer.ok) return answer;
      for (const item of wanted) {
        const kept = answer.kept.find((one) => one.origin === item.place.id && one.at === item.newAt);
        Object.assign(item, kept ? { status: "kept", keptId: kept.id, until: kept.until } : { status: "person", why: WHY_PERSON.taken });
      }
    }
    page.step = "calls";
    return { ok: true };
  },
  async yes(i) {
    const line = page.lines[i];
    const answer = await ask({ do: "answer", origin: line.place.id, id: line.keptId, yes: true });
    if (answer.ok) Object.assign(line, { status: "booked", reference: answer.reference });
    else if (answer.unclear || answer.reason) line.status = "unclear"; // It may be booked, so nobody presses twice.
    else Object.assign(line, { status: "person", why: WHY_PERSON.taken });
    return { ok: true };
  },
  async no(i) {
    const line = page.lines[i];
    const answer = await ask({ do: "answer", origin: line.place.id, id: line.keptId, yes: false });
    if (!answer.ok) return { ok: false, reason: `${line.place.name} did not answer. Please press again.` };
    line.status = "refused";
    return { ok: true };
  },
  async remove() {
    const answer = await ask({ do: "delete", id: page.id });
    if (answer.ok) page.removed = true;
    return answer;
  },
  print() { print(); return { ok: true }; },
  close() {
    Object.assign(page, { list: null, id: "", lines: [], centres: [], records: {}, removed: false, step: "code" });
    return { ok: true };
  },
};
async function run(action, value, options) {
  const answer = await press("lights-out", () => ACTIONS[action](value), options); // One key: one step at a time.
  if (!answer) return;
  page.problem = answer.ok ? "" : answer.reason;
  render();
}
view.addEventListener("click", ({ target }) => {
  const from = target.closest("[data-do]");
  if (from) run(from.dataset.do, Number(from.dataset.value), { from });
});
view.addEventListener("submit", (event) => {
  event.preventDefault();
  run("open", 0, { from: event.target.querySelector('[type="submit"]') });
});
setInterval(() => { if (page.step === "calls" && page.lines.some((item) => item.status === "kept" && item.until <= now() && !item.over && (item.over = true))) render(); }, 15_000);

// The demo's link brings the code along after a "#", which a browser never sends to a server.
page.field = readCode(location.hash.slice(1)).replace(/.{4}(?=.)/g, "$&-");
if (location.hash) history.replaceState(null, "", location.pathname);
fillBrand(BRAND.scans);
startGlass();
render();
