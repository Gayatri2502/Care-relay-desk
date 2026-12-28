// The panel of a hospital, a clinic or a freelance doctor: what needs an answer, the day, the
// patients, the doctors and their times. The server sends it only patients who asked it for a visit.
import { DEPARTMENTS, departmentName } from "../../shared/departments.js";
import { esc } from "../../shared/html.js";
import { area, input, select, ticks } from "../../shared/sheet.js";
import { dayIn, timeIn } from "../../shared/time-zone.js";
import { MINUTE } from "../../shared/time.js";
import { ACTIVE, DAY, acceptance, byDay, dayNumber, doctorsOf, openTimes, penalty, usualDelay, weekday } from "./network/matching.js";
import { change } from "./network/panel-network.js";
import { KINDS, STAGES } from "./network/records.js";
import { DAYS, ask, button, daysText, hoursText, link, profileForm, said, signInScreen, sr, startPanel, tag, then } from "./panel.js";
import { freshTable, table } from "./table.js";
import { STATUS, adviceText, statusOptions, statusTag, timeline } from "./visit-parts.js";

const TABS = { today: "Today", visits: "Appointments", patients: "Patients", doctors: "Doctors and times", tasks: "Follow-ups", profile: "Profile" };
const LATE = 10 * MINUTE; // After the start. Then somebody should say if the patient came.
const nameOf = (panel, id) => panel.network.patient(id)?.name ?? "A patient";
const care = (id) => esc(departmentName(id));

/** Everything that the screens need, worked out once. */
function facts(panel) {
  const { network } = panel;
  const { zone } = network;
  const now = network.clock();
  const me = network.provider(panel.me);
  const today = dayNumber(now, zone);
  const visits = network.bookingsOf("providerId", me.id);
  const day = visits.filter((item) => dayNumber(item.slotStart, zone) === today && ["requested", "accepted", "arrived", "completed", "missed"].includes(item.status));
  const asks = visits.filter((item) => item.status === "requested");
  const overdue = visits.filter((item) => item.status === "accepted" && item.slotStart + LATE < now);
  const tasks = network.state.tasks.filter((item) => !item.done && item.due < now);
  return { me, now, zone, today, visits, day, asks, overdue, tasks };
}

/* ---- Screens ---- */
function draw(panel) {
  const all = facts(panel);
  const { me } = all;
  const count = { today: all.asks.length + all.overdue.length, tasks: all.tasks.length };
  return `
  <section class="head">
    <div class="head-name"><h1 tabindex="-1">${esc(me.name)}</h1><p class="small">${esc(KINDS[me.kind])}, ${esc(me.area || "no area yet")}</p></div>
    ${me.stage === "live" ? `<button class="switch" type="button" role="switch" aria-checked="${me.available}" data-do="setAvailable"><i></i>Taking new patients</button>` : tag("late", STAGES[me.stage])}
    ${button("Account", "account", "", "button mini")}
  </section>
  <nav class="segments glass thick" aria-label="Sections">${Object.entries(TABS).map(([id, label]) => `<button type="button" data-do="tab" data-value="${id}" ${panel.tab === id ? 'aria-current="page"' : ""}>${label}${count[id] ? ` <b class="count">${count[id]}<span class="sr"> need you</span></b>` : ""}</button>`).join("")}</nav>
  ${me.stage === "live" ? "" : `<p class="notice">${me.stage === "paused" ? "Headquarters paused your profile. Patients can't find you." : "Headquarters is checking your profile. Patients can't find you until it is live."}</p>`}
  ${SCREENS[panel.tab](panel, all)}`;
}

const signedOut = (panel) => signInScreen(panel, {
  title: "Hospitals, clinics and doctors", note: (item) => KINDS[item.kind], more: `<div>${button("Join the network", "join", "", "text-button")}</div>`,
});

/** The next thing to do with a visit, right in its row. */
function steps(panel, item, all = false) {
  const who = nameOf(panel, item.patientId);
  const step = (label, action, kind = "button mini") => button(`${label}${sr(who)}`, action, item.id, kind);
  const started = item.slotStart <= panel.network.clock();
  return {
    requested: step("Accept", "accept", "button mini primary") + step("Decline", "askDecline"),
    accepted: step("Check in", "arrive", "button mini primary") + (started ? step("Missed", "askMiss") : all ? step("Decline", "askDecline") : ""),
    arrived: step("Complete", "askFinish", "button mini primary"),
  }[item.status] ?? "";
}

const visitColumns = (panel, { full = false } = {}) => [
  { id: "at", label: full ? "When" : "Time", cell: (item) => `<b class="num">${esc(full ? panel.when(item.slotStart) : timeIn(item.slotStart, panel.network.zone))}</b>`, value: (item) => item.slotStart },
  { id: "who", label: "Patient", cell: (item) => link(nameOf(panel, item.patientId), "openVisit", item.id), value: (item) => nameOf(panel, item.patientId) },
  { id: "doctor", label: "Doctor", wide: true, cell: (item) => esc(panel.network.doctorName(item)), value: (item) => panel.network.doctorName(item) },
  { id: "care", label: "Care", wide: true, cell: (item) => care(item.service), value: (item) => departmentName(item.service) },
  { id: "status", label: "Status", cell: (item) => statusTag(item.status), value: (item) => STATUS[item.status][1] },
  { id: "do", label: "", cell: (item) => steps(panel, item) },
];

const figure = (label, value, note, action, tone = "") => `<button class="figure ${tone}" type="button" data-do="jump" data-value="${action}"><span class="value num">${value}</span><span><b>${label}</b><span class="small">${note}</span></span></button>`;

const SCREENS = {
  today(panel, { me, now, zone, day, asks, overdue, tasks }) {
    const { network } = panel;
    const free = openTimes(me, { now, zone, bookings: network.state.bookings, limit: Infinity, ahead: DAY }).filter((time) => dayNumber(time.at, zone) === dayNumber(now, zone));
    const here = day.filter((item) => item.status === "arrived").length;
    const left = day.filter((item) => ["requested", "accepted"].includes(item.status)).length;
    const urgent = [...asks.map((item) => ({ ...item, why: `Asked for ${panel.when(item.slotStart)}. Answer by ${panel.when(item.answerBy)}.` })), ...overdue.map((item) => ({ ...item, why: `Should have started at ${panel.when(item.slotStart)}. Did they come?` }))];
    const share = acceptance(me);
    const extra = penalty(me);
    const doctors = doctorsOf(me);
    return `
    <div class="figures glass thick">
      ${figure("To answer", asks.length, asks.length ? "Patients are waiting" : "Nobody is waiting", "visits status requested", asks.length ? "hot" : "")}
      ${figure("Visits today", day.length, `${left} still to come`, "visits when today")}
      ${figure("Here now", here, "Checked in", "visits status arrived")}
      ${figure("Free times today", free.length, me.available ? `Next at ${free[0] ? timeIn(free[0].at, zone) : "tomorrow or later"}` : "You are paused", "doctors")}
      ${figure("Late follow-ups", tasks.length, tasks.length ? "Please have a look" : "All done", "tasks", tasks.length ? "hot" : "")}
    </div>
    <div class="columns">
      <div class="stack">
        <section class="glass thick pane" aria-labelledby="attention"><h2 id="attention">Needs your attention</h2>
          ${urgent.length || tasks.length ? `<ul class="todo">${urgent.map((item) => `<li data-visit="${esc(item.id)}"><div>${link(nameOf(panel, item.patientId), "openVisit", item.id)} <span class="small">${care(item.service)}, ${esc(network.doctorName(item))}</span><p class="small num">${esc(item.why)}</p></div><div class="row-actions">${steps(panel, item)}</div></li>`).join("")}
          ${tasks.map((task) => `<li><div><b>${esc(task.text)}</b><p class="small">${esc(nameOf(panel, task.patientId))}. Was due ${esc(panel.when(task.due))}.</p></div><div class="row-actions">${button(`Done${sr(task.text)}`, "finishTask", task.id, "button mini")}</div></li>`).join("")}</ul>` : '<p class="empty">You are up to date. New requests appear here by themselves.</p>'}</section>
        ${table(panel, { id: "day", title: "Today's appointments", rows: day, columns: visitColumns(panel), sort: ["at"], open: ["openVisit", (item) => item.id], empty: "No appointments today." })}
      </div>
      <div class="stack">
        <section class="glass thick pane"><div class="pane-top"><h2>${doctors.length === 1 ? "Your day" : "Doctors today"}</h2>${button("Change times", "tab", "doctors", "text-button inline")}</div>
          <ul class="todo">${doctors.map((doctor) => {
            const works = doctor.active && doctor.days.includes(weekday(now, zone));
            const next = free.find((time) => time.doctors.some((one) => one.id === doctor.id));
            const mine = day.filter((item) => (item.doctorId ?? "") === doctor.id).length;
            return `<li><div><b>${esc(doctor.name)}</b><p class="small num">${works ? `${hoursText(doctor)}. ${mine === 1 ? "1 visit" : `${mine} visits`}.` : doctor.active ? "Not working today" : "Away"}</p></div>${works ? `<span class="small num">${next && me.available ? `Free at ${timeIn(next.at, zone)}` : "Nothing free"}</span>` : ""}</li>`;
          }).join("")}</ul></section>
        <section class="glass thick pane"><h2>How patients find you</h2>
          <dl class="facts num"><dt>You accept</dt><dd>${share === null ? "No answers yet" : `${Math.round(share * 100)}% of requests`}</dd><dt>Usual delay</dt><dd>${usualDelay(me)} min</dd><dt>Placed lower by</dt><dd>${extra.minutes ? `${extra.minutes} min` : "Nothing"}</dd></dl>
          <p class="small">${extra.minutes ? `Your profile ${esc(extra.why)}. ` : ""}Patients see the soonest visit first. Nobody can pay for a better place.</p></section>
      </div></div>`;
  },

  visits: (panel, { visits, me, now, zone, today }) => table(panel, {
    id: "visits", title: "Appointments", rows: visits, columns: visitColumns(panel, { full: true }), sort: ["at", true], open: ["openVisit", (item) => item.id],
    words: (item) => `${nameOf(panel, item.patientId)} ${panel.network.doctorName(item)} ${departmentName(item.service)}`,
    filters: [
      { id: "when", label: "When", options: [["today", "Today"], ["week", "Next 7 days"], ["past", "Past"]], fits: (item, value) => ({ today: dayNumber(item.slotStart, zone) === today, week: item.slotStart >= now && item.slotStart < now + 7 * DAY, past: item.slotStart < now }[value]) },
      { id: "status", label: "Status", options: statusOptions, fits: (item, value) => item.status === value },
      ...(me.doctors.length > 1 ? [{ id: "doctor", label: "Doctor", options: me.doctors.map((item) => [item.id, item.name]), fits: (item, value) => item.doctorId === value }] : []),
    ],
  }),

  patients(panel, { me, visits, now }) {
    const { network } = panel;
    const rows = network.patientsOf(me.id).map((patient) => {
      const mine = visits.filter((item) => item.patientId === patient.id);
      return { ...patient, count: mine.length, last: mine.findLast((item) => item.status === "completed")?.slotStart ?? 0, next: mine.find((item) => ACTIVE.includes(item.status) && item.slotStart >= now)?.slotStart ?? 0, tasks: network.state.tasks.filter((item) => item.patientId === patient.id && !item.done).length };
    });
    const day = (ms) => (ms ? `<span class="num">${esc(panel.when(ms))}</span>` : '<span class="small">None</span>');
    return table(panel, {
      id: "patients", title: "Patients", rows, sort: ["name"], open: ["openPatient", (item) => item.id], empty: "Patients appear here after their first booking.",
      words: (item) => `${item.name} ${item.language} ${item.phone}`,
      filters: [{ id: "has", label: "Show", options: [["next", "With a coming visit"], ["tasks", "With a follow-up"]], fits: (item, value) => item[value] > 0 }],
      columns: [
        { id: "name", label: "Name", cell: (item) => link(item.name, "openPatient", item.id), value: (item) => item.name },
        { id: "age", label: "Age", num: true, cell: (item) => item.age, value: (item) => item.age },
        { id: "language", label: "Language", wide: true, cell: (item) => esc(item.language), value: (item) => item.language },
        { id: "phone", label: "Phone", wide: true, cell: (item) => esc(item.phone) || '<span class="small">Not given</span>' },
        { id: "count", label: "Visits", num: true, wide: true, cell: (item) => item.count, value: (item) => item.count },
        { id: "last", label: "Last seen", wide: true, cell: (item) => day(item.last), value: (item) => item.last },
        { id: "next", label: "Next visit", cell: (item) => day(item.next), value: (item) => item.next || Infinity },
        { id: "tasks", label: "Follow-ups", num: true, wide: true, cell: (item) => item.tasks || "", value: (item) => item.tasks },
      ],
    });
  },

  doctors(panel, { me, now, zone, visits }) {
    const chosen = doctorsOf(me).find((item) => item.id === panel.doctor) ?? doctorsOf(me)[0];
    // Every time in the next week, with the ones that are taken or closed.
    const all = { ...me, noticeMin: 0, closed: [], doctors: me.doctors.map((item) => ({ ...item, closed: [], active: true })) };
    const days = byDay(openTimes(all, { now, zone, doctorId: chosen.id, limit: Infinity, ahead: 7 * DAY }), zone);
    const day = days.has(panel.day) ? panel.day : [...days.keys()][0];
    const taken = new Map(visits.filter((item) => (item.doctorId ?? "") === chosen.id && ACTIVE.includes(item.status)).map((item) => [item.slotStart, item]));
    return `
    ${me.kind === "doctor" ? "" : table(panel, {
      id: "doctors", title: "Doctors", rows: me.doctors, sort: ["name"], empty: "Add the doctors who see patients here. Until then, patients book with your name.", tools: button("Add a doctor", "newDoctor", "", "button mini primary"),
      columns: [
        { id: "name", label: "Name", cell: (item) => link(item.name, "editDoctor", item.id), value: (item) => item.name },
        { id: "care", label: "Care", wide: true, cell: (item) => esc(item.services.map(departmentName).join(", ")) },
        { id: "days", label: "Days", wide: true, cell: (item) => daysText(item.days) },
        { id: "hours", label: "Hours", wide: true, num: true, cell: (item) => hoursText(item) },
        { id: "next", label: "Coming visits", wide: true, num: true, cell: (item) => visits.filter((one) => one.doctorId === item.id && ["requested", "accepted"].includes(one.status)).length },
        { id: "active", label: "Taking visits", cell: (item) => `<button class="switch small-switch" type="button" role="switch" aria-checked="${item.active}" aria-label="${esc(item.name)} takes visits" data-do="setDoctor" data-value="${esc(item.id)}"><i></i></button>` },
        { id: "do", label: "", cell: (item) => button(`Times${sr(`of ${item.name}`)}`, "showTimes", item.id, "button mini") },
      ],
    })}
    <section class="glass thick pane stack" aria-labelledby="times"><div class="pane-top"><h2 id="times">Booking times</h2>
        ${me.doctors.length > 1 ? `<div class="field inline"><label for="doctor">Doctor</label><select id="doctor" data-change="showTimes">${me.doctors.map((item) => `<option value="${esc(item.id)}" ${item.id === chosen.id ? "selected" : ""}>${esc(item.name)}</option>`).join("")}</select></div>` : ""}</div>
      ${chosen.active ? "" : `<p class="notice">${esc(chosen.name)} is away, so patients can't book these times.</p>`}
      ${days.size ? `<div class="days" role="group" aria-label="Day">${[...days].map(([id, times]) => `<button type="button" id="day-${id}" data-do="day" data-value="${id}" aria-pressed="${id === day}">${esc(dayIn(times[0].at, zone, now))}</button>`).join("")}</div>
      <p class="small">Press a time to close it for patients, or to open it again.</p>
      <div class="times num">${days.get(day).map(({ at }) => {
        const booked = taken.get(at);
        const closed = (chosen.id ? me.doctors.find((item) => item.id === chosen.id) : me).closed.includes(at);
        const text = timeIn(at, zone);
        return booked ? `<button class="time taken" type="button" data-do="openVisit" data-value="${esc(booked.id)}">${text}<span class="small">${esc(nameOf(panel, booked.patientId))}</span></button>`
          : `<button class="time" type="button" id="time-${at}" aria-pressed="${!closed}" data-do="toggleTime" data-value="${esc(chosen.id)} ${at}">${text}<span class="small">${closed ? "Closed" : "Open"}</span></button>`;
      }).join("")}</div>` : '<p class="empty">No working hours in the next 7 days.</p>'}</section>`;
  },

  tasks: (panel, { now }) => table(panel, {
    id: "tasks", title: "Follow-ups", rows: panel.network.state.tasks, sort: ["due"], empty: "No follow-ups yet.",
    words: (item) => `${item.text} ${nameOf(panel, item.patientId)}`, tools: panel.network.state.patients.length ? button("Add a follow-up", "newTask", "", "button mini primary") : "",
    filters: [{ id: "state", label: "Show", options: [["open", "Open"], ["late", "Late"], ["done", "Done"]], fits: (item, value) => ({ open: !item.done, late: !item.done && item.due < now, done: item.done }[value]) }],
    columns: [
      { id: "done", label: "Done", cell: (item) => `<input type="checkbox" id="task-${esc(item.id)}" aria-label="Done: ${esc(item.text)}" data-change="${item.done ? "reopenTask" : "finishTask"}" value="${esc(item.id)}" ${item.done ? "checked" : ""}>`, value: (item) => Number(item.done) },
      { id: "text", label: "What", cell: (item) => (item.done ? `<s>${esc(item.text)}</s>` : `<b>${esc(item.text)}</b>`), value: (item) => item.text },
      { id: "who", label: "Patient", cell: (item) => link(nameOf(panel, item.patientId), "openPatient", item.patientId), value: (item) => nameOf(panel, item.patientId) },
      { id: "due", label: "Due", cell: (item) => `<span class="num">${esc(panel.when(item.due))}</span> ${!item.done && item.due < now ? tag("late", "Late") : ""}`, value: (item) => (item.done ? 1e15 : 0) + item.due },
    ],
  }),

  profile: (panel, { me }) => `<section class="glass thick pane stack"><div class="pane-top"><h2>Your profile</h2>${button("Change profile", "editProfile", "", "button mini primary")}</div>
    <dl class="facts num two"><dt>Type</dt><dd>${KINDS[me.kind]}</dd><dt>Area</dt><dd>${esc(me.area || "Not given")}</dd><dt>Care</dt><dd>${esc(me.services.map(departmentName).join(", "))}</dd>
      <dt>Open</dt><dd>${hoursText(me)}</dd><dt>One visit takes</dt><dd>${me.slotMin} min</dd><dt>Notice needed</dt><dd>${me.noticeMin} min</dd><dt>Fee</dt><dd>₹${me.fee}</dd><dt>New bookings</dt><dd>${me.instant ? "Confirmed at once" : "You answer each one"}</dd><dt>Status</dt><dd>${STAGES[me.stage]}</dd></dl>
    <p class="small">Headquarters controls your status and your place on the map.</p></section>`,
};

/* ---- Pop-ups ---- */
const BACK = [["", "No need to come back"], [3, "In 3 days"], [7, "In a week"], [14, "In two weeks"], [30, "In a month"], [90, "In three months"]];
const DUE = [[0, "Today"], [1, "Tomorrow"], [3, "In 3 days"], [7, "In a week"], [30, "In a month"]];
const taskForm = (panel, patientId) => `<form class="stack" data-form="addTask" novalidate>
  ${patientId ? `<input type="hidden" name="patientId" value="${esc(patientId)}">` : select({ name: "patientId", label: "Patient", options: panel.network.patientsOf(panel.me).map((item) => [item.id, item.name]) })}
  ${input({ name: "text", label: "What has to be done?", more: 'maxlength="160" required' })}${select({ name: "days", label: "Due", options: DUE, value: 1 })}
  <div class="actions"><button class="button primary" type="submit">Add follow-up</button></div></form>`;
const visitLine = (panel, id) => { const item = panel.network.booking(id); return item ? `<p class="num"><b>${esc(nameOf(panel, item.patientId))}</b>, ${esc(panel.when(item.slotStart))} with ${esc(panel.network.doctorName(item))}.</p>` : ""; };
const gone = { title: "This record is gone", html: "<p>The demo was started again.</p>" };

const sheets = {
  join: () => ({ title: "Join the network", wide: true, html: `<p>Headquarters checks each profile before patients can find it.</p>${profileForm(null, { place: false, account: true, action: "sendJoin" })}` }),
  profile: (panel) => ({ title: "Change your profile", wide: true, html: profileForm(panel.network.provider(panel.me), { place: false }) }),
  visit(panel, { id }) {
    const item = panel.network.booking(id);
    if (!item) return gone;
    const patient = panel.network.patient(item.patientId);
    return { title: `${patient?.name ?? "A patient"}, ${panel.when(item.slotStart)}`, html: `<div>${statusTag(item.status)}</div>
      <dl class="facts num"><dt>Doctor</dt><dd>${esc(panel.network.doctorName(item))}</dd><dt>Care</dt><dd>${care(item.service)}</dd><dt>Patient</dt><dd>${patient ? `${patient.age} years${patient.language ? `, ${esc(patient.language)}` : ""}${patient.phone ? `, ${esc(patient.phone)}` : ""}` : "Not known"}</dd>${item.reason ? `<dt>Reason</dt><dd>${esc(item.reason)}</dd>` : ""}</dl>
      ${adviceText(item, (ms) => dayIn(ms, panel.network.zone, panel.network.clock()))}
      ${timeline(item, panel.when)}
      <div class="actions">${steps(panel, item, true)}${button("Patient record", "openPatient", item.patientId, "button mini")}</div>` };
  },
  decline: (panel, { id }) => ({ title: "Decline this appointment?", tone: "danger", html: `${visitLine(panel, id)}<p>The patient sees your answer at once, and can ask the next best provider.</p>
    <form class="stack" data-form="decline" novalidate>${input({ name: "reason", label: "Reason for the patient, if you like", more: 'maxlength="120"' })}<div class="actions"><button class="button danger" type="submit">Yes, decline</button>${button("No, go back", "closeSheet")}</div></form>` }),
  miss: (panel, { id }) => ask({ title: "Mark this appointment as missed?", yes: "Yes, they missed it", action: "miss", value: id, no: "No, go back", html: `${visitLine(panel, id)}<p>You can't undo this.</p>` }),
  finish: (panel, { id }) => ({ title: "Complete this appointment", html: `${visitLine(panel, id)}
    <form class="stack" data-form="finish" novalidate>${input({ name: "late", label: "How many minutes late did it start?", value: 0, hint: "This keeps the times that patients see honest.", more: 'inputmode="numeric" maxlength="3" required' })}
    ${area({ name: "advice", label: "Advice for the patient, if you like", max: 400 })}<p class="small">The patient reads it under My visits. Headquarters does not see it. Please don't write real medical facts in this demo.</p>${select({ name: "back", label: "Come back", options: BACK, value: "" })}
    <div class="actions"><button class="button primary" type="submit">Complete</button></div></form>` }),
  task: (panel) => ({ title: "Add a follow-up", html: taskForm(panel) }),
  patientTask: (panel, { id }) => ({ title: `Follow-up for ${nameOf(panel, id)}`, html: taskForm(panel, id) }),
  doctor(panel, { id }) {
    const me = panel.network.provider(panel.me);
    const item = me.doctors.find((one) => one.id === id) ?? { services: [], days: [1, 2, 3, 4, 5, 6], opens: me.opens === me.closes ? "09:00" : me.opens, closes: me.opens === me.closes ? "18:00" : me.closes };
    const cares = DEPARTMENTS.filter((one) => me.services.includes(one.id)).map((one) => [one.id, one.name]);
    return { title: id ? `Change ${item.name}` : "Add a doctor", html: `<form class="stack" data-form="saveDoctor" novalidate><input type="hidden" name="id" value="${esc(id ?? "")}">
      ${input({ name: "name", label: "Name", value: item.name, hint: "Please use an invented name.", more: 'maxlength="60" required' })}
      ${ticks({ name: "services", label: "Types of care", options: cares, chosen: cares.length === 1 ? [cares[0][0]] : item.services })}${ticks({ name: "days", label: "Working days", options: DAYS, chosen: item.days })}
      <div class="pair">${input({ name: "opens", label: "Starts", value: item.opens, type: "time", more: "required" })}${input({ name: "closes", label: "Ends", value: item.closes, type: "time", more: "required" })}</div>
      <div class="actions"><button class="button primary" type="submit">Save</button>${id ? button("Remove", "askRemoveDoctor", id) : ""}</div></form>` };
  },
  removeDoctor: (panel, { id }) => ask({ title: `Remove ${panel.network.provider(panel.me).doctors.find((item) => item.id === id)?.name ?? "this doctor"}?`, yes: "Yes, remove", action: "removeDoctor", value: id, back: "editDoctor", html: "<p>Patients can't book with this doctor any more. Past appointments keep the name.</p>" }),
  patient(panel, { id }) {
    const { network, me } = panel;
    const patient = network.patient(id);
    if (!patient) return gone;
    const mine = (list) => list.filter((item) => item.patientId === id).toReversed();
    const visits = network.bookingsOf("providerId", me).filter((item) => item.patientId === id).toReversed();
    const tasks = mine(network.state.tasks).filter((item) => !item.done);
    return { title: patient.name, wide: true, html: `<p>${patient.age} years${patient.language ? `, speaks ${esc(patient.language)}` : ""}${patient.phone ? `, ${esc(patient.phone)}` : ""}.</p>
      <section class="stack tight"><h3>Appointments here</h3><ul class="todo">${visits.map((item) => `<li><span class="num">${esc(panel.when(item.slotStart))}. ${care(item.service)}, ${esc(network.doctorName(item))}</span>${statusTag(item.status)}</li>`).join("")}</ul></section>
      <section class="stack tight"><h3>Notes</h3><ul class="todo">${mine(network.state.notes).map((note) => `<li><span>${esc(note.text)}</span><span class="small num">${esc(panel.when(note.at))}</span></li>`).join("") || '<li class="small">No notes yet.</li>'}</ul>
        <form class="stack tight" data-form="addNote" novalidate>${area({ name: "text", label: "New note", more: "required" })}<div class="actions"><button class="button mini" type="submit">Save note</button></div></form></section>
      <section class="stack tight"><h3>Open follow-ups</h3><ul class="todo">${tasks.map((task) => `<li><span>${esc(task.text)}</span><span class="small num">Due ${esc(panel.when(task.due))}</span></li>`).join("") || '<li class="small">Nothing to do.</li>'}</ul>
        <div>${button("Add a follow-up", "newTask", id, "button mini")}</div></section>
      <p class="small">Only your team sees these notes. Please don't write real medical facts in this demo.</p>` };
  },
};

/* ---- Buttons. A guess shows the likely result at once, until the server answers. ---- */
const answer = (panel, id, says, details = {}) => panel.network.do("answer", { ...details, id, answer: says }, change("bookings", id, { status: says }));
const mine = (panel) => panel.network.provider(panel.me);
const setTask = (panel, id, done) => panel.network.do("setTask", { id, done }, change("tasks", id, { done }));
const actions = {
  tab: (panel, tab) => panel.go({ tab }),
  /** A figure opens the table that it counts: "visits status requested". */
  jump(panel, value) {
    const [tab, filter, choice] = value.split(" ");
    if (filter) panel.tables[tab] = freshTable({ filters: { [filter]: choice }, sort: "at" });
    return panel.go({ tab });
  },
  join: (panel) => panel.open("join"),
  sendJoin: (panel, values) => then(panel.network.do("join", values), said("Your profile is sent. Headquarters checks it next.")),
  editProfile: (panel) => panel.open("profile"),
  saveProfile: (panel, values) => then(panel.network.do("saveProfile", values), () => { panel.close(); return { said: "Changes saved." }; }),
  setAvailable(panel) {
    const available = !mine(panel).available;
    return then(panel.network.do("setAvailable", { available }, change("providers", panel.me, { available })), said(available ? "Patients can book with you again." : "You are paused. Booked visits stay."));
  },
  toggleTime(panel, value) {
    const [doctorId, at] = [value.slice(0, value.lastIndexOf(" ")), Number(value.slice(value.lastIndexOf(" ") + 1))];
    return panel.network.do("toggleTime", { doctorId, slotStart: at }, (state) => {
      const me = state.providers.find((item) => item.id === panel.me);
      const keeper = doctorId ? me?.doctors.find((item) => item.id === doctorId) : me;
      if (keeper) keeper.closed = keeper.closed.includes(at) ? keeper.closed.filter((one) => one !== at) : [...keeper.closed, at];
    });
  },
  showTimes: (panel, doctor) => { panel.doctor = doctor; return { ok: true }; },
  day: (panel, day) => { panel.day = Number(day); return { ok: true }; },
  newDoctor: (panel) => panel.open("doctor"),
  editDoctor: (panel, id) => panel.open("doctor", { id }),
  saveDoctor: (panel, values) => then(panel.network.do("saveDoctor", values), () => { panel.close(); return { said: values.id ? "Changes saved." : `${values.name} can take visits now.` }; }),
  setDoctor(panel, id) {
    const doctor = mine(panel).doctors.find((item) => item.id === id);
    const active = !doctor.active;
    return then(panel.network.do("setDoctor", { id, active }, (state) => { Object.assign(state.providers.find((item) => item.id === panel.me)?.doctors.find((item) => item.id === id) ?? {}, { active }); }), said(active ? `${doctor.name} takes visits again.` : `${doctor.name} is away. Booked visits stay.`));
  },
  askRemoveDoctor: (panel, id) => panel.open("removeDoctor", { id }),
  removeDoctor: (panel, id) => then(panel.network.do("removeDoctor", { id }), () => { panel.close(); return { said: "The doctor is removed." }; }),
  openVisit: (panel, id) => panel.open("visit", { id }),
  accept(panel, id) { panel.close(); return then(answer(panel, id, "accepted"), said("Appointment confirmed. The patient can see it now.")); },
  arrive(panel, id) { panel.close(); return then(answer(panel, id, "arrived"), said(`${nameOf(panel, panel.network.booking(id)?.patientId)} is checked in.`)); },
  askDecline: (panel, id) => panel.open("decline", { id }),
  decline: (panel, values) => then(answer(panel, panel.sheet.id, "declined", values), () => { panel.close(); return { said: "Declined. The patient can see it now." }; }),
  askMiss: (panel, id) => panel.open("miss", { id }),
  miss: (panel, id) => then(answer(panel, id, "missed"), () => { panel.close(); return { said: "Marked as missed." }; }),
  askFinish: (panel, id) => panel.open("finish", { id }),
  finish: (panel, values) => then(answer(panel, panel.sheet.id, "completed", values), () => { panel.close(); return { said: "Appointment completed." }; }),
  openPatient: (panel, id) => panel.open("patient", { id }),
  addNote: (panel, { text }) => { const { id, version = 0 } = panel.sheet; return then(panel.network.do("addNote", { patientId: id, text }), () => { panel.open("patient", { id, version: version + 1 }); return { said: "Note saved." }; }); },
  newTask: (panel, id) => (id ? panel.open("patientTask", { id }) : panel.open("task")),
  addTask: (panel, values) => { const { name, id } = panel.sheet; return then(panel.network.do("addTask", values), () => { if (name === "patientTask") panel.open("patient", { id }); else panel.close(); return { said: "Follow-up added." }; }); },
  finishTask: (panel, id) => then(setTask(panel, id, true), said("Follow-up done.")),
  reopenTask: (panel, id) => setTask(panel, id, false),
};

startPanel("partner", { draw, signedOut, sheets, actions, state: { tab: "today", doctor: "", day: 0 } });
