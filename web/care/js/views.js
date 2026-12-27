import { BRAND } from "../../shared/config.js";
import { esc } from "../../shared/html.js";
import { MINUTE, clockText, minutesText } from "../../shared/time.js";
import { CHECK_IN_MIN, RADIUS_M, explain, kmText, nearestNote } from "./reachability.js";

export const toneOf = (result) => (result.ok ? "good" : "off");

/** Ready-made questions. Each opens the assistant and asks. */
const QUESTIONS = ["Which clinic can see me in time?", "How much does a visit cost?", "What if I leave 10 minutes later?"];
const LEAVE = [[0, "Now"], [5, "In 5 min"], [10, "In 10 min"], [20, "In 20 min"]];

const doButton = (label, action, { value = "", kind = "" } = {}) =>
  `<button class="${kind || "button"}" type="button" data-do="${action}"${value === "" ? "" : ` data-value="${esc(value)}"`}>${label}</button>`;
const osm = (text, path) => `<a href="https://www.openstreetmap.org/${esc(path)}" target="_blank" rel="noopener">${text}</a>`;
const shortKm = (metres) => (metres < 100 ? "under 100 m" : kmText(metres));

const choice = (name, item, checked) => `
  <label class="area"><input type="radio" name="${name}" id="${name}-${esc(item.id)}" value="${esc(item.id)}" ${checked ? "checked" : ""}><span><b>${esc(item.name)}</b><span class="small">${esc(item.hint)}</span></span></label>`;

export const views = {
  area(page) {
    const { patient, doctor } = page.data.instruction;
    return `
    <div class="stack">
      <div class="hello">
        <h1 tabindex="-1">Hello, ${esc(patient)}</h1>
        <p class="lead">${esc(doctor)} would like a clinic to examine you <b>by ${clockText(page.deadline)} this morning</b>. We'll help you find one you can reach in time.</p>
      </div>
      <fieldset class="areas"><legend>Where are you now?</legend>
        ${page.data.areas.map((area) => choice("area", area, area.id === page.areaId)).join("")}
      </fieldset>
      <div class="stack" style="gap:8px">
        ${doButton("Find my clinic", "allowClinics", { kind: "button primary wide" })}
        <p class="small">We'll ask the ${esc(BRAND.clinic)} for open times. We won't tell them anything about you.</p>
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
    if (page.clinicAccess !== "allowed") return directory(page);
    if (page.slotsState === "loading" || page.slotsState === "idle") {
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
        <p class="best-facts num"><span>${best.clinic.travelMin} min drive</span><span>${esc(best.clinic.place)}</span><span>${CHECK_IN_MIN} min to check in</span></p>
        ${doButton(`Book ${clockText(best.slotStart)} at ${esc(best.clinic.name)}`, "book", { value: best.slotId, kind: "button primary wide" })}
      </section>
      <p>${esc(nearestNote(results))}</p>` : `
      <h1 tabindex="-1">No clinic can see you before ${clockText(page.deadline)}</h1>
      <p class="lead">Let's get a person to help you. If you feel worse, dial 112.</p>
      ${coordinator(page)}`}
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
        unknown: ["Let's check your booking", `The clinic's window closed before it answered, so your time may or may not be booked. Please don't book again yet. Check with ${clinic.name} first.`],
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
        <p>The drive takes ${minutesText(clinic.travelMin)}.</p>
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

  hospitals(page) {
    if (page.realMapState === "offline") {
      return `<div class="stack"><h1 tabindex="-1">The hospital list didn't load</h1><p class="lead">Please check your connection and try again. In an emergency, dial 112.</p>
        <div>${doButton("Try again", "showHospitals", { kind: "button primary" })}</div></div>`;
    }
    if (!page.realMap) return '<div class="stack"><h1 tabindex="-1">Finding hospitals</h1><div class="loading"></div></div>';
    const { areas } = page.data;
    const { map_date: date } = page.realMap;
    const all = page.hospitalsNear();
    const shown = page.allHospitals ? all : all.slice(0, 8);
    const place = areas.find((item) => item.id === page.placeId);
    return `
    <div class="stack">
      <h1 tabindex="-1">Hospitals near ${esc(place.name)}</h1>
      <p class="lead">Please call before you go. We don't know their opening hours or services, and you can't book them here.</p>
      <fieldset class="areas across"><legend>Start from</legend>
        ${areas.map((item) => choice("place", { ...item, hint: "" }, item.id === page.placeId)).join("")}
      </fieldset>
      <h2>${all.length} within 20 km, shortest drive first</h2>
      <ul class="rows">${shown.map((hospital) => `
        <li class="card" data-hospital="${esc(hospital.id)}" id="hospital-${esc(hospital.id.replace("/", "-"))}">
          <h3>${esc(hospital.name)}</h3>
          <p class="num">${hospital.drive_min == null ? "Drive time unknown" : `About ${hospital.drive_min} min drive, ${shortKm(hospital.road_m)}`}. ${osm(`Open map<span class="sr"> for ${esc(hospital.name)}</span>`, hospital.id)}</p>
        </li>`).join("")}</ul>
      ${shown.length < all.length ? doButton(`Show all ${all.length}`, "listAllHospitals", { kind: "button wide" }) : ""}
      <p class="small">Places from ${osm("© OpenStreetMap contributors", "copyright")}, ${esc(date)}. A place may have moved or closed. Drive times are estimates without traffic.</p>
    </div>`;
  },
};

/** Says why the nearest clinic is not the answer, when it is not. */
const row = (result) => `
  <li class="card ${result.ok ? "" : "off"}" id="offer-${esc(result.clinic.id)}" data-offer="${esc(result.clinic.id)}">
    <header><h3>${esc(result.clinic.name)}, ${esc(result.clinic.place)}</h3><span class="time num">${clockText(result.slotStart)}</span></header>
    <p>${result.ok ? `${result.clinic.travelMin} min drive. ` : ""}${esc(explain(result))}</p>
    ${result.ok ? doButton(`Book ${clockText(result.slotStart)} at ${esc(result.clinic.name)}`, "book", { value: result.slotId }) : ""}
  </li>`;

function coordinator(page, main = true) {
  const { name, role } = page.data.coordinator;
  return `<section class="card stack" aria-label="Care coordinator">
    <div class="person"><span class="avatar" aria-hidden="true">${esc(name[0])}</span><p><b>${esc(name)}</b><br><span class="small">${esc(role)}</span></p></div>
    ${page.callback ? `<p><b>You asked for a call at ${clockText(page.callback.at)}.</b> This is a demo, so nobody will call.</p>`
      : doButton("Ask for a call back", "requestCallback", { kind: `button ${main ? "primary" : ""} wide` })}
  </section>`;
}

/** Shown when the visitor says no: this page's own list, with nothing asked or sent. */
const directory = (page) => `
  <div class="stack">
    <h1 tabindex="-1">Clinics near you</h1>
    <p class="lead">We haven't asked them for open times, so we can't say who can see you by ${clockText(page.deadline)}.</p>
    <ul class="rows">${directoryRows(page).map((item) => `<li class="card"><h3>${esc(item.name)}, ${esc(item.place)}</h3><p class="num">${esc(item.distance)}, ${esc(item.drive)}</p></li>`).join("")}</ul>
    <div class="actions">${doButton("Ask for open times", "allowClinics", { kind: "button primary" })}
      <a class="button" href="${esc(page.clinicsUrl)}" target="_blank" rel="noopener">Visit the clinics' website</a></div>
    <p class="small">List updated at ${clockText(Date.parse(page.data.updated_at))}.</p>
  </div>`;

/** The clinics inside the 20 km network, nearest first. */
export const directoryRows = (page) => page.data.clinics
  .map((clinic) => page.clinicFrom(clinic.id))
  .filter((clinic) => clinic.distanceM <= RADIUS_M)
  .sort((a, b) => a.distanceM - b.distanceM)
  .map((clinic) => ({
    name: clinic.name, place: clinic.place, distance: kmText(clinic.distanceM),
    drive: clinic.travelMin == null ? "drive unknown" : `${clinic.travelMin} min drive`,
  }));

const offline = (page) => `
  <div class="stack">
    <h1 tabindex="-1">The clinics aren't answering</h1>
    <p class="lead">We can't see their open times right now. Nothing has been booked.</p>
    <div class="actions">${doButton("Try again", "loadSlots", { kind: "button primary" })}
      <a class="button" href="${esc(page.clinicsUrl)}" target="_blank" rel="noopener">Visit the clinics' website</a></div>
    ${coordinator(page, false)}
  </div>`;
