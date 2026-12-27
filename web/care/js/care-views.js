// The Book tab's screens and pop-ups, as text. All rules live in care-visit.js and network/.
import { DEPARTMENTS, departmentName } from "../../shared/departments.js";
import { esc } from "../../shared/html.js";
import { input, select } from "../../shared/sheet.js";
import { longText } from "../../shared/time-zone.js";
import { MINUTE } from "../../shared/time.js";
import { CHECK_IN_MIN } from "./reachability.js";
import { ACTIVE, EXCLUDED } from "./network/matching.js";
import { KINDS } from "./network/records.js";
import { demoList, newAccountFields, passwordForm, signInForm } from "./sign-in.js";

const button = (label, action, { value = "", kind = "button" } = {}) =>
  `<button class="${kind}" type="button" data-do="care.${action}"${value === "" ? "" : ` data-value="${esc(value)}"`}>${label}</button>`;
const kmText = (km) => (km < 1 ? "less than 1 km" : `${km.toFixed(1)} km`);
const need = (id) => departmentName(id);
export const STATUS = {
  requested: ["late", "Waiting for a yes"], accepted: ["good", "Booked"], arrived: ["good", "You are checked in"], completed: ["off", "Finished"],
  missed: ["off", "Missed"], declined: ["late", "They said no"], expired: ["late", "No answer in time"], cancelled: ["off", "Cancelled"],
};

const PERSON = '<svg class="line" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.4" r="3.8"/><path d="M4.8 20c.9-3.7 3.7-5.6 7.2-5.6s6.3 1.9 7.2 5.6"/></svg>';
const PLACE = '<svg class="line" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21.200s6.8-6 6.8-11.400a6.8 6.8 0 0 0-13.6 0c0 5.4 6.8 11.4 6.8 11.400Z"/><circle cx="12" cy="9.8" r="2.5"/></svg>';

const notice = (care) => (care.notice ? `<p class="notice" role="alert">${esc(care.notice)}</p>` : "");

/** Who and where, always in view, and each opens its own pop-up. */
const plan = (care) => `
  <div class="plan">
    <button type="button" data-do="care.choosePerson">${PERSON}<span><span class="small">${care.patient ? "Signed in as" : "Your account"}</span><b>${esc(care.patient?.name ?? "Sign in or register")}</b></span></button>
    <button type="button" data-do="care.choosePlace">${PLACE}<span><span class="small">${care.following ? "Following you" : "Starting from"}</span><b>${esc(care.place.label)}</b></span></button>
  </div>`;

const services = (care) => select({ name: "service", label: "What do you need?", value: care.service, options: DEPARTMENTS.map(({ id, name }) => [id, name]), more: 'data-change="care.chooseService"' });

const SCREENS = {
  start: (care) => {
    const open = care.visits.filter((item) => ACTIVE.includes(item.status)).length;
    return `
    <h1 tabindex="-1">See a doctor sooner</h1>
    <p class="lead">We compare travel, open times and usual delays, so you get the earliest visit you can reach.</p>
    ${notice(care)}
    ${plan(care)}
    ${care.place.source === "live" ? "" : button(care.finding ? "Finding you…" : "Use my live location", "useLiveLocation", { kind: "button wide" })}
    ${services(care)}
    ${button("Find the soonest visit", "find", { kind: "button primary wide" })}
    ${care.visits.length ? `<div>${button(open ? `Your visits (${open} open)` : "Your visits", "showVisits", { kind: "text-button" })}</div>` : ""}
    <form class="ask-box" data-ask>
      <h2><label for="ask-text">Or ask us in your own words</label></h2>
      <div class="ask-row"><input id="ask-text" name="text" autocomplete="off" maxlength="300" placeholder="Type your question"><button class="button" type="submit">Ask</button></div>
      <div class="chips">${["Who can see my child soonest?", "Which clinic can see me in time?"].map((text) => `<button type="button" data-question>${text}</button>`).join("")}</div>
    </form>`;
  },

  matches: (care) => {
    const { matches, excluded } = care.search();
    const [best, ...others] = matches;
    const what = need(care.service).toLowerCase();
    const near = excluded.filter((item) => ["paused", "full"].includes(item.reason)).sort((a, b) => a.km - b.km);
    const top = `${notice(care)}${plan(care)}${services(care)}`;
    if (!best) {
      return `<h1 tabindex="-1">Nobody can see you yet</h1>
        <p class="lead">No provider within ${care.radiusKm} km offers ${esc(what)} at a time you can reach in the next 36 hours. If you feel worse, dial 112.</p>${top}
        ${care.radiusKm < 50 ? button("Look up to 50 km away", "lookFurther", { kind: "button primary wide" }) : ""}
        ${notNow(near)}`;
    }
    return `
    <h1 tabindex="-1">${esc(best.provider.name)} can see you soonest</h1>
    ${top}
    <section class="card best" aria-label="Your soonest visit">
      <div><p>You would be seen at about</p><p class="big num ${care.when(best.seenAt).length > 5 ? "long" : ""}">${esc(care.when(best.seenAt))}</p></div>
      ${sums(care, best)}
      <p>${esc(care.whyFirst(matches))}</p>
      ${button(`Ask for ${esc(care.when(best.slotStart))}`, "chooseTime", { value: `${best.provider.id} ${best.slotStart}`, kind: "button primary wide" })}
      <div>${button(`Other times<span class="sr"> at ${esc(best.provider.name)}</span>`, "otherTimes", { value: best.provider.id, kind: "text-button" })}</div>
    </section>
    ${others.length ? `<section class="stack" style="gap:10px" aria-labelledby="others"><h2 id="others">Others, soonest first</h2><ul class="rows">${others.map((item) => row(care, item)).join("")}</ul></section>` : ""}
    ${notNow(near)}
    <p class="small">All providers here are invented. Drive times are estimates from the distance, with no traffic. Nobody can pay for a better place.</p>`;
  },

  visits: (care) => {
    const newest = care.network.booking(care.newest);
    const title = newest?.status === "requested" ? "Your request is waiting" : newest?.status === "accepted" ? "Your visit is booked" : "Your visits";
    return `
    <h1 tabindex="-1">${title}</h1>
    ${newest?.status === "requested" ? `<p class="lead">It is booked only when they say yes. They have until ${esc(care.when(newest.answerBy))} to answer.</p>` : ""}
    ${notice(care)}
    <ul class="rows">${care.visits.map((item) => visit(care, item)).join("") || '<li class="card">No visits yet.</li>'}</ul>
    ${button("Find another visit", "start", { kind: "button wide" })}`;
  },
};

/** The arithmetic behind "seen at", so nobody has to trust it blindly. */
const sums = (care, item) => `
  <dl class="facts num"><dt>Drive, about ${kmText(item.km)}</dt><dd>${longText(item.travelMin)}</dd>
    <dt>Ready after check-in</dt><dd>${esc(care.when(item.readyAt))}</dd>
    <dt>First free time</dt><dd>${esc(care.when(item.slotStart))}</dd>
    <dt>Usual delay there</dt><dd>${item.delayMin ? `${item.delayMin} min` : "None"}</dd>
    <dt>Fee, paid there</dt><dd>₹${item.provider.fee}</dd></dl>`;

const row = (care, item) => `
  <li class="card" data-provider="${esc(item.provider.id)}">
    <header><h3>${esc(item.provider.name)}</h3><span class="time num">${esc(care.when(item.seenAt))}</span></header>
    <p>${esc(KINDS[item.provider.kind])}, ${esc(item.provider.area)}. ${longText(item.travelMin)} drive, ₹${item.provider.fee}.</p>
    ${item.penalty.minutes ? `<p class="small">Placed ${item.penalty.minutes} min lower: it ${esc(item.penalty.why)}.</p>` : ""}
    <div class="actions">${button(`Ask for ${esc(care.when(item.slotStart))}<span class="sr"> at ${esc(item.provider.name)}</span>`, "chooseTime", { value: `${item.provider.id} ${item.slotStart}` })}
      ${button(`Other times<span class="sr"> at ${esc(item.provider.name)}</span>`, "otherTimes", { value: item.provider.id, kind: "text-button" })}</div>
  </li>`;

const notNow = (items) => (items.length ? `<details class="card"><summary>Not possible right now (${items.length})</summary><ul class="plain">${items.map((item) => `<li><b>${esc(item.provider.name)}</b>, ${kmText(item.km)}. ${EXCLUDED[item.reason]}</li>`).join("")}</ul></details>` : "");

function visit(care, item) {
  const provider = care.network.provider(item.providerId);
  const name = provider?.name ?? item.providerName ?? "A provider that left";
  const [tone, says] = STATUS[item.status];
  const leave = item.slotStart - (item.travelMin + CHECK_IN_MIN) * MINUTE;
  const sr = `<span class="sr"> at ${esc(name)}</span>`;
  return `<li class="card" data-care-visit="${esc(item.id)}">
    <header><h3>${esc(name)}</h3><span class="tag ${tone}">${says}</span></header>
    <p class="num">${esc(care.when(item.slotStart))}. ${esc(need(item.service))}.</p>
    ${item.status === "accepted" ? `<p class="num"><b>Leave by ${esc(care.when(leave))}.</b> ${provider ? `${esc(provider.area)}.` : ""}</p>` : ""}
    ${item.status === "declined" && item.reason ? `<p>They wrote: ${esc(item.reason)}</p>` : ""}
    ${["requested", "accepted"].includes(item.status) ? `<div class="actions">${button(`Change time${sr}`, "askMove", { value: item.id })}${button(`Cancel${sr}`, "askCancel", { value: item.id })}</div>` : ""}
    ${["declined", "expired"].includes(item.status) ? `<div class="actions">${button("Find the next best", "nextBest", { value: item.id, kind: "button primary" })}</div>` : ""}
  </li>`;
}

/** Before the server's first answer there is nothing to compare, and "nobody can see you" would be false. */
const notReady = ({ network }) => (network.problem
  ? `<h1 tabindex="-1">We can't show providers right now</h1><p class="lead">${esc(network.problem)}</p>${button("Try again", "tryAgain", { kind: "button primary wide" })}`
  : '<h1 tabindex="-1">See a doctor sooner</h1><p class="lead">Getting the providers. One moment.</p>');

export const careView = (care) => `<div class="stack">${care.network.ready ? SCREENS[care.step](care) : notReady(care)}</div>`;

/* ---- Pop-ups ---- */
const times = (care, provider, slots, action) => (slots.length
  ? `<div class="times num">${slots.map((at) => button(esc(care.when(at)), action, { value: action === "moveVisit" ? at : `${provider.id} ${at}`, kind: "button" })).join("")}</div>`
  : "<p>No free times in the next 36 hours.</p>");

const SHEETS = {
  signIn: (care, { fill }) => ({
    title: "Sign in",
    html: `${signInForm("care.signIn", fill)}
      <div>${button("Register", "register", { kind: "text-button" })}</div>
      ${care.network.demo.length ? `<details class="card" ${fill ? "" : "open"}><summary>Try it with a demo account</summary><p class="small">Choose one to fill in the form. These passwords are public, and the accounts hold invented records only.</p>${demoList(care.network.demo, "care.fillDemo")}</details>` : ""}`,
  }),

  me: (care) => ({
    title: care.patient?.name ?? "Signed out",
    html: care.patient ? `<p>You are signed in as ${esc(care.network.session.user)}. We sign you out after 30 minutes without use.</p>
      <div class="actions">${button("Sign out", "signOut", { kind: "button primary" })}${button("Change my profile", "editProfile")}${button("Change password", "askPassword", { kind: "text-button" })}</div>` : "<p>You are signed out.</p>",
  }),

  password: () => ({ title: "Change your password", html: passwordForm("care.changePassword") }),

  profile: (care, { id }) => {
    const item = care.network.patient(id) ?? {};
    return {
      title: id ? "Change the profile" : "Register",
      html: `<form class="stack" data-form="care.saveProfile" novalidate>
        ${input({ name: "name", label: "Name", value: item.name, hint: "Any name works. Please don't use a real patient's.", more: 'maxlength="60"' })}
        <div class="filters">${input({ name: "age", label: "Age", value: item.age, more: 'inputmode="numeric" maxlength="3"' })}${input({ name: "language", label: "Language", value: item.language, more: 'maxlength="30"' })}</div>
        ${input({ name: "phone", label: "Phone, if you like", value: item.phone, type: "tel", more: 'maxlength="20"' })}
        ${select({ name: "prefer", label: "If two are equal, I prefer", value: item.prefer, options: [["", "No preference"], ...Object.entries(KINDS)] })}
        ${id ? "" : newAccountFields}
        <div class="actions"><button class="button primary" type="submit">${id ? "Save" : "Register"}</button></div>
        <p class="small">Our server checks your profile and gives it back encrypted, and this browser keeps it. Please use invented details only.</p></form>`,
    };
  },

  place: (care) => ({
    title: "Where are you starting from?",
    html: `${button(care.finding ? "Finding you…" : "Use my live location", "useLiveLocation", { kind: "button primary wide" })}
      ${care.place.source === "live" ? `<p>${care.following ? "We follow you while this page is open." : "We used your place once."} ${button(care.following ? "Stop following" : "Keep following me", "follow", { value: care.following ? "" : "on", kind: "text-button inline" })}</p>` : ""}
      <p class="small">Your browser asks you first. We round your place to about 100 metres and keep it in this tab. The assistant and the providers never get it. The map service sees which part of the map you look at.</p>
      <form class="stack" data-form="care.usePin" novalidate>${input({ name: "pin", label: "Or an Indian PIN code", value: care.place.source === "pin" ? care.place.label.slice(-6) : "", more: 'inputmode="numeric" maxlength="7"' })}
        <div class="actions"><button class="button" type="submit">Use this PIN code</button>${button("Use the demo's centre", "useDemoPlace", { kind: "text-button" })}</div></form>`,
  }),

  far: (care) => ({
    title: "Our demo network is far from you",
    html: `<p>The invented providers are around ${esc(care.network.centre.label)}. You can move all of them to your area, so the demo works where you are.</p>
      <p class="small">Our server gets your place to about one kilometre for this, and does not keep it. Open visits in this demo end when the network moves.</p>
      <div class="actions">${button("Move them around me", "bringNetwork", { kind: "button primary" })}${button("Use the demo's place", "useDemoPlace")}</div>`,
  }),

  times: (care, { id }) => {
    const item = care.search().matches.find((one) => one.provider.id === id);
    if (!item) return { title: "No longer possible", html: "<p>This provider cannot see you any more. Please choose another.</p>" };
    return { title: `Times at ${item.provider.name}`, html: `<p>You can reach all of these. The usual delay there is ${item.delayMin} min.</p>${times(care, item.provider, care.network.timesOf(id, { from: item.readyAt }), "chooseTime")}` };
  },

  confirm: (care, { id, slotStart, again }) => {
    const item = care.search().matches.find((one) => one.provider.id === id);
    if (!item) return { title: "No longer possible", html: "<p>This provider cannot see you any more. Please choose another.</p>" };
    const { provider } = item;
    return {
      title: again ? "The next best visit" : "Ask for this visit?",
      html: `<dl class="card facts num"><dt>With</dt><dd>${esc(provider.name)}</dd><dt>Where</dt><dd>${esc(provider.area)}, ${kmText(item.km)}</dd><dt>When</dt><dd>${esc(care.when(slotStart))}</dd>
        <dt>Leave by</dt><dd>${esc(care.when(slotStart - (item.travelMin + CHECK_IN_MIN) * MINUTE))}</dd><dt>For</dt><dd>${esc(care.patient.name)}</dd><dt>Care</dt><dd>${esc(need(care.service))}</dd><dt>Fee, paid there</dt><dd>₹${provider.fee}</dd></dl>
      <p>They see your name, age and language, your phone number if you gave one, and that you need this care. They don't see where you are. It is booked only when they say yes.</p>
      <div class="actions">${button("Send the request", "sendRequest", { kind: "button primary" })}${button("Not now", "closeSheet")}</div>
      <p class="small">This is a demo. No real provider gets it.</p>`,
    };
  },

  cancel: (care, { id }) => {
    const item = care.network.booking(id);
    return { title: "Cancel this visit?", html: `<p>${esc(care.network.provider(item.providerId)?.name ?? "The provider")}, ${esc(care.when(item.slotStart))}. Someone else can then have this time.</p>
      <div class="actions">${button("Yes, cancel it", "cancelVisit", { value: id, kind: "button danger" })}${button("Keep it", "closeSheet")}</div>` };
  },

  move: (care, { id }) => {
    const item = care.network.booking(id);
    const provider = care.network.provider(item.providerId);
    const from = care.now + (item.travelMin + CHECK_IN_MIN) * MINUTE;
    return { title: "Choose a new time", html: `<p>You have ${esc(care.when(item.slotStart))}. ${esc(provider?.name ?? "The provider")} must say yes to the new time, and your old time is given up.</p>${provider ? times(care, provider, care.network.timesOf(provider.id, { from }), "moveVisit") : ""}` };
  },
};

/** The open pop-up for sheet.js, or null. */
export function careSheet(care) {
  if (!care.sheet) return null;
  const { name, key, problem, field } = care.sheet;
  return { key: `${key}${name === "place" ? ` ${care.finding} ${care.following}` : ""}`, problem, field, ...SHEETS[name](care, care.sheet) };
}
