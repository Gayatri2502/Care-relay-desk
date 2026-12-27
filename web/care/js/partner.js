// The panel of a hospital, a clinic or a freelance doctor: its requests, its day, its patients
// and its own profile. It sees only patients who asked it for a visit.
import { departmentName } from "../../shared/departments.js";
import { esc } from "../../shared/html.js";
import { area, input, select } from "../../shared/sheet.js";
import { MINUTE } from "../../shared/time.js";
import { STATUS } from "./care-views.js";
import { acceptance, freeTimes, penalty, usualDelay } from "./network/matching.js";
import { KINDS } from "./network/seed.js";
import { STAGES } from "./network/store.js";
import { button, profileForm, sr, startPanel, tag } from "./panel.js";

const ME = "care-partner";
const remember = (id) => { try { if (id) sessionStorage.setItem(ME, id); else sessionStorage.removeItem(ME); } catch { /* lasts for this page only */ } };
const recall = () => { try { return sessionStorage.getItem(ME); } catch { return null; } };
const DAY = 24 * 60 * MINUTE;
const TABS = { today: "Today", patients: "Patients", tasks: "Follow-ups", profile: "Profile" };
const SAYS = { ...STATUS, requested: ["late", "Needs your answer"], accepted: ["good", "Coming"], arrived: ["good", "Here now"], declined: ["off", "You said no"], expired: ["off", "Not answered"] };
const nameOf = (panel, id) => panel.network.patient(id)?.name ?? "A patient";

/* ---- Screens ---- */
function draw(panel) {
  const me = panel.network.provider(panel.me);
  if (!me) return signIn(panel);
  const waiting = panel.network.bookingsOf("providerId", me.id).filter((item) => item.status === "requested").length;
  const late = panel.network.state.tasks.filter((item) => item.providerId === me.id && !item.done && item.due < panel.network.clock()).length;
  const count = { today: waiting, tasks: late };
  return `
  <section class="me glass thick">
    <div><p class="small">${esc(KINDS[me.kind])}, ${esc(me.area || "no area yet")}</p><h1 tabindex="-1">${esc(me.name)}</h1></div>
    <div class="me-actions">
      ${me.stage === "live" ? `<button class="switch" type="button" role="switch" aria-checked="${me.available}" data-do="setAvailable"><i></i>Taking new patients</button>` : tag("late", STAGES[me.stage])}
      ${button("Switch account", "signOut", "", "text-button")}
    </div>
    <nav class="segments" aria-label="Sections">${Object.entries(TABS).map(([id, label]) => `<button type="button" data-do="tab" data-value="${id}" ${panel.tab === id ? 'aria-current="page"' : ""}>${label}${count[id] ? ` <b class="count">${count[id]}<span class="sr"> need you</span></b>` : ""}</button>`).join("")}</nav>
  </section>
  ${me.stage === "live" ? "" : `<p class="notice">${me.stage === "paused" ? "Headquarters paused your profile. Patients can't find you." : "Headquarters is checking your profile. Patients can't find you until it is live."}</p>`}
  ${panel.notice ? `<p class="notice" role="alert">${esc(panel.notice)}</p>` : ""}
  ${SCREENS[panel.tab](panel, me)}`;
}

const signIn = (panel) => `
  <section class="glass thick pane narrow stack">
    <h1 tabindex="-1">Hospitals and doctors</h1>
    <p class="lead">Answer requests, run your day and look after your patients. Choose a demo account.</p>
    ${Object.entries(KINDS).map(([kind, label]) => `<div class="stack" style="gap:8px"><h2>${label}</h2><ul class="picks">${panel.network.providers.filter((item) => item.kind === kind).map((item) =>
      `<li>${button(`<b>${esc(item.name)}</b><span class="small">${esc(item.area)}. ${STAGES[item.stage]}.</span>`, "signIn", item.id, "pick")}</li>`).join("")}</ul></div>`).join("")}
    ${button("Join the network", "join", "", "button primary wide")}
    <p class="small">All accounts are invented, and this demo has no password. Anyone in this browser can open them.</p>
  </section>`;

const SCREENS = {
  today(panel, me) {
    const all = panel.network.bookingsOf("providerId", me.id);
    const of = (...status) => all.filter((item) => status.includes(item.status));
    const [asks, coming] = [of("requested"), of("arrived", "accepted")];
    const now = panel.network.clock();
    const share = acceptance(me);
    const extra = penalty(me);
    const taken = new Map(coming.concat(asks).map((item) => [item.slotStart, item]));
    // Every time in the next day, with the ones that are taken or closed.
    const times = freeTimes({ ...me, closed: [], noticeMin: 0 }, { now, zone: panel.network.zone, limit: 32, ahead: DAY });
    return `<div class="columns">
      <div class="stack">
        <section class="glass thick pane stack"><h2>Requests</h2>
          <ul class="rows">${asks.map((item) => visitCard(panel, item)).join("") || '<li class="card">Nobody is waiting for an answer.</li>'}</ul></section>
        <section class="glass thick pane stack"><h2>Coming visits</h2>
          <ul class="rows">${coming.map((item) => visitCard(panel, item)).join("") || '<li class="card">No visits are booked yet.</li>'}</ul></section>
      </div>
      <div class="stack">
        <section class="glass thick pane stack"><h2>How patients find you</h2>
          <dl class="facts num"><dt>You say yes to</dt><dd>${share === null ? "No answers yet" : `${Math.round(share * 100)}% of requests`}</dd><dt>Your usual delay</dt><dd>${usualDelay(me)} min</dd><dt>Placed lower by</dt><dd>${extra.minutes ? `${extra.minutes} min` : "Nothing"}</dd></dl>
          <p class="small">${extra.minutes ? `Your profile ${esc(extra.why)}. ` : ""}Patients see the soonest visit first. Nobody can pay for a better place. The delay is the average of your last five visits.</p></section>
        <section class="glass thick pane stack"><h2>Your next times</h2><p class="small">Press a time to close it, or to open it again.</p>
          <div class="times num">${times.map((at) => {
            const closed = me.closed.includes(at);
            const text = esc(panel.when(at).replace("tomorrow, ", ""));
            return taken.has(at) ? `<span class="time taken">${text}<span class="small">Taken</span></span>`
              : `<button class="time" type="button" aria-pressed="${!closed}" data-do="toggleTime" data-value="${at}">${text}<span class="small">${closed ? "Closed" : "Open"}</span></button>`;
          }).join("") || "<p>You are closed for the next day.</p>"}</div></section>
      </div></div>`;
  },

  patients(panel, me) {
    const patients = panel.network.patientsOf(me.id);
    return `<section class="glass thick pane stack"><h2>Your patients</h2>
      <ul class="rows two">${patients.map((patient) => {
        const visits = panel.network.bookingsOf("providerId", me.id).filter((item) => item.patientId === patient.id);
        return `<li class="card"><header><h3>${esc(patient.name)}</h3><span class="small">${patient.age} years</span></header>
          <p>${visits.length === 1 ? "1 visit" : `${visits.length} visits`}. Last: ${esc(panel.when(visits.at(-1).slotStart))}, ${SAYS[visits.at(-1).status][1].toLowerCase()}.</p>
          <div class="actions">${button(`Open record${sr(`of ${patient.name}`)}`, "openPatient", patient.id)}</div></li>`;
      }).join("") || '<li class="card">Patients appear here after their first request.</li>'}</ul></section>`;
  },

  tasks(panel, me) {
    const now = panel.network.clock();
    const tasks = panel.network.state.tasks.filter((item) => item.providerId === me.id).sort((a, b) => a.done - b.done || a.due - b.due);
    return `<section class="glass thick pane stack"><div class="pane-top"><h2>Follow-ups</h2>${panel.network.patientsOf(me.id).length ? button("Add a follow-up", "newTask", "", "button primary") : ""}</div>
      <ul class="rows">${tasks.map((task) => `<li class="card task ${task.done ? "done" : ""}"><label><input type="checkbox" id="task-${esc(task.id)}" data-change="${task.done ? "reopenTask" : "finishTask"}" value="${esc(task.id)}" ${task.done ? "checked" : ""}>
        <span><b>${esc(task.text)}</b><span class="small">${esc(nameOf(panel, task.patientId))}. Due ${esc(panel.when(task.due))}.</span></span></label>${!task.done && task.due < now ? tag("late", "Late") : ""}</li>`).join("") || '<li class="card">No follow-ups yet.</li>'}</ul></section>`;
  },

  profile: (panel, me) => `<section class="glass thick pane stack"><div class="pane-top"><h2>Your profile</h2>${button("Change profile", "editProfile", "", "button primary")}</div>
    <dl class="card facts num"><dt>Type</dt><dd>${KINDS[me.kind]}</dd><dt>Area</dt><dd>${esc(me.area || "Not given")}</dd><dt>Care</dt><dd>${esc(me.services.map(departmentName).join(", "))}</dd>
      <dt>Open</dt><dd>${me.opens === me.closes ? "All day" : `${me.opens} to ${me.closes}`}</dd><dt>One visit takes</dt><dd>${me.slotMin} min</dd><dt>Notice needed</dt><dd>${me.noticeMin} min</dd><dt>Fee</dt><dd>₹${me.fee}</dd><dt>Status</dt><dd>${STAGES[me.stage]}</dd></dl>
    <p class="small">Headquarters controls your status and your place on the map.</p></section>`,
};

function visitCard(panel, item) {
  const who = nameOf(panel, item.patientId);
  const patient = panel.network.patient(item.patientId);
  const [tone, says] = SAYS[item.status];
  const step = (label, action, kind = "button") => button(`${label}${sr(who)}`, action, item.id, kind);
  return `<li class="card" data-visit="${esc(item.id)}"><header><h3>${esc(who)}</h3>${tag(tone, says)}</header>
    <p class="num"><b>${esc(panel.when(item.slotStart))}</b>. ${esc(departmentName(item.service))}.</p>
    <p class="small">${patient ? `${patient.age} years${patient.language ? `, speaks ${esc(patient.language)}` : ""}. ` : ""}${item.status === "requested" ? `Answer by ${esc(panel.when(item.answerBy))}.` : ""}</p>
    <div class="actions">${{ requested: step("Accept", "accept", "button primary") + step("Say no", "askDecline"), accepted: step("Arrived", "arrive", "button primary") + step("Missed", "miss"), arrived: step("Finish visit", "askFinish", "button primary") }[item.status] ?? ""}
      ${button(`Record${sr(`of ${who}`)}`, "openPatient", item.patientId, "text-button")}</div></li>`;
}

/* ---- Pop-ups ---- */
const DUE = [[0, "Today"], [1, "Tomorrow"], [3, "In 3 days"], [7, "In a week"], [30, "In a month"]];
const taskForm = (panel, patientId) => `<form class="stack" data-form="addTask" novalidate>
  ${patientId ? `<input type="hidden" name="patientId" value="${esc(patientId)}">` : select({ name: "patientId", label: "Patient", options: panel.network.patientsOf(panel.me).map((item) => [item.id, item.name]) })}
  ${input({ name: "text", label: "What has to be done?", more: 'maxlength="160"' })}${select({ name: "days", label: "Due", options: DUE, value: 1 })}
  <div class="actions"><button class="button primary" type="submit">Add follow-up</button></div></form>`;

const sheets = {
  join: () => ({ title: "Join the network", html: `<p>Headquarters checks each profile before patients can find it.</p>${profileForm(null, { place: false })}` }),
  profile: (panel) => ({ title: "Change your profile", html: profileForm(panel.network.provider(panel.me), { place: false }) }),
  decline: (panel, { id }) => ({ title: "Say no to this visit?", html: `<p>${esc(nameOf(panel, panel.network.booking(id)?.patientId))} can then ask the next best provider.</p>
    <form class="stack" data-form="decline" novalidate>${input({ name: "reason", label: "Reason for the patient, if you like", more: 'maxlength="120"' })}<div class="actions"><button class="button danger" type="submit">Say no</button>${button("Go back", "closeSheet")}</div></form>` }),
  finish: (panel, { id }) => ({ title: "Finish this visit", html: `<p>${esc(nameOf(panel, panel.network.booking(id)?.patientId))}, ${esc(panel.when(panel.network.booking(id)?.slotStart ?? 0))}.</p>
    <form class="stack" data-form="finish" novalidate>${input({ name: "late", label: "How many minutes late did it start?", value: 0, hint: "This keeps the times that patients see honest.", more: 'inputmode="numeric" maxlength="3"' })}<div class="actions"><button class="button primary" type="submit">Finish visit</button></div></form>` }),
  task: (panel) => ({ title: "Add a follow-up", html: taskForm(panel) }),
  patient(panel, { id }) {
    const { network, me } = panel;
    const patient = network.patient(id);
    if (!patient) return { title: "This record is gone", html: "<p>The demo was started again.</p>" };
    const visits = network.bookingsOf("providerId", me).filter((item) => item.patientId === id).toReversed();
    const mine = (list) => list.filter((item) => item.providerId === me && item.patientId === id).toReversed();
    const notes = mine(network.state.notes);
    const tasks = mine(network.state.tasks).filter((item) => !item.done);
    return { title: patient.name, html: `<p>${patient.age} years${patient.language ? `, speaks ${esc(patient.language)}` : ""}${patient.phone ? `, ${esc(patient.phone)}` : ""}.</p>
      <section class="stack" style="gap:8px"><h3>Visits here</h3><ul class="plain">${visits.map((item) => `<li class="num">${esc(panel.when(item.slotStart))}. ${esc(departmentName(item.service))}. ${tag(...SAYS[item.status])}</li>`).join("")}</ul></section>
      <section class="stack" style="gap:8px"><h3>Notes</h3><ul class="plain">${notes.map((note) => `<li>${esc(note.text)} <span class="small">${esc(panel.when(note.at))}</span></li>`).join("") || '<li class="small">No notes yet.</li>'}</ul>
        <form class="stack" style="gap:10px" data-form="addNote" novalidate>${area({ name: "text", label: "New note" })}<div class="actions"><button class="button" type="submit">Save note</button></div></form></section>
      <section class="stack" style="gap:8px"><h3>Open follow-ups</h3><ul class="plain">${tasks.map((task) => `<li>${esc(task.text)} <span class="small">Due ${esc(panel.when(task.due))}</span></li>`).join("") || '<li class="small">Nothing to do.</li>'}</ul>
        ${button("Add a follow-up", "newTask", id)}</section>
      <p class="small">Only your team sees these notes. Please don't write real medical facts in this demo.</p>` };
  },
  patientTask: (panel, { id }) => ({ title: `Follow-up for ${nameOf(panel, id)}`, html: taskForm(panel, id) }),
};

/* ---- Buttons ---- */
const answer = (panel, id, says, details) => panel.network.answer(id, panel.me, says, details);
const then = async (work, next) => { const result = await work; if (result.ok) next(result); return result; };
const actions = {
  signIn: (panel, id) => { remember(id); return panel.go({ me: id, tab: "today" }); },
  signOut: (panel) => { remember(null); return panel.go({ me: null }); },
  tab: (panel, tab) => panel.go({ tab }),
  join: (panel) => panel.open("join"),
  editProfile: (panel) => panel.open("profile"),
  saveProfile(panel, values) {
    // Status and place are not in this form, and HQ alone may change them.
    const { kind, name, area: place, services, fee, opens, closes, slotMin, noticeMin } = values;
    const about = panel.network.provider(panel.me)?.about;
    return then(panel.network.saveProvider({ id: panel.me ?? undefined, kind, name, area: place, about, services, fee, opens, closes, slotMin, noticeMin }, { by: "provider" }),
      ({ provider }) => (panel.me ? panel.close() : actions.signIn(panel, provider.id)));
  },
  setAvailable: (panel) => panel.network.setAvailable(panel.me, !panel.network.provider(panel.me).available),
  toggleTime: (panel, at) => panel.network.toggleTime(panel.me, Number(at)),
  accept: (panel, id) => answer(panel, id, "accepted"),
  arrive: (panel, id) => answer(panel, id, "arrived"),
  miss: (panel, id) => answer(panel, id, "missed"),
  askDecline: (panel, id) => panel.open("decline", { id }),
  decline: (panel, values) => then(answer(panel, panel.sheet.id, "declined", values), panel.close),
  askFinish: (panel, id) => panel.open("finish", { id }),
  finish: (panel, values) => then(answer(panel, panel.sheet.id, "completed", values), panel.close),
  openPatient: (panel, id) => panel.open("patient", { id }),
  addNote: (panel, { text }) => then(panel.network.addNote({ providerId: panel.me, patientId: panel.sheet.id, text }), () => panel.open("patient", { id: panel.sheet.id, version: (panel.sheet.version ?? 0) + 1 })),
  newTask: (panel, id) => (id ? panel.open("patientTask", { id }) : panel.open("task")),
  addTask: (panel, values) => then(panel.network.addTask({ ...values, providerId: panel.me }), () => (panel.sheet.name === "patientTask" ? panel.open("patient", { id: panel.sheet.id }) : panel.close())),
  finishTask: (panel, id) => panel.network.setTask(id, panel.me, true),
  reopenTask: (panel, id) => panel.network.setTask(id, panel.me, false),
};

// "?as=" opens one demo account, from the patient's or the HQ's page.
const asked = new URLSearchParams(location.search).get("as");
if (asked) { remember(asked); history.replaceState(null, "", "partner.html"); }
startPanel({ draw, sheets, actions, state: { me: recall(), tab: "today" } });
