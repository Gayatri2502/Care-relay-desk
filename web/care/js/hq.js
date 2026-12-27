// Headquarters: makes, checks and controls every provider's profile, and watches the network.
// The server sends it no patient names, and no text of a note or a follow-up.
import { departmentName } from "../../shared/departments.js";
import { esc } from "../../shared/html.js";
import { longText } from "../../shared/time-zone.js";
import { MINUTE } from "../../shared/time.js";
import { STATUS } from "./care-views.js";
import { acceptance, penalty, simulate, usualDelay } from "./network/matching.js";
import { CHECKS, KINDS, NEXT, STAGES } from "./network/records.js";
import { COVER_MIN, figures } from "./network/figures.js";
import { signInForm } from "./sign-in.js";
import { button, placeText, profileForm, sr, startPanel, tag } from "./panel.js";

const TABS = { overview: "Overview", providers: "Providers", bookings: "Bookings", matching: "Matching", history: "History" };
const SAYS = { ...STATUS, requested: ["late", "Waiting for the provider"], accepted: ["good", "Accepted"], arrived: ["good", "Patient is there"], declined: ["off", "Provider said no"], expired: ["late", "Not answered"] };
const TONE = { applied: "late", checking: "late", verified: "good", live: "good", paused: "off" };
const DO = { checking: "Start checking", verified: "Finish checks", live: "Go live", paused: "Pause", applied: "Send back" };
const percent = (share) => (share === null ? "None yet" : `${Math.round(share * 100)}%`);

const draw = (panel) => `
  <nav class="side glass thick" aria-label="Sections">${Object.entries(TABS).map(([id, label]) => `<button type="button" data-do="tab" data-value="${id}" ${panel.tab === id ? 'aria-current="page"' : ""}>${label}</button>`).join("")}${button("Sign out", "signOut", "", "leave")}</nav>
  <div class="stack">${panel.notice ? `<p class="notice" role="alert">${esc(panel.notice)}</p>` : ""}${SCREENS[panel.tab](panel)}</div>`;

const signedOut = (panel) => `
  <section class="glass thick pane narrow stack">
    <h1 tabindex="-1">Headquarters sign-in</h1>
    ${panel.notice ? `<p class="notice" role="alert">${esc(panel.notice)}</p>` : ""}
    ${signInForm("signIn", panel.fill ?? {})}
    ${panel.network.demo.map((item) => `<div class="card stack"><p class="small">This is a demo with invented records, so its password is public.</p><div>${button("Fill in the demo account", "fillDemo", item.user)}</div></div>`).join("")}
    <p class="small">Patients and providers have their own sign-in. Their accounts don't work here.</p>
  </section>`;

const SCREENS = {
  overview(panel) {
    const { network } = panel;
    const now = figures(network.state, network.providers, network.clock());
    const tile = (label, value, note) => `<div class="glass thick tile"><p>${label}</p><p class="value num">${value}</p><p class="small">${note}</p></div>`;
    return `<h1 tabindex="-1">Overview</h1>
    <div class="tiles">
      ${tile("Bookings", now.bookings, `${now.waiting} waiting for an answer`)}
      ${tile("Average wait", now.wait === null ? "None yet" : longText(now.wait), "From the request to the time of the visit")}
      ${tile("Acceptance rate", percent(now.acceptance), "Share of requests that providers accept")}
      ${tile("Open follow-ups", now.tasks, `${now.lateTasks} late`)}
    </div>
    <div class="columns">
      <section class="glass thick pane stack"><h2>Needs you</h2><ul class="rows">${now.attention.map((item) => `<li class="card"><header><h3>${esc(item.provider.name)}</h3>${tag(TONE[item.provider.stage], STAGES[item.provider.stage])}</header><p>${esc(item.why)}</p><div class="actions">${button(`Open profile${sr(`of ${item.provider.name}`)}`, "openProvider", item.provider.id)}</div></li>`).join("") || '<li class="card">Nothing right now.</li>'}</ul></section>
      <div class="stack">
        <section class="glass thick pane stack"><h2>Areas without cover</h2><p class="small">Providers that take patients now, within a ${COVER_MIN} minute drive of each area. Drives are estimates.</p>
          <table class="num"><thead><tr><th scope="col">Area</th><th scope="col">All</th><th scope="col">General doctor</th></tr></thead><tbody>${now.areas.map((item) => `<tr><th scope="row">${item.name}</th><td>${item.all || tag("late", "None")}</td><td>${item.general || tag("late", "None")}</td></tr>`).join("")}</tbody></table></section>
        <section class="glass thick pane stack"><h2>Care without a provider</h2><p>${now.missing.length ? esc(now.missing.map(departmentName).join(", ")) : "Every type of care has a provider."}</p></section>
      </div></div>`;
  },

  providers(panel) {
    const { providers } = panel.network;
    const word = panel.word.trim().toLowerCase();
    const shown = providers.filter((item) => (!panel.stage || item.stage === panel.stage) && `${item.name} ${item.area} ${KINDS[item.kind]}`.toLowerCase().includes(word));
    return `<div class="pane-top"><h1 tabindex="-1">Providers</h1>${button("Add a provider", "newProvider", "", "button primary")}</div>
    <div class="segments glass thick" role="group" aria-label="Show one stage">${[["", "All"], ...Object.entries(STAGES)].map(([id, label]) => `<button type="button" id="stage-${id || "all"}" data-do="stage" data-value="${id}" aria-pressed="${panel.stage === id}">${label} <b class="num">${id ? providers.filter((item) => item.stage === id).length : providers.length}</b></button>`).join("")}</div>
    <div class="field"><label for="word">Search by name, area or type</label><input id="word" type="search" value="${esc(panel.word)}" data-input="search" autocomplete="off"></div>
    <ul class="rows two">${shown.map((item) => `<li class="glass thick provider" data-provider="${esc(item.id)}"><header><h2>${esc(item.name)}</h2>${tag(TONE[item.stage], STAGES[item.stage])}</header>
      <p>${KINDS[item.kind]}, ${esc(item.area || "no area yet")}. ${item.available ? "" : "Not taking patients right now."}</p>
      <p class="small num">Says yes: ${percent(acceptance(item))}. Usual delay: ${usualDelay(item)} min. ${placeText(item)}.</p>
      <div class="actions">${button(`Open profile${sr(`of ${item.name}`)}`, "openProvider", item.id)}</div></li>`).join("") || '<li class="card">No provider fits.</li>'}</ul>`;
  },

  bookings(panel) {
    const { network } = panel;
    const all = network.state.bookings.filter((item) => !panel.status || item.status === panel.status).sort((a, b) => b.askedAt - a.askedAt);
    return `<h1 tabindex="-1">Bookings</h1>
    <div class="field"><label for="status">Show</label><select id="status" data-change="status"><option value="">All bookings</option>${Object.entries(SAYS).map(([id, [, label]]) => `<option value="${id}" ${panel.status === id ? "selected" : ""}>${label}</option>`).join("")}</select></div>
    <section class="glass thick pane"><div class="scroll" tabindex="0" role="region" aria-label="Bookings"><table class="num"><thead><tr><th scope="col">Visit</th><th scope="col">Patient</th><th scope="col">Provider</th><th scope="col">Care</th><th scope="col">Status</th></tr></thead>
      <tbody>${all.map((item) => `<tr data-booking="${esc(item.id)}"><td>${esc(panel.when(item.slotStart))}</td><td>${esc(network.patient(item.patientId)?.name ?? "Removed")}</td><td>${esc(network.provider(item.providerId)?.name ?? item.providerName ?? "Removed")}</td><td>${esc(departmentName(item.service))}</td><td>${tag(...SAYS[item.status])}</td></tr>`).join("") || '<tr><td colspan="5">No bookings here.</td></tr>'}</tbody></table></div></section>`;
  },

  matching(panel) {
    const { network } = panel;
    const result = simulate({ providers: network.providers, bookings: network.state.bookings, now: panel.simulatedAt, zone: network.zone, centre: network.centre, count: panel.count, seed: panel.seed });
    const { nearest, group } = result?.summary ?? {};
    const line = (label, read) => `<tr><th scope="row">${label}</th><td>${read(nearest)}</td><td>${read(group)}</td></tr>`;
    const time = (value) => (value === null ? "None" : longText(value));
    return `<h1 tabindex="-1">Matching</h1>
    <section class="glass thick pane stack"><h2>How a patient finds a provider</h2><ol class="rules">
      <li>Keep live providers that take patients, offer the care and are inside the search circle.</li>
      <li>Find the first free time that the patient can reach, with 5 minutes to check in.</li>
      <li>Add the provider's usual delay: the average of the last five visits.</li>
      <li>Put the soonest first. A provider that often says no or runs late moves down by up to 15 minutes, and the patient sees why.</li>
      <li>If the provider says no, or doesn't answer in 10 minutes, offer the next best one and ask the patient again.</li></ol>
      <p class="small">These are fixed rules, not AI. No provider can pay for a better place.</p></section>
    <section class="glass thick pane stack"><h2>One by one, or as a group?</h2><p>${panel.count} invented patients ask at the same moment. Left: each one gets the nearest provider with a time. Right: we look at all of them together and find the lowest total wait.</p>
      ${result ? `<table class="num compare"><thead><tr><th scope="col"><span class="sr">Result</span></th><th scope="col">Nearest first</th><th scope="col">As a group</th></tr></thead><tbody>
        ${line("Patients with a visit", (item) => `${item.placed} of ${panel.count}`)}${line("Average wait", (item) => time(item.average))}${line("Longest wait", (item) => time(item.longest))}</tbody></table>
        <p><b>${verdict(nearest, group)}</b></p>` : "<p>No provider takes patients right now, so there is nothing to compare.</p>"}
      <div class="actions">${button("Try other patients", "again", "", "button primary")}<div class="field inline"><label for="count">Patients</label><select id="count" data-change="count">${[6, 12, 24].map((n) => `<option ${n === panel.count ? "selected" : ""}>${n}</option>`).join("")}</select></div></div>
      <p class="small">A simulation with invented patients and estimated drives. It is not a promise for real life. Patients in the demo are matched one at a time.</p></section>`;
  },

  history: (panel) => `<h1 tabindex="-1">History</h1><section class="glass thick pane"><ol class="log">${panel.network.state.log.toReversed().map((item) => `<li><time class="num small">${esc(panel.when(item.at))}</time><p><b>${esc(item.who)}</b> ${esc(item.text)}</p></li>`).join("")}</ol></section>`,
};

function verdict(nearest, group) {
  if (group.placed > nearest.placed) return `The group method gives ${group.placed - nearest.placed} more ${group.placed - nearest.placed === 1 ? "patient" : "patients"} a visit.`;
  if (group.average === null) return "Nobody could get a visit.";
  const saved = nearest.average - group.average;
  return saved > 0 ? `The group method saves ${longText(saved)} for each patient, on average.` : "Both methods give the same average wait this time.";
}

const sheets = {
  provider(panel, { id }) {
    const { network } = panel;
    const item = network.provider(id);
    if (!item) return { title: "This profile is gone", html: "<p>It was removed.</p>" };
    const extra = penalty(item);
    const bookings = network.bookingsOf("providerId", id);
    return { title: item.name, html: `<p>${tag(TONE[item.stage], STAGES[item.stage])} ${KINDS[item.kind]}, ${esc(item.area || "no area yet")}</p>
      <dl class="card facts num"><dt>Care</dt><dd>${esc(item.services.map(departmentName).join(", "))}</dd><dt>Open</dt><dd>${item.opens === item.closes ? "All day" : `${item.opens} to ${item.closes}`}</dd><dt>Fee</dt><dd>₹${item.fee}</dd><dt>Place</dt><dd>${placeText(item)}</dd>
        <dt>Bookings</dt><dd>${bookings.length}</dd><dt>Says yes</dt><dd>${percent(acceptance(item))}</dd><dt>Usual delay</dt><dd>${usualDelay(item)} min</dd>${extra.minutes ? `<dt>Placed lower by</dt><dd>${extra.minutes} min: ${esc(extra.why)}</dd>` : ""}</dl>
      <div class="actions">${NEXT[item.stage].map((stage, i) => button(DO[stage] === "Start checking" && item.stage !== "applied" ? "Check again" : DO[stage], stage === "verified" ? "askChecks" : "setStage", `${id} ${stage}`, i ? "button" : "button primary")).join("")}</div>
      <div class="actions">${button("Change profile", "editProvider", id)}${button("Remove", "askRemove", id)}</div>
      <section class="card stack"><h3>Its sign-in</h3><p class="small">Sign-in name: <b>${esc(item.account.user ?? "None yet")}</b>. ${item.account.temporary ? "It has not chosen its own password yet." : "You can't see its password or open its panel."}</p><div>${button("Give a new password", "askNewPassword", id)}</div></section>` };
  },
  secret: (panel, { id, secret }) => ({ title: "Give this to the provider", html: `<p>${esc(panel.network.provider(id)?.name ?? "The provider")} signs in on the provider side with this. We show the password only once.</p>
    <dl class="card facts"><dt>Sign-in name</dt><dd data-user>${esc(secret.user)}</dd><dt>First password</dt><dd data-password>${esc(secret.password)}</dd></dl>
    <p class="small">The provider must choose its own password the first time. After that, nobody at headquarters knows it.</p>
    <div class="actions">${button("I have noted it", "openProvider", id, "button primary")}</div>` }),
  newPassword: (panel, { id }) => ({ title: "Give a new password?", html: `<p>${esc(panel.network.provider(id)?.name ?? "The provider")} is signed out everywhere, and its old password stops working.</p><div class="actions">${button("Yes, make a new one", "newPassword", id, "button primary")}${button("Go back", "openProvider", id)}</div>` }),
  checks: (panel, { id }) => ({ title: `Check ${panel.network.provider(id)?.name ?? "this profile"}`, html: `<p>Tick each one after you check it.</p><form class="stack" data-form="finishChecks" novalidate><fieldset class="ticks one"><legend class="sr">Checks</legend>${Object.entries(CHECKS).map(([name, label]) => `<label><input type="checkbox" name="checks" value="${name}"> ${label}</label>`).join("")}</fieldset>
    <div class="actions"><button class="button primary" type="submit">Mark as verified</button></div><p class="small">In this demo nothing is checked with a real register.</p></form>` }),
  form: (panel, { id }) => ({ title: id ? "Change the profile" : "Add a provider", html: profileForm(id ? panel.network.provider(id) : null, { place: true }) }),
  remove: (panel, { id }) => ({ title: `Remove ${panel.network.provider(id)?.name ?? "this profile"}?`, html: `<p>Patients can't find it any more. Its past visits stay in the figures. You can't undo this.</p><div class="actions">${button("Yes, remove it", "remove", id, "button danger")}${button("Keep it", "openProvider", id)}</div>` }),
};

const then = async (work, next) => { const result = await work; if (result.ok) next(result); return result; };
const show = (panel, id) => panel.open("provider", { id, version: (panel.shown = (panel.shown ?? 0) + 1) });
const actions = {
  tab: (panel, tab) => panel.go({ tab, simulatedAt: panel.network.clock() }),
  stage: (panel, stage = "") => { panel.stage = stage; return { ok: true }; },
  search: (panel, word) => { panel.word = word; return { ok: true }; },
  status: (panel, status) => { panel.status = status; return { ok: true }; },
  count: (panel, count) => { panel.count = Number(count); return { ok: true }; },
  again: (panel) => { panel.seed += 1; panel.simulatedAt = panel.network.clock(); return { ok: true }; },
  openProvider: show,
  newProvider: (panel) => panel.open("form"),
  editProvider: (panel, id) => panel.open("form", { id }),
  async saveProfile(panel, values) {
    const { id } = panel.sheet;
    return then(panel.network.do("saveProvider", { ...values, id: id ?? "" }), (made) => (made.secret ? panel.open("secret", { id: made.id, secret: made.secret }) : show(panel, id)));
  },
  askNewPassword: (panel, id) => panel.open("newPassword", { id }),
  newPassword: (panel, id) => then(panel.network.do("newPassword", { id }), ({ secret }) => panel.open("secret", { id, secret })),
  setStage: (panel, value) => { const [id, stage] = value.split(" "); return then(panel.network.do("setStage", { id, stage }), () => show(panel, id)); },
  askChecks: (panel, value) => panel.open("checks", { id: value.split(" ")[0] }),
  finishChecks: (panel, { checks }) => { const { id } = panel.sheet; return then(panel.network.do("setStage", { id, stage: "verified", checks: checks ?? [] }), () => show(panel, id)); },
  askRemove: (panel, id) => panel.open("remove", { id }),
  remove: (panel, id) => then(panel.network.do("removeProvider", { id }), panel.close),
};

startPanel("hq", { draw, signedOut, sheets, actions, state: { tab: "overview", stage: "", status: "", word: "", seed: 1, count: 12, simulatedAt: Math.floor(Date.now() / MINUTE) * MINUTE } });
