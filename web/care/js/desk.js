// The hospital's side of a visit request: accept it with a time, or say no. In the demo it
// shows only this browser's own requests. Staff accounts must come before any hospital uses it.
import { departmentName } from "../../shared/departments.js";
import { esc } from "../../shared/html.js";
import { dayText } from "./hospital-views.js";

const TIMES = {
  morning: ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30"],
  afternoon: ["12:30", "13:00", "14:00", "14:30", "15:00", "15:30"],
  evening: ["17:00", "17:30", "18:00", "18:30", "19:00", "19:30"],
};
const SAYS = { waiting: "Waiting for you", booked: "Accepted", declined: "You said no", withdrawn: "The patient withdrew it" };
const $ = (selector) => document.querySelector(selector);
const channel = new BroadcastChannel("hospital-desk");
let last = "";

// One question at a time. Without a database the requests live in a cookie, and a slow old
// answer must not write over a newer one.
let before = Promise.resolve();
const call = (action, body) => (before = before.then(() => send(action, body)));

async function send(action, body) {
  $("#desk-problem").hidden = true;
  try {
    const answer = await fetch(`/api/patient?do=${action}`, body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!answer.ok) throw new Error(await answer.text());
    show((await answer.json()).requests);
    return true;
  } catch (error) {
    $("#desk-problem").textContent = error instanceof TypeError ? "The website did not answer. Please try again." : error.message;
    $("#desk-problem").hidden = false;
    return false;
  }
}

function show(requests) {
  const text = requests.length ? `<ul class="rows">${requests.slice().reverse().map(card).join("")}</ul>` : '<p class="card">No requests yet. Ask a hospital for a visit first, then come back here.</p>';
  if (text === last) return; // Keeps a time that someone is choosing.
  last = text;
  $("#desk-rows").innerHTML = text;
}

const card = (item) => `<li class="card" data-visit="${esc(item.id)}">
  <header><h2>${esc(item.patient_name)}</h2><span class="tag ${{ waiting: "late", booked: "good" }[item.status] ?? "off"}">${SAYS[item.status]}${item.time ? ` for ${esc(item.time)}` : ""}</span></header>
  <p>${esc(item.hospital.name)}</p>
  <p>${esc(dayText(item.day))}, ${esc(item.part)}. ${esc(departmentName(item.department))}.</p>
  ${item.note ? `<p>Note: ${esc(item.note)}</p>` : ""}
  ${item.status === "waiting" ? `<form class="actions" data-id="${esc(item.id)}"><div class="field"><label for="time-${esc(item.id)}">Time</label><select id="time-${esc(item.id)}" name="time">${TIMES[item.part].map((time) => `<option>${time}</option>`).join("")}</select></div>
    <button class="button primary" value="booked">Accept</button><button class="button" value="declined">Say no</button></form>` : ""}</li>`;

document.addEventListener("submit", async (event) => {
  event.preventDefault();
  const done = await call("answer", { id: event.target.dataset.id, answer: event.submitter.value, time: event.target.elements.time.value });
  if (!done) return call("desk");
  channel.postMessage("answered");
  $("h1").focus();
});
// In a pop-up of the main page, Escape closes it from in here too.
document.addEventListener("keydown", (event) => { if (event.key === "Escape") window.frameElement?.closest("dialog")?.close(); });
const look = () => { if (document.visibilityState === "visible") call("desk"); };
addEventListener("focus", look);
setInterval(look, 15_000);
look();
