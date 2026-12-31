// Headquarters: manages the hospitals, clinics and doctors, their accounts, the patients' records
// and every appointment, and watches how the network works. It never gets the text of a
// provider's notes and follow-ups.
import { departmentName } from "../../shared/departments.js";
import { esc } from "../../shared/html.js";
import { input } from "../../shared/sheet.js";
import { dayIn, dayText, longText } from "../../shared/time-zone.js";
import { MINUTE } from "../../shared/time.js";
import { chart, chartTable } from "./charts.js";
import { DAY, acceptance, dayNumber, penalty, simulate, usualDelay } from "./network/matching.js";
import { CHECKS, KINDS, NEXT, STAGES } from "./network/records.js";
import { COVER_MIN, figures } from "./network/figures.js";
import { ask, button, hoursText, link, placeText, profileForm, said, signInScreen, sr, startPanel, tag, then } from "./panel.js";
import { personFields } from "./sign-in.js";
import { ledgerView } from "./rescue-views.js";
import { freshTable, table } from "./table.js";
import { STATUS, statusOptions, statusTag, timeline } from "./visit-parts.js";

const TABS = { overview: "Overview", providers: "Providers", patients: "Patients", visits: "Appointments", help: "Help ledger", reports: "Reports", activity: "Activity" };
const TONE = { applied: "late", checking: "late", verified: "good", live: "good", paused: "off" };
const DO = { checking: "Start checking", verified: "Finish checks", live: "Go live", paused: "Pause", applied: "Send back" };
const REQUEST = { waiting: ["wait", "Waiting for an answer"], booked: ["good", "Confirmed"], declined: ["late", "Declined"], withdrawn: ["off", "Cancelled"] };
const percent = (part) => (part === null ? "None yet" : `${Math.round(part * 100)}%`);
const patientName = (panel, id) => panel.network.patient(id)?.name ?? "Removed";
const stageTag = (item) => `${tag(TONE[item.stage], STAGES[item.stage])}${item.stage === "live" && !item.available ? ` ${tag("off", "Not taking patients")}` : ""}`;
const requests = (panel) => panel.network.state.desk ?? [];
const callText = (panel, { callBy, late }) => (late ? `It was due ${esc(panel.when(callBy))}.` : `Please call by ${esc(panel.when(callBy))}.`);

const draw = (panel) => `
  <nav class="side glass thick" aria-label="Sections">${Object.entries(TABS).map(([id, label]) => `<button type="button" data-do="tab" data-value="${id}" ${panel.tab === id ? 'aria-current="page"' : ""}>${label}</button>`).join("")}${button("Account", "account", "", "leave")}</nav>
  <div class="stack">${SCREENS[panel.tab](panel)}</div>`;

const signedOut = (panel) => signInScreen(panel, { title: "Headquarters", note: () => "Administrator" });

/* ---- Tables that more than one screen shows ---- */
const visitColumns = (panel, { today = false } = {}) => [
  { id: "at", label: "When", cell: (item) => `<b class="num">${esc(panel.when(item.slotStart))}</b>`, value: (item) => item.slotStart },
  { id: "patient", label: "Patient", cell: (item) => `${link(patientName(panel, item.patientId), "openVisit", item.id)}<span class="small phone">${esc(panel.network.providerName(item))}</span>`, value: (item) => patientName(panel, item.patientId) },
  { id: "provider", label: "Provider", wide: true, cell: (item) => esc(panel.network.providerName(item)), value: (item) => panel.network.providerName(item) },
  { id: "doctor", label: "Doctor", wide: true, cell: (item) => esc(panel.network.doctorName(item)), value: (item) => panel.network.doctorName(item) },
  ...(today ? [] : [{ id: "care", label: "Care", wide: true, cell: (item) => esc(departmentName(item.service)), value: (item) => departmentName(item.service) }]),
  { id: "status", label: "Status", cell: (item) => statusTag(item.status), value: (item) => STATUS[item.status][1] },
  { id: "do", label: "", cell: (item) => (["requested", "accepted"].includes(item.status) ? button(`Cancel${sr(patientName(panel, item.patientId))}`, "askCancel", item.id, "button mini") : "") },
];
const figure = (label, value, note, action, tone = "") => `<button class="figure ${tone}" type="button" data-do="jump" data-value="${action}"><span class="value num">${value}</span><span><b>${label}</b><span class="small">${note}</span></span></button>`;
const logList = (panel, items) => `<ol class="line-list">${items.map((item) => `<li><time class="num small">${esc(panel.when(item.at))}</time> <span><b>${esc(item.who)}</b> ${esc(item.text)}</span></li>`).join("")}</ol>`;

const SCREENS = {
  help: (panel) => `<h1 tabindex="-1">Help ledger</h1>${ledgerView(panel)}`,
  overview(panel) {
    const { network } = panel;
    const { zone } = network;
    const clock = network.clock();
    const now = figures(network.state, network.providers, clock, zone);
    const waiting = requests(panel).filter((item) => item.status === "waiting");
    const today = network.state.bookings.filter((item) => dayNumber(item.slotStart, zone) === dayNumber(clock, zone) && !["cancelled", "declined", "expired", "moved"].includes(item.status));
    return `<h1 tabindex="-1">Overview</h1>
    <div class="figures glass thick">
      ${figure("Visits today", now.today, `${now.bookings} in total`, "visits when today")}
      ${figure("Waiting for an answer", now.waiting, "At the providers", "visits status requested", now.waiting ? "hot" : "")}
      ${figure("Providers open", now.open, `of ${network.providers.length} in the network`, "providers stage live")}
      ${figure("Patients", network.state.patients.length, "With an account", "patients")}
      ${figure("Requests accepted", percent(now.acceptance), "By all providers", "reports")}
      ${figure("Average wait", now.wait === null ? "None" : now.wait < 90 ? `${now.wait} min` : `${Math.round(now.wait / 60)} h`, "From booking to visit", "reports")}
    </div>
    <div class="columns">
      <div class="stack">${table(panel, { id: "today", title: "Today's appointments", rows: today, columns: visitColumns(panel, { today: true }), sort: ["at"], size: 8, open: ["openVisit", (item) => item.id], empty: "No appointments today." })}</div>
      <div class="stack">
        <section class="glass thick pane"><h2>Needs your attention</h2><ul class="todo">
          ${now.calls.map((item) => `<li><div>${link(patientName(panel, item.patientId), "openCallback", item.id)}<p class="small">Asked for a call back. ${callText(panel, item)}</p></div>${item.late ? tag("late", "Late") : ""}${button(`Answer${sr(patientName(panel, item.patientId))}`, "openCallback", item.id, "button mini primary")}</li>`).join("")}
          ${waiting.map((item) => `<li><div>${link(item.patient_name, "openRequest", item.id)}<p class="small">Asked ${esc(item.hospital.name)} for a visit.</p></div>${button(`Answer${sr(item.patient_name)}`, "openRequest", item.id, "button mini primary")}</li>`).join("")}
          ${now.attention.map(({ provider, why }) => `<li><div>${link(provider.name, "openProvider", provider.id)}<p class="small">${esc(why)}</p></div>${tag(TONE[provider.stage], STAGES[provider.stage])}</li>`).join("")}
          ${now.calls.length + waiting.length + now.attention.length ? "" : '<li class="small">Nothing right now.</li>'}</ul></section>
        <section class="glass thick pane"><div class="pane-top"><h2>Latest activity</h2>${button("See all", "tab", "activity", "text-button inline")}</div>${logList(panel, network.state.log.slice(-6).toReversed())}</section>
      </div></div>`;
  },

  providers(panel) {
    const { network } = panel;
    const { bookings } = network.state;
    return `<h1 class="sr" tabindex="-1">Providers</h1>${table(panel, {
      id: "providers", title: "Hospitals, clinics and doctors", rows: network.providers, sort: ["name"], open: ["openProvider", (item) => item.id],
      tools: button("Add a provider", "newProvider", "", "button mini primary"), words: (item) => `${item.name} ${item.area} ${KINDS[item.kind]} ${item.account.user ?? ""} ${item.services.map(departmentName).join(" ")}`,
      filters: [
        { id: "kind", label: "Type", options: Object.entries(KINDS), fits: (item, value) => item.kind === value },
        { id: "stage", label: "Status", options: Object.entries(STAGES), fits: (item, value) => item.stage === value },
      ],
      columns: [
        { id: "name", label: "Name", cell: (item) => link(item.name, "openProvider", item.id), value: (item) => item.name },
        { id: "kind", label: "Type", wide: true, cell: (item) => KINDS[item.kind], value: (item) => KINDS[item.kind] },
        { id: "area", label: "Area", wide: true, cell: (item) => esc(item.area), value: (item) => item.area },
        { id: "doctors", label: "Doctors", num: true, wide: true, cell: (item) => item.doctors.length || 1, value: (item) => item.doctors.length || 1 },
        { id: "visits", label: "Visits", num: true, wide: true, cell: (item) => bookings.filter((one) => one.providerId === item.id).length, value: (item) => bookings.filter((one) => one.providerId === item.id).length },
        { id: "accepts", label: "Accepts", num: true, wide: true, cell: (item) => percent(acceptance(item)), value: (item) => acceptance(item) ?? -1 },
        { id: "user", label: "Sign-in name", wide: true, cell: (item) => esc(item.account.user ?? "None yet"), value: (item) => item.account.user ?? "" },
        { id: "stage", label: "Status", cell: stageTag, value: (item) => STAGES[item.stage] },
        { id: "do", label: "", cell: (item) => { const [next] = NEXT[item.stage]; return button(`${doText(item, next)}${sr(item.name)}`, next === "verified" ? "askChecks" : next === "paused" ? "askPause" : "setStage", `${item.id} ${next}`, "button mini"); } },
      ],
    })}`;
  },

  patients(panel) {
    const { network } = panel;
    const now = network.clock();
    const rows = network.state.patients.map((patient) => {
      const visits = network.bookingsOf("patientId", patient.id);
      return { ...patient, visits: visits.length, last: visits.findLast((item) => item.status === "completed")?.slotStart ?? 0, next: visits.find((item) => ["requested", "accepted"].includes(item.status) && item.slotStart >= now)?.slotStart ?? 0 };
    });
    const day = (ms) => (ms ? `<span class="num">${esc(panel.when(ms))}</span>` : '<span class="small">None</span>');
    return `<h1 class="sr" tabindex="-1">Patients</h1>${table(panel, {
      id: "patients", title: "Patient records", rows, sort: ["name"], open: ["openPatient", (item) => item.id], words: (item) => `${item.name} ${item.language} ${item.phone} ${item.user}`,
      filters: [{ id: "has", label: "Show", options: [["next", "With a coming visit"], ["user", "With an account"]], fits: (item, value) => Boolean(item[value]) }],
      columns: [
        { id: "name", label: "Name", cell: (item) => link(item.name, "openPatient", item.id), value: (item) => item.name },
        { id: "age", label: "Age", num: true, cell: (item) => item.age, value: (item) => item.age },
        { id: "language", label: "Language", wide: true, cell: (item) => esc(item.language), value: (item) => item.language },
        { id: "phone", label: "Phone", wide: true, cell: (item) => esc(item.phone) || '<span class="small">Not given</span>' },
        { id: "since", label: "Registered", wide: true, cell: (item) => `<span class="num">${esc(dayIn(item.since, network.zone, now))}</span>`, value: (item) => item.since },
        { id: "visits", label: "Visits", num: true, wide: true, cell: (item) => item.visits, value: (item) => item.visits },
        { id: "last", label: "Last seen", wide: true, cell: (item) => day(item.last), value: (item) => item.last },
        { id: "next", label: "Next visit", cell: (item) => day(item.next), value: (item) => item.next || Infinity },
        { id: "do", label: "", cell: (item) => button(`Edit${sr(item.name)}`, "editPatient", item.id, "button mini") },
      ],
    })}`;
  },

  visits(panel) {
    const { network } = panel;
    const { zone } = network;
    const now = network.clock();
    return `<h1 class="sr" tabindex="-1">Appointments</h1>${table(panel, {
      id: "visits", title: "Appointments", rows: network.state.bookings, columns: visitColumns(panel), sort: ["at", true], open: ["openVisit", (item) => item.id],
      words: (item) => `${patientName(panel, item.patientId)} ${network.providerName(item)} ${network.doctorName(item)} ${departmentName(item.service)}`,
      filters: [
        { id: "when", label: "When", options: [["today", "Today"], ["week", "Next 7 days"], ["past", "Past"]], fits: (item, value) => ({ today: dayNumber(item.slotStart, zone) === dayNumber(now, zone), week: item.slotStart >= now && item.slotStart < now + 7 * DAY, past: item.slotStart < now }[value]) },
        { id: "status", label: "Status", options: statusOptions, fits: (item, value) => item.status === value },
        { id: "provider", label: "Provider", options: network.providers.map((item) => [item.id, item.name]).sort((a, b) => a[1].localeCompare(b[1])), fits: (item, value) => item.providerId === value },
      ],
    })}
    ${table(panel, {
      id: "requests", title: "Requests to listed hospitals", rows: requests(panel), sort: ["day", true], open: ["openRequest", (item) => item.id], empty: "No requests. They come from the Hospitals tab of the patient page, in this browser.",
      columns: [
        { id: "patient", label: "Patient", cell: (item) => link(item.patient_name, "openRequest", item.id), value: (item) => item.patient_name },
        { id: "hospital", label: "Hospital", cell: (item) => esc(item.hospital.name), value: (item) => item.hospital.name },
        { id: "day", label: "Wanted", wide: true, cell: (item) => `<span class="num">${esc(dayText(item.day))}, ${esc(item.part)}</span>`, value: (item) => String(item.day) },
        { id: "care", label: "Care", wide: true, cell: (item) => esc(departmentName(item.department)), value: (item) => departmentName(item.department) },
        { id: "status", label: "Status", cell: (item) => tag(...REQUEST[item.status]) + (item.time ? ` <span class="num small">${esc(item.time)}</span>` : ""), value: (item) => REQUEST[item.status][1] },
        { id: "do", label: "", cell: (item) => (item.status === "waiting" ? button(`Answer${sr(item.patient_name)}`, "openRequest", item.id, "button mini primary") : "") },
      ],
    })}`;
  },

  reports(panel) {
    const { network } = panel;
    const { zone } = network;
    const clock = network.clock();
    const now = figures(network.state, network.providers, clock, zone);
    const most = Math.max(...now.perDay.map((item) => item.value));
    const group = (list, name) => list.map(([id, value]) => ({ label: name(id), value, note: `${value} ${value === 1 ? "appointment" : "appointments"}, ${percent(value / now.bookings)}` }));
    return `<h1 class="sr" tabindex="-1">Reports</h1>
    <div class="columns even">
      ${chart(panel, { id: "days", kind: "columns", title: "Visits per day", note: "The last 6 days, today and the next 7. Without cancelled and declined ones.", unit: "Visits",
        rows: now.perDay.map((item) => { const day = dayIn(item.at, zone, clock); return { label: day, short: day === "Today" ? "Today" : new Intl.DateTimeFormat("en-GB", { timeZone: zone, day: "numeric", month: "numeric" }).format(item.at), value: item.value, note: `${item.value} ${item.value === 1 ? "visit" : "visits"}`, now: item.now, mark: item.value > 0 && (item.now || item.value === most) }; }) })}
      ${chart(panel, { id: "status", kind: "bars", title: "Appointments by status", unit: "Appointments", rows: group(Object.keys(STATUS).filter((id) => now.perStatus.has(id)).map((id) => [id, now.perStatus.get(id)]), (id) => STATUS[id][1]) })}
      ${chart(panel, { id: "care", kind: "bars", title: "Appointments by type of care", unit: "Appointments", rows: group(now.perCare, departmentName) })}
      <section class="glass thick pane stack tight"><h2>Areas without cover</h2><p class="small">Open providers within a ${COVER_MIN} minute drive of each area. Drives are estimates.</p>
        <table class="num"><thead><tr><th scope="col">Area</th><th scope="col" class="right">All care</th><th scope="col" class="right">General doctor</th></tr></thead><tbody>${now.areas.map((item) => `<tr><th scope="row">${item.name}</th><td class="right">${item.all || tag("late", "None")}</td><td class="right">${item.general || tag("late", "None")}</td></tr>`).join("")}</tbody></table>
        <p class="small">${now.missing.length ? `Care without an open provider: ${esc(now.missing.map(departmentName).join(", "))}.` : "Every type of care has an open provider."}</p></section>
    </div>
    ${table(panel, {
      id: "performance", title: "How each provider works", rows: now.providers, sort: ["visits", true], open: ["openProvider", (item) => item.id], words: (item) => item.name,
      columns: [
        { id: "name", label: "Provider", cell: (item) => link(item.name, "openProvider", item.id), value: (item) => item.name },
        { id: "visits", label: "Appointments", num: true, cell: (item) => item.visits, value: (item) => item.visits },
        { id: "completed", label: "Completed", num: true, wide: true, cell: (item) => item.completed, value: (item) => item.completed },
        { id: "missed", label: "Missed", num: true, wide: true, cell: (item) => percent(item.missed), value: (item) => item.missed ?? -1 },
        { id: "accepted", label: "Accepts", num: true, cell: (item) => percent(item.accepted), value: (item) => item.accepted ?? -1 },
        { id: "delay", label: "Usual delay", num: true, wide: true, cell: (item) => `${item.delay} min`, value: (item) => item.delay },
        { id: "lower", label: "Placed lower by", num: true, wide: true, cell: (item) => (item.lower ? `${item.lower} min` : "0"), value: (item) => item.lower },
      ],
    })}
    ${matching(panel)}`;
  },

  activity: (panel) => `<h1 class="sr" tabindex="-1">Activity</h1>${table(panel, {
    id: "activity", title: "Activity", rows: panel.network.state.log.map((item, i) => ({ ...item, id: `log-${i}` })), sort: ["at", true], size: 20, words: (item) => `${item.who} ${item.text}`,
    filters: [{ id: "kind", label: "About", options: [["visit", "Appointments"], ["provider", "Providers"], ["account", "Patient accounts"], ["callback", "Call-back requests"]], fits: (item, value) => item.kind === value }],
    columns: [
      { id: "at", label: "When", cell: (item) => `<span class="num">${esc(panel.when(item.at))}</span>`, value: (item) => item.at },
      { id: "who", label: "Who", cell: (item) => `<b>${esc(item.who)}</b>`, value: (item) => item.who },
      { id: "text", label: "What happened", cell: (item) => esc(item.text) },
    ],
  })}`,
};

/* ---- The matching rules, and what they give ---- */
function matching(panel) {
  const { network } = panel;
  const result = simulate({ providers: network.providers, bookings: network.state.bookings, now: panel.simulatedAt, zone: network.zone, centre: network.centre, count: panel.count, seed: panel.seed });
  const { nearest, group } = result?.summary ?? {};
  const line = (label, read) => `<tr><th scope="row">${label}</th><td class="right">${read(nearest)}</td><td class="right">${read(group)}</td></tr>`;
  const time = (value) => (value === null ? "None" : longText(value));
  return `<div class="columns even">
    <section class="glass thick pane stack tight"><h2>How a patient finds a provider</h2><ol class="rules">
      <li>Keep live providers that take patients, offer the care and are inside the search circle.</li>
      <li>Find the first free time that the patient can reach, with 5 minutes to check in.</li>
      <li>Add the provider's usual delay: the average of the last five visits.</li>
      <li>Put the soonest first. A provider that often declines or runs late moves down by up to 15 minutes, and the patient sees why.</li>
      <li>If a provider declines, or doesn't answer in 10 minutes, offer the next best one and ask the patient again.</li></ol>
      <p class="small">These are fixed rules, not AI. No provider can pay for a better place.</p></section>
    <section class="glass thick pane stack tight"><div class="pane-top"><h2>One by one, or as a group?</h2><div class="field inline"><label for="count">Patients</label><select id="count" data-change="count">${[6, 12, 24].map((n) => `<option ${n === panel.count ? "selected" : ""}>${n}</option>`).join("")}</select></div></div>
      <p class="small">${panel.count} invented patients ask at the same moment. "Nearest" gives each one the nearest provider with a time. "Group" looks at all of them together.</p>
      ${result ? `<table class="num"><thead><tr><th scope="col"><span class="sr">Result</span></th><th scope="col" class="right">Nearest</th><th scope="col" class="right">Group</th></tr></thead><tbody>
        ${line("Patients with a visit", (item) => `${item.placed} of ${panel.count}`)}${line("Average wait", (item) => time(item.average))}${line("Longest wait", (item) => time(item.longest))}</tbody></table>
        <p><b>${verdict(nearest, group)}</b></p>` : "<p>No provider takes patients right now, so there is nothing to compare.</p>"}
      <div class="actions">${button("Try other patients", "again", "", "button mini")}</div>
      <p class="small">A simulation with estimated drives, not a promise. Patients in the demo are matched one at a time.</p></section></div>`;
}
function verdict(nearest, group) {
  if (group.placed > nearest.placed) return `The group method gives ${group.placed - nearest.placed} more ${group.placed - nearest.placed === 1 ? "patient" : "patients"} a visit.`;
  if (group.average === null) return "Nobody could get a visit.";
  const saved = nearest.average - group.average;
  return saved > 0 ? `The group method saves ${longText(saved)} for each patient, on average.` : "Both methods give the same average wait this time.";
}

/* ---- Pop-ups ---- */
const TIMES = {
  morning: ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30"],
  afternoon: ["12:30", "13:00", "14:00", "14:30", "15:00", "15:30"],
  evening: ["17:00", "17:30", "18:00", "18:30", "19:00", "19:30"],
};
const gone = { title: "This record is gone", html: "<p>It was removed, or the demo was started again.</p>" };
const doText = (item, stage) => (stage === "checking" && item.stage !== "applied" ? "Check again" : DO[stage]);
const nameOf = (panel, id) => panel.network.provider(id)?.name ?? "this profile";

const sheets = {
  provider(panel, { id }) {
    const { network } = panel;
    const item = network.provider(id);
    if (!item) return gone;
    const extra = penalty(item);
    const action = { verified: "askChecks", paused: "askPause" };
    return { title: item.name, wide: true, html: `<div>${stageTag(item)}</div>
      <dl class="facts num two"><dt>Type</dt><dd>${KINDS[item.kind]}</dd><dt>Area</dt><dd>${esc(item.area || "Not given")}</dd><dt>Care</dt><dd>${esc(item.services.map(departmentName).join(", "))}</dd><dt>Open</dt><dd>${hoursText(item)}</dd><dt>Fee</dt><dd>₹${item.fee}</dd><dt>Entrance</dt><dd>${item.stepFree ? "Step-free" : "Has steps, or not checked"}</dd><dt>Place</dt><dd>${placeText(item)}</dd>
        <dt>Doctors</dt><dd>${esc(item.doctors.map((one) => one.name).join(", ") || "Works alone")}</dd><dt>Appointments</dt><dd>${network.bookingsOf("providerId", id).length}</dd><dt>Accepts</dt><dd>${percent(acceptance(item))}</dd><dt>Usual delay</dt><dd>${usualDelay(item)} min</dd>${extra.minutes ? `<dt>Placed lower by</dt><dd>${extra.minutes} min: it ${esc(extra.why)}</dd>` : ""}</dl>
      <section class="card stack tight"><h3>Its account</h3><p class="small">Sign-in name: <b>${esc(item.account.user ?? "None yet")}</b>. ${item.account.temporary ? "It has not chosen its own password yet." : "You can't see its password or open its panel."}</p><div>${button("Give a new password", "askNewPassword", id, "button mini")}</div></section>
      <div class="actions">${NEXT[item.stage].map((stage, i) => button(doText(item, stage), action[stage] ?? "setStage", `${id} ${stage}`, i || stage === "paused" ? "button" : "button primary")).join("")}${button("Edit profile", "editProvider", id)}${button("Its appointments", "visitsOf", id)}${button("Remove", "askRemove", id)}</div>` };
  },
  secret: (panel, { id, secret }) => ({ title: "Give this to the provider", tone: "done", html: `<p>${esc(nameOf(panel, id))} signs in on the provider side with this. We show the password only once.</p>
    <dl class="card facts"><dt>Sign-in name</dt><dd data-user>${esc(secret.user)}</dd><dt>First password</dt><dd data-password>${esc(secret.password)}</dd></dl>
    <p class="small">The provider must choose its own password the first time. After that, nobody at headquarters knows it.</p>
    <div class="actions">${button("I have noted it", "openProvider", id, "button primary")}</div>` }),
  newPassword: (panel, { id }) => ask({ title: "Give a new password?", danger: false, yes: "Yes, make a new one", action: "newPassword", value: id, no: "No, go back", back: "openProvider", html: `<p>${esc(nameOf(panel, id))} is signed out everywhere, and its old password stops working.</p>` }),
  checks: (panel, { id }) => ({ title: `Check ${nameOf(panel, id)}`, html: `<p>Tick each one after you check it.</p><form class="stack" data-form="finishChecks" novalidate><fieldset class="ticks one"><legend class="sr">Checks</legend>${Object.entries(CHECKS).map(([name, label]) => `<label><input type="checkbox" name="checks" value="${name}"> ${label}</label>`).join("")}</fieldset>
    <p class="small">In this demo nothing is checked with a real register.</p><div class="actions"><button class="button primary" type="submit">Mark as verified</button></div></form>` }),
  pause: (panel, { id }) => ask({ title: `Pause ${nameOf(panel, id)}?`, yes: "Yes, pause it", action: "setStage", value: `${id} paused`, no: "No, keep it live", html: "<p>Patients can't find it or book there until you make it live again. Booked visits stay.</p>" }),
  form: (panel, { id }) => ({ title: id ? "Edit the profile" : "Add a provider", wide: true, html: profileForm(id ? panel.network.provider(id) : null, { place: true }) }),
  remove: (panel, { id }) => ask({ title: `Remove ${nameOf(panel, id)}?`, yes: "Yes, remove it", action: "remove", value: id, back: "openProvider", html: "<p>Its account stops working, and patients can't find it any more. Past appointments stay in the reports. You can't undo this.</p>" }),

  patient(panel, { id }) {
    const { network } = panel;
    const item = network.patient(id);
    if (!item) return gone;
    const visits = network.bookingsOf("patientId", id).toReversed();
    return { title: item.name, wide: true, html: `<dl class="facts num two"><dt>Age</dt><dd>${item.age}</dd><dt>Language</dt><dd>${esc(item.language || "Not given")}</dd><dt>Phone</dt><dd>${esc(item.phone || "Not given")}</dd><dt>Sign-in name</dt><dd>${esc(item.user || "No account")}</dd><dt>Registered</dt><dd>${esc(dayIn(item.since, network.zone, network.clock()))}</dd><dt>Prefers</dt><dd>${KINDS[item.prefer] ?? "No preference"}</dd></dl>
      <section class="stack tight"><h3>Appointments</h3><ul class="todo">${visits.map((one) => `<li><div>${link(panel.when(one.slotStart), "openVisit", one.id)} <span class="small">${esc(network.providerName(one))}, ${esc(network.doctorName(one))}</span></div>${statusTag(one.status)}</li>`).join("") || '<li class="small">None yet.</li>'}</ul></section>
      <p class="small">A provider's notes about a patient stay with that provider.</p>
      <div class="actions">${button("Edit details", "editPatient", id, "button primary")}</div>` };
  },
  editPatient: (panel, { id }) => { const item = panel.network.patient(id); return item ? { title: `Edit ${item.name}`, html: `<form class="stack" data-form="savePatient" novalidate>${personFields(item)}<div class="actions"><button class="button primary" type="submit">Save</button>${button("Discard", "closeSheet")}</div></form>` } : gone; },

  visit(panel, { id }) {
    const { network } = panel;
    const item = network.booking(id);
    if (!item) return gone;
    return { title: `${patientName(panel, item.patientId)}, ${panel.when(item.slotStart)}`, html: `<div>${statusTag(item.status)}</div>
      <dl class="facts num"><dt>Provider</dt><dd>${esc(network.providerName(item))}</dd><dt>Doctor</dt><dd>${esc(network.doctorName(item))}</dd><dt>Care</dt><dd>${esc(departmentName(item.service))}</dd>${item.reason ? `<dt>Reason</dt><dd>${esc(item.reason)}</dd>` : ""}</dl>
      ${timeline(item, panel.when)}
      <div class="actions">${button("Patient record", "openPatient", item.patientId, "button mini")}${network.provider(item.providerId) ? button("Provider", "openProvider", item.providerId, "button mini") : ""}${["requested", "accepted"].includes(item.status) ? button("Cancel appointment", "askCancel", id, "button mini") : ""}</div>` };
  },
  cancel(panel, { id }) {
    const item = panel.network.booking(id);
    if (!item) return gone;
    return { title: "Cancel this appointment?", tone: "danger", html: `<p class="num"><b>${esc(patientName(panel, item.patientId))}</b>, ${esc(panel.when(item.slotStart))} at ${esc(panel.network.providerName(item))}.</p><p>The patient and the provider see it at once, and the time is free again.</p>
      <form class="stack" data-form="cancelVisit" novalidate>${input({ name: "reason", label: "Reason for the patient and the provider", more: 'maxlength="120" required' })}<div class="actions"><button class="button danger" type="submit">Yes, cancel it</button>${button("No, keep it", "closeSheet")}</div></form>` };
  },
  callback(panel, { id }) {
    const item = panel.network.state.callbacks.find((one) => one.id === id);
    if (!item) return gone;
    const patient = panel.network.patient(item.patientId);
    const waits = item.status === "waiting";
    return { title: `Call ${patient?.name ?? "the patient"} back`, html: `<div>${waits ? tag(...(item.callBy < panel.network.clock() ? ["late", "Late"] : ["wait", "Waiting for a call"])) : tag("good", "Answered")}</div>
      <dl class="facts num"><dt>Phone</dt><dd>${esc(patient?.phone || "Not given")}</dd><dt>Language</dt><dd>${esc(patient?.language || "Not given")}</dd><dt>Asked</dt><dd>${esc(panel.when(item.askedAt))}</dd><dt>${waits ? "Call by" : "Answered"}</dt><dd>${esc(panel.when(waits ? item.callBy : item.answeredAt))}</dd></dl>
      <p class="small">The patient asked for this on the Clinics tab, because they want a person's help. This is a demo, and its phone numbers don't work.</p>
      <div class="actions">${waits ? button("Mark as answered", "answerCallback", id, "button primary") : ""}${patient ? button("Patient record", "openPatient", patient.id) : ""}</div>` };
  },
  request(panel, { id }) {
    const item = requests(panel).find((one) => one.id === id);
    if (!item) return gone;
    return { title: item.patient_name, html: `<div>${tag(...REQUEST[item.status])}</div>
      <dl class="facts num"><dt>Hospital</dt><dd>${esc(item.hospital.name)}</dd><dt>Wanted</dt><dd>${esc(dayText(item.day))}, ${esc(item.part)}</dd><dt>Care</dt><dd>${esc(departmentName(item.department))}</dd>${item.time ? `<dt>Time</dt><dd>${esc(item.time)}</dd>` : ""}${item.note ? `<dt>Note</dt><dd>${esc(item.note)}</dd>` : ""}</dl>
      ${item.status === "waiting" ? `<form class="stack" data-form="acceptRequest" novalidate><div class="field"><label for="f-time">Time</label><select id="f-time" name="time">${TIMES[item.part].map((time) => `<option>${time}</option>`).join("")}</select></div>
        <div class="actions"><button class="button primary" type="submit">Confirm this time</button>${button("Decline", "declineRequest", id)}</div></form>` : ""}
      <p class="small">A real hospital from the public list, in a demo. Nobody there gets this request.</p>` };
  },
};

/* ---- Buttons ---- */
const show = (panel, id) => panel.open("provider", { id, version: (panel.shown = (panel.shown ?? 0) + 1) });
const actions = {
  tab: (panel, tab) => panel.go({ tab, simulatedAt: panel.network.clock() }),
  /** A figure opens the table that it counts: "visits status requested". */
  jump(panel, value) {
    const [tab, filter, choice] = value.split(" ");
    if (filter) panel.tables[tab] = freshTable({ filters: { [filter]: choice } });
    return actions.tab(panel, tab);
  },
  chartTable,
  count: (panel, count) => { panel.count = Number(count); return { ok: true }; },
  again: (panel) => { panel.seed += 1; panel.simulatedAt = panel.network.clock(); return { ok: true }; },

  openProvider: show,
  newProvider: (panel) => panel.open("form"),
  editProvider: (panel, id) => panel.open("form", { id }),
  visitsOf(panel, id) { panel.tables.visits = freshTable({ filters: { provider: id } }); return actions.tab(panel, "visits"); },
  saveProfile(panel, values) {
    const { id } = panel.sheet;
    return then(panel.network.do("saveProvider", { ...values, id: id ?? "" }), (made) => {
      if (made.secret) panel.open("secret", { id: made.id, secret: made.secret }); else show(panel, id);
      return { said: made.secret ? `${values.name} is added.` : "Changes saved." };
    });
  },
  askNewPassword: (panel, id) => panel.open("newPassword", { id }),
  newPassword: (panel, id) => then(panel.network.do("newPassword", { id }), ({ secret }) => panel.open("secret", { id, secret })),
  setStage(panel, value) {
    const [id, stage] = value.split(" ");
    const inside = panel.sheet?.name === "provider";
    return then(panel.network.do("setStage", { id, stage }), () => { if (inside) show(panel, id); else panel.close(); return { said: `${nameOf(panel, id)}: ${STAGES[stage].toLowerCase()}.` }; });
  },
  askPause: (panel, value) => panel.open("pause", { id: value.split(" ")[0] }),
  askChecks: (panel, value) => panel.open("checks", { id: value.split(" ")[0] }),
  finishChecks: (panel, { checks }) => { const { id } = panel.sheet; return then(panel.network.do("setStage", { id, stage: "verified", checks: checks ?? [] }), () => { show(panel, id); return { said: `${nameOf(panel, id)} is verified.` }; }); },
  askRemove: (panel, id) => panel.open("remove", { id }),
  remove(panel, id) { const name = nameOf(panel, id); return then(panel.network.do("removeProvider", { id }), () => { panel.close(); return { said: `${name} is removed.` }; }); },

  openPatient: (panel, id) => panel.open("patient", { id }),
  editPatient: (panel, id) => panel.open("editPatient", { id }),
  savePatient: (panel, values) => then(panel.network.do("savePatient", { ...values, id: panel.sheet.id }), () => { panel.close(); return { said: "Changes saved." }; }),

  openVisit: (panel, id) => panel.open("visit", { id }),
  askCancel: (panel, id) => panel.open("cancel", { id }),
  cancelVisit: (panel, values) => then(panel.network.do("cancelVisit", { ...values, id: panel.sheet.id }), () => { panel.close(); return { said: "Appointment cancelled. The time is free again." }; }),
  openCallback: (panel, id) => panel.open("callback", { id }),
  answerCallback: (panel, id) => then(panel.network.do("answerCallback", { id }), () => { panel.close(); return { said: "Marked as answered. The patient can see it now." }; }),
  openRequest: (panel, id) => panel.open("request", { id }),
  acceptRequest: (panel, { time }) => then(panel.network.do("answerRequest", { id: panel.sheet.id, answer: "booked", time }), () => { panel.close(); return { said: "Confirmed. The patient can see the time now." }; }),
  declineRequest: (panel, id) => then(panel.network.do("answerRequest", { id, answer: "declined" }), () => { panel.close(); return { said: "Declined. The patient can see it now." }; }),
};

startPanel("hq", { draw, signedOut, sheets, actions, state: { tab: "overview", asTable: {}, seed: 1, count: 12, simulatedAt: Math.floor(Date.now() / MINUTE) * MINUTE } });
