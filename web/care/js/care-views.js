// The Book and My visits tabs' screens and pop-ups, as text. All rules live in care-visit.js and network/.
import { DEPARTMENTS, departmentName, isDepartment } from "../../shared/departments.js";
import { esc, loadingRows } from "../../shared/html.js";
import { input, select } from "../../shared/sheet.js";
import { dayIn, longText } from "../../shared/time-zone.js";
import { MINUTE } from "../../shared/time.js";
import { CHECK_IN_MIN } from "./reachability.js";
import { BOOK_DAYS, EXCLUDED, minuteOfDay, usualDelay } from "./network/matching.js";
import { KINDS } from "./network/records.js";
import { demoCode, demoPatients, newAccountFields, openDemoForm, passwordForm, personFields, signInForm } from "./sign-in.js";
import { statusTag, timeline } from "./visit-parts.js";

const button = (label, action, { value = "", kind = "button", more = "" } = {}) =>
  `<button class="${kind}" type="button" data-do="care.${action}"${value === "" ? "" : ` data-value="${esc(value)}"`} ${more}>${label}</button>`;
const sr = (text) => `<span class="sr"> ${esc(text)}</span>`;
const kmText = (km) => (km < 1 ? "under 1 km" : `${km.toFixed(1)} km`);
/** For the start of a line. */
const first = (text) => esc(text[0].toUpperCase() + text.slice(1));
export const PLACE = '<svg class="line" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21.200s6.8-6 6.8-11.400a6.8 6.8 0 0 0-13.6 0c0 5.4 6.8 11.4 6.8 11.400Z"/><circle cx="12" cy="9.8" r="2.5"/></svg>';

const title = (care, text) => `
  <div class="title-row"><h1 tabindex="-1">${text}</h1>${care.patient ? button(`${esc(care.patient.name)}${sr("Open your account")}`, "account", { kind: "text-button inline" }) : ""}</div>`;

/* ---- Book ---- */
/** The next visit, always in view, with the time to leave. */
function nextVisit(care) {
  const item = care.upcoming.find((one) => !care.isBroken(one.id));
  if (!item) return "";
  return `<section class="card next-visit" aria-label="Your next visit"><div><p class="small">Your next visit</p>
    <p><b>${first(care.when(item.slotStart))}</b> at ${esc(care.network.providerName(item))}</p>
    <p class="small num">${item.status === "accepted" ? `Leave by ${esc(care.when(care.leaveBy(item)))}` : statusTag(item.status)}</p></div>
    ${button("My visits", "showVisits", { kind: "button mini" })}</section>`;
}

/** Something broke at the hospital. A new time waits for this patient's own yes, or somebody will call. */
const BROKE = { machine: (name) => `the ${name} is out of use`, room: (name) => `${name} is closed`, doctor: (name) => `${name} is away` };
export const offers = (care) => care.offers.map((item) => {
  const what = departmentName(item.service);
  // The second time, it is the new place that broke down.
  const why = item.broke.again ? `Now the scanner of ${esc(item.broke.again)} is out of use too.` : `At ${esc(item.by)}, ${esc(BROKE[item.broke.kind](item.broke.name))}.`;
  if (item.status === "called") {
    return `<section class="card stack tight broken" aria-label="About your visit"><h2>${esc(item.by)} spoke to you</h2>
      <p>${why} For your visit (${esc(what)}, ${esc(care.when(item.from))}), please do what you agreed on the phone.</p></section>`;
  }
  if (!item.open) {
    return `<section class="card stack tight broken" aria-label="About your visit"><h2>${esc(item.by)} will call you</h2>
      <p>${why} Your visit (${esc(what)}, ${esc(care.when(item.from))}) can't happen as planned. Please don't go there before you have spoken to them.</p></section>`;
  }
  return `<section class="card stack tight broken" aria-label="Your visit needs a new time"><h2>Your visit needs a new time</h2>
    <p>${why} So your visit (${esc(what)}, <s class="num">${esc(care.when(item.from))}</s>) can't happen there. We found this for you:</p>
    <p class="num"><b class="time">${first(care.when(item.slotStart))}</b><br><b>${esc(item.place.name)}</b>, ${esc(item.place.area)}${item.doctorName && item.doctorName !== item.place.name ? `, with ${esc(item.doctorName)}` : ""}<br><span class="small">${longText(item.travelMin)} drive. Fee ₹${esc(item.place.fee)}, paid there.${item.place.kind === "centre" ? " An independent scan centre." : ""}</span></p>
    <p class="small num">${item.place.kind === "centre" ? "Kept for you until" : "Please answer by"} ${esc(care.when(item.keptUntil))}. Nothing moves without your yes.</p>
    <div class="actions">${button("Yes, move my visit", "acceptOffer", { value: item.bookingId, kind: "button primary" })}${button("No, please call me", "refuseOffer", { value: item.bookingId })}</div></section>`;
}).join("");

const find = (care) => `
  ${title(care, "Book a doctor")}
  ${offers(care)}
  ${nextVisit(care)}
  <div class="pair">
    ${select({ name: "service", label: "Type of care", value: care.service, options: DEPARTMENTS.map(({ id, name }) => [id, name]), more: 'data-change="care.chooseService"' })}
    ${select({ name: "kind", label: "Where", value: care.kind, options: [["", "Anywhere"], ...Object.entries(KINDS)], more: 'data-change="care.chooseKind"' })}
  </div>
  <div class="ticks one"><label><input type="checkbox" id="f-step-free" data-change="care.toggleStepFree" ${care.stepFree ? "checked" : ""}> Only places with a step-free entrance</label></div>
  <div class="field"><label class="sr" for="f-words">Search by hospital, clinic, doctor or street</label>
    <input id="f-words" type="search" autocomplete="off" maxlength="60" placeholder="Hospital, clinic, doctor or street" value="${esc(care.words)}" data-input="care.searchFor"></div>
  <p class="near small">${PLACE}<span>From <b>${esc(care.place.label)}</b></span> ${button(`Change${sr("where you start from")}`, "choosePlace", { kind: "text-button inline" })}</p>
  <div id="care-rows" class="stack tight">${careRows(care)}</div>
  <form class="ask-box" data-ask>
    <h2><label for="ask-text">Or ask us in your own words</label></h2>
    <div class="ask-row"><input id="ask-text" name="text" autocomplete="off" maxlength="300" placeholder="Type your question"><button class="button" type="submit">Ask</button></div>
    <div class="chips">${["Who can see my child soonest?", "Which clinic can see me in time?"].map((text) => `<button type="button" data-question>${text}</button>`).join("")}</div>
  </form>
  <p class="small">All providers are invented. ${care.byRoad ? "Drives follow the actual roads, with no traffic." : "Drive times are estimates from the distance, with no traffic."} Nobody can pay for a better place in this list.</p>`;

/** Back to where the signed-in patient is, or to the middle of the demo. */
const ownPlace = (care, words = "Use the demo's place") => button(care.ownPlace.source === "home" ? `Back to ${esc(care.ownPlace.label)}` : words, "useDemoPlace");

/** The part that changes while someone types in the search field. */
export function careRows(care) {
  if (care.farAway) {
    return `<div class="card stack tight"><p>The demo's providers are far from ${esc(care.place.label)}.</p><div class="actions">${button("Move them around me", "bringNetwork", { kind: "button primary" })}${ownPlace(care)}</div></div>`;
  }
  const { soon, later, no } = care.list();
  const filtered = care.kind || care.words.trim() || care.stepFree;
  const what = departmentName(care.service).toLowerCase();
  const count = soon.length + later.length;
  if (!count) {
    return `<div class="card stack tight"><p role="status"><b>${filtered ? "Nothing matches your search" : `Nobody offers ${esc(what)} here right now`}</b></p>
      <p class="small">${filtered ? care.stepFree ? "Few profiles say that the entrance is step-free." : "Please try another name or another kind of place." : `We looked up to ${care.radiusKm} km away and ${BOOK_DAYS} days ahead.`} If you feel worse, dial 112.</p>
      <div class="actions">${filtered ? button("Show everyone", "showEveryone", { kind: "button primary" }) : care.radiusKm < 50 ? button("Look up to 50 km away", "lookFurther", { kind: "button primary" }) : ""}</div></div>${notNow(no)}`;
  }
  const [best] = care.search().matches;
  return `
    <h2 role="status">${count === 1 ? "1 place" : `${count} places`}, soonest first</h2>
    <ul class="rows">${soon.map((item) => row(care, item, item === best)).join("")}${later.map((item) => row(care, item, false)).join("")}</ul>
    ${notNow(no)}`;
}

const row = (care, item, soonest) => {
  const { provider } = item;
  const [day, at = day] = care.when(item.slotStart).split(", ");
  return `
  <li class="card offer" data-provider="${esc(provider.id)}">
    <div><h3>${esc(provider.name)}</h3>
      <p class="small">${esc(KINDS[provider.kind])}, ${esc(provider.area)}</p>
      <p class="small num">${first(kmText(item.km))}, ${longText(item.travelMin)} drive. ₹${provider.fee}.${item.delayMin ? ` Usual delay ${item.delayMin} min.` : ""}${provider.stepFree ? " Step-free entrance." : ""}</p>
      ${soonest ? `<p class="small why">${esc(care.whyFirst(care.search().matches))}</p>` : item.penalty?.minutes ? `<p class="small">Placed ${item.penalty.minutes} min lower: it ${esc(item.penalty.why)}.</p>` : ""}</div>
    <div class="offer-end"><p class="num"><span class="small">${at === day ? "Today" : first(day)}</span><b class="time">${esc(at)}</b></p>
      ${button(`Book${sr(`at ${provider.name}`)}`, "chooseProvider", { value: provider.id, kind: `button mini ${soonest ? "primary" : ""}` })}</div>
  </li>`;
};

const notNow = (items) => (items.length ? `<details class="small"><summary>Not possible right now (${items.length})</summary><ul class="plain">${items.map((item) => `<li><b>${esc(item.provider.name)}</b>, ${kmText(item.km)}. ${item.reason === "full" ? `No free time in the next ${BOOK_DAYS} days.` : EXCLUDED[item.reason]}</li>`).join("")}</ul></details>` : "");

/* ---- My visits ---- */
const visits = (care) => {
  const { upcoming, history, part } = care;
  const items = part === "history" ? history : upcoming;
  const tab = (id, label, number) => button(`${label} (${number})`, "showPart", { value: id, kind: "", more: `aria-pressed="${part === id}"` });
  return `
  ${title(care, "My visits")}
  ${offers(care)}
  <div class="days" role="group" aria-label="Which visits">${tab("upcoming", "Upcoming", upcoming.length)}${tab("history", "History", history.length)}</div>
  ${items.length ? `<ul class="rows">${items.map((item) => visit(care, item)).join("")}</ul>` : `<p class="empty">${part === "history" ? "Nothing here yet. Visits move here when they are over." : "You have no upcoming visits."}</p>`}
  <div>${button("Book a doctor", "open", { kind: `button ${items.length ? "" : "primary"}` })}</div>`;
};

function visit(care, item) {
  const name = care.network.providerName(item);
  const doctor = care.network.doctorName(item);
  const forWhom = sr(`at ${name}`);
  const broken = care.isBroken(item.id);
  const still = care.network.provider(item.providerId);
  const act = {
    requested: (isDepartment(item.service) && still ? button(`Change time${forWhom}`, "askMove", { value: item.id, kind: "button mini" }) : "") + button(`Cancel${forWhom}`, "askCancel", { value: item.id, kind: "button mini" }),
    declined: button(`Find another${forWhom}`, "nextBest", { value: item.id, kind: "button mini primary" }),
    completed: button(`Book again${forWhom}`, "bookAgain", { value: item.id, kind: "button mini" }),
  };
  act.accepted = act.requested;
  act.expired = act.declined;
  act.cancelled = act.missed = act.completed;
  const actions = ["requested", "accepted"].includes(item.status) || (still && isDepartment(item.service)) ? act[item.status] ?? "" : "";
  return `<li class="card" data-care-visit="${esc(item.id)}">
    <header><h3>${button(`${esc(name)}${sr("Show the details")}`, "openVisit", { value: item.id, kind: "link" })}</h3>${broken ? '<span class="tag late">Can\'t happen there</span>' : statusTag(item.status)}</header>
    <p class="num"><b>${first(care.when(item.slotStart))}</b>${doctor && doctor !== name ? ` with ${esc(doctor)}` : ""}</p>
    <p class="small num">${esc(departmentName(item.service))}.${item.status === "accepted" && !broken ? ` Leave by ${esc(care.when(care.leaveBy(item)))}.` : ""}${item.status === "requested" ? ` They answer by ${esc(care.when(item.answerBy))}.` : ""}${item.reason ? ` They wrote: ${esc(item.reason)}` : ""}${item.reference ? ` Reference ${esc(item.reference)}.` : ""}</p>
    ${actions ? `<div class="actions">${actions}</div>` : ""}
  </li>`;
}

/** Before the server's first answer there is nothing to compare, and "nobody can see you" would be false. */
const notReady = ({ network }) => (network.problem
  ? `<h1 tabindex="-1">We can't show doctors right now</h1><p class="lead">${esc(network.problem)}</p><div>${button("Try again", "tryAgain", { kind: "button primary" })}</div>`
  : '<h1 tabindex="-1">Book a doctor</h1>' + loadingRows());

export const careView = (care) => `<div class="stack">${care.network.ready ? (care.step === "visits" && care.patient ? visits : find)(care) : notReady(care)}</div>`;

/* ---- Pop-ups ---- */
const PARTS = [["Night", 0, 6 * 60], ["Morning", 6 * 60, 12 * 60], ["Afternoon", 12 * 60, 17 * 60], ["Evening", 17 * 60, 24 * 60]];
const gone = { title: "Not possible any more", tone: "ask", html: `<p>This provider is not taking patients any more. Please choose another one.</p><div class="actions">${button("Back to the list", "open", { kind: "button primary" })}</div>` };

const SHEETS = {
  /** A doctor, a day and a time, in one place. The soonest one is chosen already. */
  book(care, { service, doctorId, day, at, move, again }) {
    const { choice } = care;
    if (!choice) return gone;
    const { provider, doctors, days, chosen, km, travelMin } = choice;
    const times = days.get(day) ?? [];
    const old = move && care.network.booking(move);
    const part = ([label, from, to]) => {
      const here = times.filter((item) => { const minute = minuteOfDay(item.at, care.zone); return minute >= from && minute < to; });
      return here.length ? `<h3 class="small">${label}</h3><div class="times num">${here.map((item) => button(care.clock(item.at), "chooseSlot", { value: item.at, more: `aria-pressed="${item.at === at}"` })).join("")}</div>` : "";
    };
    const who = chosen?.doctors[0].name ?? "";
    return {
      live: true, wide: true,
      title: move ? "Choose a new time" : `${again ? "Next best: " : ""}${provider.name}`,
      html: `
      <p class="small num">${move ? `Now: ${esc(care.when(old.slotStart))} at ${esc(provider.name)}. You keep it until the new time is saved.` : `${esc(departmentName(service))}. ${esc(KINDS[provider.kind])}, ${esc(provider.area)}. ${first(kmText(km))}, ${longText(travelMin)} drive. ₹${provider.fee}, paid there.`}</p>
      ${doctors.length > 1 ? `<div class="field"><p class="label" id="who-label">Doctor</p><div class="days wrap" role="group" aria-labelledby="who-label">${move ? "" : button("Anyone free", "chooseDoctor", { kind: "", more: `data-value="" aria-pressed="${!doctorId}"` })}${doctors.map((doctor) => button(esc(doctor.name), "chooseDoctor", { value: doctor.id, kind: "", more: `aria-pressed="${doctor.id === doctorId}"` })).join("")}</div></div>` : ""}
      ${days.size ? `
      <div class="field"><p class="label" id="day-label">Day</p><div class="days" role="group" aria-labelledby="day-label">${[...days].map(([id, list]) => button(esc(dayIn(list[0].at, care.zone, care.now)), "chooseDay", { value: id, kind: "", more: `aria-pressed="${id === day}"` })).join("")}</div></div>
      <div class="field"><p class="label" id="time-label">Time</p><div class="times-box" role="group" aria-labelledby="time-label">${PARTS.map(part).join("")}</div></div>` : `<p class="empty">No free time in the next ${BOOK_DAYS} days.</p>`}
      <p class="chosen num" role="status">${chosen ? `<b>${first(care.when(chosen.at))}</b>${who && who !== provider.name ? ` with ${esc(who)}` : ""}. Leave by ${esc(care.when(chosen.at - (travelMin + CHECK_IN_MIN) * MINUTE))}.` : days.size ? "Please choose a time." : ""}</p>
      ${provider.instant ? "" : `<p class="small">${esc(provider.name)} answers each request itself, usually within 10 minutes. It is booked only when they accept.</p>`}
      <div class="actions">${days.size ? button(move ? "Save the new time" : provider.instant ? "Confirm booking" : "Send the request", "confirmBooking", { kind: "button primary" }) : ""}${button("Discard", "closeSheet")}</div>
      <details class="small"><summary>What the provider sees, and how the time is worked out</summary><p>They see your name, age and language, your phone number if you gave one, and the type of care. They don't see where you are.</p>
        <p>Every time here leaves you ${longText(travelMin)} for the drive and ${CHECK_IN_MIN} min to check in. ${usualDelay(provider) ? `Visits there usually start about ${usualDelay(provider)} min late.` : "Visits there usually start on time."}</p></details>`,
    };
  },

  /** Only after the server saved it. */
  done(care, { id, what }) {
    const item = care.network.booking(id);
    const name = care.network.providerName(item);
    const waits = item.status === "requested";
    const line = `<p class="num"><b>${first(care.when(item.slotStart))}</b><br>${esc([name, care.network.doctorName(item)].filter(Boolean).join(", "))}${item.reference ? `<br>Reference <b>${esc(item.reference)}</b>` : ""}</p>`;
    if (what === "cancelled") {
      return { title: "Your appointment has been successfully cancelled.", tone: "done", html: `${line}<p class="small">The time is free again for someone else.</p>
        <div class="actions">${button("Done", "closeSheet", { kind: "button primary", more: "data-focus" })}${button("Book another", "open")}</div>` };
    }
    return {
      title: waits ? "Your request has been sent." : what === "moved" ? "Your appointment has been successfully moved." : "Your appointment has been successfully booked.",
      tone: waits ? "ask" : "done",
      html: `${line}${waits ? `<p>It is not booked yet. They answer by ${esc(care.when(item.answerBy))}, and you will see it here.</p>`
        : `<p>Your appointment is scheduled. Please arrive a few minutes before your appointment. Leave by <b class="num">${esc(care.when(care.leaveBy(item)))}</b>.</p>`}
        <div class="actions">${button("Done", "closeSheet", { kind: "button primary", more: "data-focus" })}</div>`,
    };
  },

  cancel(care, { id }) {
    const item = care.network.booking(id);
    return { title: "Are you sure you want to cancel this appointment?", tone: "danger", html: `<p class="num"><b>${first(care.when(item.slotStart))}</b><br>${esc(care.network.providerName(item))}</p><p class="small">Someone else can then take this time.</p>
      <div class="actions">${button("Yes, cancel it", "cancelVisit", { value: id, kind: "button danger" })}${button("No, keep it", "closeSheet", { more: "data-focus" })}</div>` };
  },

  visit(care, { id }) {
    const item = care.network.booking(id);
    const provider = care.network.provider(item.providerId);
    const open = ["requested", "accepted"].includes(item.status);
    return {
      title: care.network.providerName(item),
      html: `<div>${care.isBroken(id) ? '<span class="tag late">Can\'t happen there</span>' : statusTag(item.status)}</div>
      <dl class="facts num"><dt>When</dt><dd>${first(care.when(item.slotStart))}</dd>${care.network.doctorName(item) ? `<dt>${isDepartment(item.service) ? "Doctor" : "With"}</dt><dd>${esc(care.network.doctorName(item))}</dd>` : ""}<dt>Care</dt><dd>${esc(departmentName(item.service))}</dd>
        ${provider ? `<dt>Where</dt><dd>${esc(provider.area)}${provider.stepFree ? ". Step-free entrance" : ""}</dd><dt>Fee, paid there</dt><dd>₹${provider.fee}</dd>` : item.reference ? `<dt>Where</dt><dd>${esc(item.area)}</dd><dt>Fee, paid there</dt><dd>₹${esc(item.fee)}</dd><dt>Reference</dt><dd>${esc(item.reference)}</dd>` : ""}${item.status === "accepted" && !care.isBroken(id) ? `<dt>Leave by</dt><dd>${first(care.when(care.leaveBy(item)))}</dd>` : ""}${item.reason ? `<dt>They wrote</dt><dd>${esc(item.reason)}</dd>` : ""}</dl>
      ${item.changes?.length ? `<section class="stack tight"><h3>What happened</h3>${timeline(item, (ms) => care.when(ms))}</section>` : ""}
      <div class="actions">${open ? (provider && isDepartment(item.service) ? button("Change time", "askMove", { value: id }) : "") + button("Cancel visit", "askCancel", { value: id }) : ""}${button("Close", "closeSheet")}</div>`,
    };
  },

  signIn: (care, { then }) => ({
    live: true, title: "Sign in", // The demo account appears as soon as the server has answered.
    html: `${then?.name === "book" ? "<p>Please sign in to finish your booking. We keep the time that you chose on this page.</p>" : ""}
      ${demoPatients(care.network, "care.demoIn")}
      ${signInForm("care.signIn")}
      <div>${button("I am new here. Register", "register", { kind: "text-button" })}</div>
      ${openDemoForm(care.network, "care.openDemo")}`,
  }),

  me: (care) => ({
    title: care.network.session?.name ?? "Signed out",
    html: `<p>You are signed in as <b>${esc(care.network.session?.user ?? "")}</b>. We sign you out after 30 minutes without use.</p>
      <div class="actions">${button("Change my profile", "editProfile")}${button("Change password", "askPassword")}</div>
      ${demoPatients(care.network, "care.demoIn")}${demoCode(care.network)}`,
  }),

  password: () => ({ title: "Change your password", html: passwordForm("care.changePassword") }),

  profile: (care, { id }) => ({
    title: id ? "Change your profile" : "Register",
    html: `<form class="stack" data-form="care.saveProfile" novalidate>${personFields(care.network.patient(id) ?? {})}
      ${id ? "" : newAccountFields}
      <div class="actions"><button class="button primary" type="submit">${id ? "Save" : "Register"}</button>${button("Discard", "closeSheet")}</div>
      <p class="small">This is a demo. Please use invented details only.</p></form>`,
  }),

  place: (care) => ({
    title: "Where do you start from?",
    html: `${care.live ? `${button(care.finding ? "Finding you…" : "Use my live location", "useLiveLocation", { kind: "button primary wide" })}
      ${care.place.source === "live" ? `<p>${care.following ? "We follow you while this page is open." : "We used your place once."} ${button(care.following ? "Stop following" : "Keep following me", "follow", { value: care.following ? "" : "on", kind: "text-button inline" })}</p>` : ""}
      <p class="small">Your browser asks you first. We round your place to about 100 metres and keep it in this tab. The assistant and the providers never get it.</p>` : ""}
      <form class="stack" data-form="care.usePin" novalidate>${input({ name: "pin", label: care.live ? "Or an Indian PIN code" : "An Indian PIN code", value: care.place.source === "pin" ? care.place.label.slice(-6) : "", hint: "We use it for the distance only. Providers don't see it.", more: 'inputmode="numeric" maxlength="7" required' })}
        <div class="actions"><button class="button primary" type="submit">Use this PIN code</button>${ownPlace(care, "Use the demo's centre")}</div>
        <p class="small">Or close this and press your exact place on the map.</p></form>`,
  }),

  far: (care) => ({
    title: "The demo's providers are far from you", tone: "ask",
    html: `<p>They are around ${esc(care.network.centre.label)}. You can move all of them to your area, so the demo works where you are.</p>
      <p class="small">Our server gets your place to about one kilometre for this. Open visits in this demo end when the providers move.</p>
      <div class="actions">${button("Move them around me", "bringNetwork", { kind: "button primary" })}${ownPlace(care)}</div>`,
  }),
};

/** The open pop-up for sheet.js, or null. */
export function careSheet(care) {
  if (!care.sheet) return null;
  const { name, id = "", what = "", problem, field, turn } = care.sheet;
  if (["visit", "cancel", "done"].includes(name) && !care.network.booking(id)) return null; // Signed out, or the demo started again.
  return { key: `${name} ${id} ${what}${name === "place" ? ` ${care.finding} ${care.following}` : ""}`, problem, field, turn, ...SHEETS[name](care, care.sheet) };
}
