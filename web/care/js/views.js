import { esc } from "../../shared/html.js";
import { MINUTE, clockText, minutesText } from "../../shared/time.js";
import { CHECK_IN_MIN, explain, kmText } from "./reachability.js";

const ICONS = {
  good: '<svg class="line" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8 12.4 2.7 2.7L16 9.6"/></svg>',
  late: '<svg class="line" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7.5V12l3 2"/></svg>',
  off: '<svg class="line" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m6 6 12 12"/></svg>',
};
const LABELS = {
  too_late: "Too late to check in", outside_area: "Outside the network",
  after_deadline: "After the deadline", travel_unknown: "Travel time unknown",
};
export const toneOf = (result) => (result.ok ? "good" : result.reason === "too_late" ? "late" : "off");

const clinicName = (page, id) => page.clinicFrom(id).name;

export const views = {
  area: (page) => `
    <div class="stack">
      <h1 tabindex="-1">Which clinic can see you in time?</h1>
      <p class="lead">The nearest clinic is not always the right one. Find one you can reach before the doctor's deadline.</p>
      <div class="card person"><span class="avatar" aria-hidden="true">A</span><p><b>${esc(page.data.instruction.patient)}</b><br><span class="small">Fictional adult patient for this demo</span></p></div>
      <fieldset class="areas"><legend>Where is ${esc(page.data.instruction.patient)} now?</legend>
        ${page.data.areas.map((area) => `<label class="area"><input type="radio" name="area" id="area-${esc(area.id)}" value="${esc(area.id)}" ${area.id === page.areaId ? "checked" : ""}><span><b>${esc(area.name)}</b><span class="small">${esc(area.hint)}</span></span></label>`).join("")}
      </fieldset>
      <button class="button primary wide" type="button" data-do="goTo" data-value="instruction">See the doctor's instruction</button>
    </div>`,

  instruction(page) {
    const { doctor, registration, signed_at: signed, patient } = page.data.instruction;
    return `
    <div class="stack">
      <h1 tabindex="-1">${esc(patient)} needs an urgent examination</h1>
      <section class="card order" aria-label="Doctor's signed instruction">
        <p class="small">Be examined by</p>
        <p class="by num">${clockText(page.deadline)}</p>
        <dl class="facts"><dt>Doctor</dt><dd>${esc(doctor)}</dd><dt>Registration</dt><dd>${esc(registration)}</dd><dt>Signed</dt><dd class="num">${clockText(Date.parse(signed))}, sample signature</dd></dl>
      </section>
      <p class="lead">This sample card stands in for a video visit. The doctor set the time, and this site never changes it.</p>
      <div class="actions">
        <button class="button primary" type="button" data-do="goTo" data-value="compare">Find a clinic I can reach</button>
        <button class="button" type="button" data-do="goTo" data-value="area">Back</button>
      </div>
    </div>`;
  },

  compare(page) {
    if (page.slotsState === "loading" || page.slotsState === "idle") {
      return `<div class="stack"><h1 tabindex="-1">Checking open slots</h1><div class="loading"></div><div class="loading"></div></div>`;
    }
    if (page.slotsState === "offline") return offline(page);
    const results = page.results();
    const best = results[0]?.ok ? results[0] : null;
    return `
    <div class="stack">
      ${page.notice ? `<p class="notice">${esc(page.notice)}</p>` : ""}
      ${best ? `<h1 tabindex="-1">${esc(best.clinic.name)} can see you at ${clockText(best.slotStart)}</h1><p class="lead">${esc(nearestNote(results))}</p>`
        : `<h1 tabindex="-1">No clinic can see you before ${clockText(page.deadline)}</h1><p class="lead">We will not move the doctor's deadline. A person needs to find another way. If you feel worse, call 112.</p>${coordinator(page)}`}
      <div class="axis num" aria-hidden="true"><span>Now ${clockText(page.clock.now())}</span><span>Deadline ${clockText(page.deadline)}</span></div>
      <ul class="offers">${results.map((result, i) => offerCard(page, result, best && i === 0)).join("")}</ul>
      <p class="key" aria-hidden="true"><span><i></i>Drive</span><span><i class="hatch"></i>${CHECK_IN_MIN} min check-in</span><span><i class="mark"></i>Slot starts</span></p>
      <div class="actions">
        <button class="button" type="button" popovertarget="clock-sheet">What if I leave later?</button>
        <button class="text-button" type="button" data-do="goTo" data-value="area">Change area</button>
      </div>
    </div>`;
  },

  receipt(page) {
    const { booking } = page;
    const clinic = page.clinicFrom(booking.clinicId);
    const slot = clockText(booking.slotStart);
    const leave = clockText(page.leaveBy(booking.slotStart, clinic));
    const check = `<button class="button" type="button" data-do="checkBooking">Check with the clinic</button>`;
    const again = `<button class="text-button" type="button" data-do="restart">Start again</button>`;

    if (["unknown", "not_found", "cancelled"].includes(booking.status)) {
      const [title, text] = {
        unknown: ["We don't know if this was booked", `The clinic's window closed before it answered. Please do not book again. Check with ${clinic.name} first.`],
        not_found: ["The clinic has no booking for you", "Its own records show nothing under your demo code. It is safe to choose a slot again."],
        cancelled: ["This booking is cancelled", "The clinic's records show that it was cancelled. You can choose a slot again."],
      }[booking.status];
      return `<div class="stack"><h1 tabindex="-1">${title}</h1><p class="lead">${esc(text)}</p>
        <dl class="card facts"><dt>Clinic</dt><dd>${esc(clinic.name)}</dd><dt>Slot</dt><dd class="num">${slot}</dd><dt>Demo code</dt><dd class="num">${esc(page.demoCode)}</dd></dl>
        <div class="actions">${booking.status === "unknown" ? check.replace('"button"', '"button primary"') : `<button class="button primary" type="button" data-do="restart">Start again</button>`}</div>
        ${booking.status === "unknown" ? coordinator(page, false) : ""}</div>`;
    }

    const verified = booking.status === "verified";
    return `
    <div class="stack">
      <h1 tabindex="-1">You're booked at ${esc(clinic.name)}</h1>
      <section class="card leave" aria-label="When to leave">
        <p class="small">Leave by</p>
        <p class="big num">${leave}</p>
        <p>${minutesText(clinic.travelMin)} by road to ${esc(clinic.place)}, then ${CHECK_IN_MIN} minutes to check in for ${slot}.</p>
      </section>
      <section class="card stack" aria-label="Booking reference">
        <dl class="facts"><dt>Clinic's reference</dt><dd class="num">${esc(booking.reference)}</dd><dt>Status</dt><dd><span class="tag ${verified ? "good" : "late"}">${verified ? ICONS.good : ICONS.late}${verified ? "Confirmed by the clinic's records" : "Reported by the clinic"}</span></dd></dl>
        ${verified ? "" : `<div class="actions">${check}</div>`}
      </section>
      <section class="stack" aria-label="What happens next">
        <h2>What happens next</h2>
        <ol class="timeline">
          <li class="done"><time class="num">${clockText(Date.parse(page.data.instruction.signed_at))}</time><div><h3>Doctor set the deadline</h3><p>${esc(page.data.instruction.doctor)}</p></div></li>
          <li class="done"><time class="num">${clockText(page.clock.now())}</time><div><h3>Slot booked</h3><p>${esc(clinic.name)} holds the record</p></div></li>
          <li><time class="num">${leave}</time><div><h3>Leave for the clinic</h3><p>You</p></div></li>
          <li><time class="num">${clockText(booking.slotStart - CHECK_IN_MIN * MINUTE)}</time><div><h3>Check in</h3><p>${esc(clinic.name)} front desk</p></div></li>
          <li><time class="num">${slot}</time><div><h3>Examination</h3><p>If you miss it, ${esc(page.data.coordinator.name)}, care coordinator, follows up</p></div></li>
        </ol>
      </section>
      <div class="actions">${again}</div>
    </div>`;
  },
};

/** Says why the nearest clinic is not the answer, when it is not. */
function nearestNote(results) {
  const [best] = results;
  const nearest = results.reduce((a, b) => (b.clinic.distanceM < a.clinic.distanceM ? b : a));
  if (nearest === best) return `It is also the nearest. ${explain(best)}`;
  if (nearest.ok) return `${nearest.clinic.name} is nearer, but its slot is later. ${explain(best)}`;
  return `${nearest.clinic.name} is nearer, but not in time. ${explain(nearest)}`;
}

function offerCard(page, result, best) {
  const { clinic, slotStart, slotId, readyBy } = result;
  const tone = toneOf(result);
  const now = page.clock.now();
  const span = Math.max(page.deadline - now, MINUTE);
  const percent = (ms) => Math.min(Math.max((ms / span) * 100, 0), 100);
  const drive = clinic.travelMin == null ? 0 : percent(clinic.travelMin * MINUTE);
  const ready = readyBy ? percent(readyBy - now) : 0;
  const slotAt = percent(slotStart - now);
  const showBars = tone !== "off";
  const facts = [
    kmText(clinic.distanceM),
    clinic.travelMin == null ? "drive unknown" : `<b>${clinic.travelMin} min</b> drive`,
    ...(readyBy ? [`ready <b>${clockText(readyBy)}</b>`] : []),
    `slot <b>${clockText(slotStart)}</b>`,
  ];
  return `
  <li class="offer ${tone} ${best ? "best" : ""}" id="offer-${esc(clinic.id)}" data-offer="${esc(clinic.id)}">
    <header><h2>${esc(clinic.name)} <span>${esc(clinic.place)}</span></h2><span class="tag ${tone}">${ICONS[tone]}${result.ok ? (best ? "Earliest you can reach" : "Reachable") : LABELS[result.reason]}</span></header>
    <div class="track num" aria-hidden="true">
      ${showBars ? `<span class="drive" style="width:${drive}%"></span><span class="checkin" style="left:calc(${drive}% + 2px);width:calc(${Math.max(ready - drive, 0)}% - 2px)"></span>` : ""}
      ${slotStart >= now ? `<span class="slot ${slotAt > 92 ? "edge" : ""}" style="left:${slotAt}%"><b>${clockText(slotStart)}</b></span>` : ""}
    </div>
    <p class="times num">${facts.map((fact) => `<span>${fact}</span>`).join("")}</p>
    <p class="why">${esc(explain(result))}</p>
    ${result.ok ? `<button class="button ${best ? "primary" : ""} wide" type="button" data-do="book" data-value="${esc(slotId)}">Book ${clockText(slotStart)} at ${esc(clinic.name)}</button>` : ""}
  </li>`;
}

function coordinator(page, main = true) {
  const { name, role } = page.data.coordinator;
  return `<section class="card stack" aria-label="Care coordinator">
    <div class="person"><span class="avatar" aria-hidden="true">${esc(name[0])}</span><p><b>${esc(name)}</b><br><span class="small">${esc(role)}, fictional</span></p></div>
    ${page.callback ? `<p><b>Callback requested at ${clockText(page.callback.at)}.</b> <span class="small">Simulated: nobody will really call.</span></p>`
      : `<button class="button ${main ? "primary" : ""} wide" type="button" data-do="requestCallback">Ask for a callback</button>`}
  </section>`;
}

const offline = (page) => `
  <div class="stack">
    <h1 tabindex="-1">Live slots are unavailable</h1>
    <p class="lead">The clinics did not answer, so we can't say which one can see you in time. Nothing has been booked.</p>
    <div class="actions">
      <button class="button primary" type="button" data-do="loadSlots">Try again</button>
      <a class="button" href="${esc(page.link.home)}" target="_blank" rel="noopener">Open the clinics' site</a>
    </div>
    ${coordinator(page, false)}
  </div>`;
