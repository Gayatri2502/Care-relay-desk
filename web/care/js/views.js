import { BRAND } from "../../shared/config.js";
import { esc } from "../../shared/html.js";
import { MINUTE, clockText, minutesText } from "../../shared/time.js";
import { PLACE, careView } from "./care-views.js";
import { hospitalView } from "./hospital-views.js";
import { CHECK_IN_MIN, RADIUS_M, explain, kmText, nearestNote } from "./reachability.js";

export const toneOf = (result) => (result.ok ? "good" : "off");

/** Ready-made questions. Each opens the assistant and asks. */
const QUESTIONS = ["Which clinic can see me in time?", "How much does a visit cost?", "What if I leave 10 minutes later?"];
const LEAVE = [[0, "Now"], [5, "In 5 min"], [10, "In 10 min"], [20, "In 20 min"]];

const doButton = (label, action, { value = "", kind = "" } = {}) =>
  `<button class="${kind || "button"}" type="button" data-do="${action}"${value === "" ? "" : ` data-value="${esc(value)}"`}>${label}</button>`;

/** "12 min drive, 7.2 km by road", or what we can say without a known road. */
export const driveText = ({ travelMin, roadM }) => (travelMin == null ? "Drive time not known" : `${travelMin} min drive, ${kmText(roadM)} by road`);

/** Where the drive starts, as on the Book tab. The pop-up behind "Change" is the same one. */
const near = (page) => `<p class="near small">${PLACE}<span>From <b>${esc(page.place?.name ?? page.care.place.label)}</b></span> ${doButton('Change<span class="sr"> where you start from</span>', "care.choosePlace", { kind: "text-button inline" })}</p>`;

/** The visitor chose a place in another part of India. */
const uncovered = (page) => {
  const { from, name } = page.place;
  return `<div class="card stack tight"><p role="status">No clinic near ${esc(name)} shares its times with us yet.</p>
    <div class="actions">${from === "pin" ? doButton("See hospitals there", "hospitalsAt", { value: name.slice(-6), kind: "button primary" }) : ""}${doButton(`Back to ${esc(page.care.ownPlace.label)}`, "care.useDemoPlace")}</div></div>`;
};

export const views = {
  area(page) {
    const { doctor } = page.data.instruction;
    return `
    <div class="stack">
      <div class="hello">
        <div class="title-row"><h1 tabindex="-1">Hello, ${esc(page.patient.name.split(" ")[0])}</h1>${doButton('Switch patient', "care.account", { kind: "text-button inline" })}</div>
        <p class="lead">${esc(doctor)} would like a clinic to examine you <b>by ${clockText(page.deadline)} this morning</b>. We'll help you find one you can reach in time.</p>
      </div>
      ${near(page)}
      ${page.isCovered ? "" : uncovered(page)}
      <div class="stack" style="gap:8px" ${page.isCovered ? "" : "hidden"}>
        ${doButton("Find my clinic", "allowClinics", { kind: "button primary wide" })}
        <p class="small">We'll ask the ${esc(BRAND.clinic)} (${esc(page.link.host ?? "")}) for open times. We won't tell them anything about you.</p>
        <div>${doButton("Show clinics without asking", "declineClinics", { kind: "text-button" })}</div>
      </div>
      <form class="ask-box" data-ask>
        <h2><label for="ask-text">Or ask us in your own words</label></h2>
        <div class="ask-row"><input id="ask-text" name="text" autocomplete="off" maxlength="300" placeholder="Type your question"><button class="button" type="submit">Ask</button></div>
        <div class="chips">${QUESTIONS.map((text) => `<button type="button" data-question>${text}</button>`).join("")}</div>
      </form>
    </div>`;
  },

  compare(page) {
    if (page.placeState === "offline") return noRoads(page);
    if (page.placeState === "ready" && !page.isCovered) return `<div class="stack"><h1 tabindex="-1">No clinic near you yet</h1>${near(page)}${uncovered(page)}</div>`;
    if (page.placeState === "ready" && page.clinicAccess !== "allowed") return directory(page);
    if (page.placeState !== "ready" || page.slotsState === "loading" || page.slotsState === "idle") {
      return `<div class="stack"><h1 tabindex="-1">Checking the clinics for you</h1><div class="loading"></div></div>`;
    }
    if (page.slotsState === "offline") return offline(page);
    const results = page.results();
    const best = results[0]?.ok ? results[0] : null;
    const others = best ? results.slice(1) : results;
    const waited = Math.round((page.clock.now() - page.clock.constructor.START) / MINUTE);
    return `
    <div class="stack">
      ${page.notice ? `<p class="notice">${esc(page.notice)}</p>` : ""}
      ${best ? `
      <h1 tabindex="-1">${esc(best.clinic.name)} can see you at ${clockText(best.slotStart)}</h1>
      <section class="card best" aria-label="Your best choice">
        <div><p>Leave by</p><p class="big num">${clockText(page.leaveBy(best.slotStart, best.clinic))}</p></div>
        <p class="best-facts num"><span>${driveText(best.clinic)}</span><span>${esc(best.clinic.place)}</span><span>${CHECK_IN_MIN} min to check in</span></p>
        ${doButton(`Book ${clockText(best.slotStart)} at ${esc(best.clinic.name)}`, "book", { value: best.slotId, kind: "button primary wide" })}
      </section>
      <p>${esc(nearestNote(results))}</p>` : `
      <h1 tabindex="-1">No clinic can see you before ${clockText(page.deadline)}</h1>
      <p class="lead">Let's get a person to help you. If you feel worse, dial 112.</p>
      ${coordinator(page)}`}
      ${near(page)}
      <fieldset class="leave"><legend>When can you leave?</legend>
        ${LEAVE.map(([minutes, label]) => `<button type="button" id="leave-${minutes}" data-do="leaveIn" data-value="${minutes}" aria-pressed="${minutes === waited}">${label}</button>`).join("")}
      </fieldset>
      <section class="stack" style="gap:8px" aria-labelledby="others"><h2 id="others">${best ? "Other clinics" : "Why not these clinics"}</h2>
        <ul class="rows">${others.map((result) => row(result)).join("")}</ul>
      </section>
    </div>`;
  },

  receipt(page) {
    const { booking } = page;
    const clinic = page.clinicFrom(booking.clinicId);
    const slot = clockText(booking.slotStart);
    const leave = clockText(page.leaveBy(booking.slotStart, clinic));
    const again = doButton("Start again", "restart", { kind: "text-button" });

    if (["unknown", "not_found", "cancelled"].includes(booking.status)) {
      const [title, text] = {
        unknown: ["Let's check your booking", `The clinic's page closed before it answered, so your time may or may not be booked. Please don't book again yet. Check with ${clinic.name} first.`],
        not_found: ["You don't have a booking yet", "We checked the clinic's records and nothing was booked. It is safe to choose a time again."],
        cancelled: ["This booking was cancelled", "You can choose another time whenever you are ready."],
      }[booking.status];
      const unknown = booking.status === "unknown";
      return `<div class="stack"><h1 tabindex="-1">${title}</h1><p class="lead">${esc(text)}</p>
        <div class="actions">${unknown ? doButton("Check with the clinic", "checkBooking", { kind: "button primary" }) : doButton("Choose a time again", "restart", { kind: "button primary" })}</div>
        ${unknown ? coordinator(page, false) : ""}</div>`;
    }

    const verified = booking.status === "verified";
    return `
    <div class="stack">
      <h1 tabindex="-1">You're booked at ${esc(clinic.name)}</h1>
      <section class="card best" aria-label="When to leave">
        <div><p>Leave by</p><p class="big num">${leave}</p></div>
        <p>The drive from ${esc(page.place.name)} takes ${minutesText(clinic.travelMin)}, ${kmText(clinic.roadM)} by road.</p>
      </section>
      <h2>What to do next</h2>
      <ol class="next">
        <li><time class="num">${leave}</time><p>Leave for ${esc(clinic.name)}, ${esc(clinic.place)}</p></li>
        <li><time class="num">${clockText(booking.slotStart - CHECK_IN_MIN * MINUTE)}</time><p>Check in at the front desk and show your reference</p></li>
        <li><time class="num">${slot}</time><p>See the doctor</p></li>
      </ol>
      <section class="card stack" style="gap:10px" aria-label="Booking reference">
        <p class="small">Your reference</p>
        <p class="reference num">${esc(booking.reference)}</p>
        <p class="small">${verified ? "We checked, and the clinic has your booking." : "The clinic sent us this. You can check it in their records."}</p>
        ${verified ? "" : `<div>${doButton("Check with the clinic", "checkBooking")}</div>`}
      </section>
      <p>Can't make it? ${esc(page.data.coordinator.name)}, your care coordinator, will follow up with you.</p>
      <div>${again}</div>
    </div>`;
  },

  /** Nobody is signed in. Both the Clinics and the Hospitals tab need the patient. */
  signIn: (page) => (page.care.network.fresh ? hospitalView(page.hospitals, true) : '<div class="stack"><h1 tabindex="-1">One moment</h1><div class="loading"></div></div>'),
  care: (page) => careView(page.care),
  hospitals: (page) => hospitalView(page.hospitals),
};

/** Which screen to draw. */
export const screenOf = (page) => (["area", "compare", "receipt"].includes(page.step) && !page.patient ? "signIn" : page.step);

const row = (result) => `
  <li class="card ${result.ok ? "" : "off"}" id="offer-${esc(result.clinic.id)}" data-offer="${esc(result.clinic.id)}">
    <header><h3>${esc(result.clinic.name)}, ${esc(result.clinic.place)}</h3><span class="time num">${clockText(result.slotStart)}</span></header>
    <p>${result.clinic.travelMin == null || result.reason === "outside_area" ? "" : `${driveText(result.clinic)}. `}${esc(explain(result))}</p>
    ${result.ok ? doButton(`Book ${clockText(result.slotStart)} at ${esc(result.clinic.name)}`, "book", { value: result.slotId }) : ""}
  </li>`;

function coordinator(page, main = true) {
  const { name, role } = page.data.coordinator;
  return `<section class="card stack" aria-label="Care coordinator">
    <div class="person"><span class="avatar" aria-hidden="true">${esc(name[0])}</span><p><b>${esc(name)}</b><br><span class="small">${esc(role)}</span></p></div>
    ${page.waitsForCall ? "<p role=\"status\"><b>You asked for a call back.</b> Headquarters has your request. This is a demo, so your phone will not ring.</p>"
      : `${page.callback ? '<p role="status"><b>The care coordinator answered your last request.</b> You can ask again.</p>' : ""}${doButton("Ask for a call back", "requestCallback", { kind: `button ${main ? "primary" : ""} wide` })}`}
  </section>`;
}

/** Shown when the visitor says no: this page's own list, with nothing asked or sent. */
const directory = (page) => `
  <div class="stack">
    <h1 tabindex="-1">Clinics near you</h1>
    <p class="lead">We haven't asked them for open times, so we can't say who can see you by ${clockText(page.deadline)}.</p>
    <ul class="rows">${directoryRows(page).map((item) => `<li class="card"><h3>${esc(item.name)}, ${esc(item.place)}</h3><p class="num">${esc(item.drive)}</p></li>`).join("")}</ul>
    <div class="actions">${doButton("Ask for open times", "allowClinics", { kind: "button primary" })}
      ${doButton("Visit the clinics' website", "visitClinics")}</div>
    <p class="small">List updated at ${clockText(Date.parse(page.data.updated_at))}.</p>
  </div>`;

/** The clinics inside the 20 km network, nearest first. */
export const directoryRows = (page) => page.data.clinics
  .map((clinic) => page.clinicFrom(clinic.id))
  .filter((clinic) => clinic.distanceM <= RADIUS_M)
  .sort((a, b) => a.distanceM - b.distanceM)
  .map((clinic) => ({
    name: clinic.name, place: clinic.place, distance: kmText(clinic.distanceM),
    drive: driveText(clinic),
  }));

const noRoads = (page) => `
  <div class="stack">
    <h1 tabindex="-1">We can't work out your drive</h1>
    <p class="lead">The road map didn't load, so we can't say which clinic you can reach. Nothing has been booked.</p>
    <div>${doButton("Try again", "retryPlace", { kind: "button primary" })}</div>
    ${coordinator(page, false)}
  </div>`;

const offline = (page) => `
  <div class="stack">
    <h1 tabindex="-1">The clinics aren't answering</h1>
    <p class="lead">We can't see their open times right now. Nothing has been booked.</p>
    <div class="actions">${doButton("Try again", "loadSlots", { kind: "button primary" })}
      ${doButton("Visit the clinics' website", "visitClinics")}</div>
    ${coordinator(page, false)}
  </div>`;
