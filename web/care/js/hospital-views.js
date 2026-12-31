// The screens of the Hospitals tab, as text. All rules live in hospital-visit.js.
import { esc, loadingRows } from "../../shared/html.js";
import { dayText } from "../../shared/time-zone.js";
import { DEPARTMENTS, departmentName, whyListed } from "./india.js";
import { OPEN } from "./hospital-visit.js";

const PARTS = { morning: "Morning", afternoon: "Afternoon", evening: "Evening" };
const button = (label, action, { value = "", kind = "button" } = {}) =>
  `<button class="${kind}" type="button" data-do="hospitals.${action}"${value === "" ? "" : ` data-value="${esc(value)}"`}>${label}</button>`;
const shortDay = (day, today) => (day === today ? "Today" : new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }));
const kmText = (km) => (km < 1 ? "Less than 1 km" : `About ${km < 10 ? km.toFixed(1) : Math.round(km)} km`);
const telephone = (phone) => (phone ? `<a href="tel:${esc(phone.replace(/[^+\d]/g, ""))}">Call ${esc(phone)}</a>` : "");
const osmPage = (id) => `https://www.openstreetmap.org/${{ n: "node", w: "way", r: "relation" }[id[0]]}/${id.slice(1)}`;

/** A labelled field. Its problem, if it has one, is read out with it. */
function field(visit, { id, name, label, hint = "", input }) {
  const wrong = visit.problem && visit.problemField === id;
  const more = [hint && `${id}-hint`, wrong && `${id}-problem`].filter(Boolean).join(" ");
  return `<div class="field"><label for="${id}">${label}</label>
    ${input(`id="${id}" name="${name}" ${wrong ? 'aria-invalid="true"' : ""} ${more ? `aria-describedby="${more}"` : ""}`)}
    ${hint ? `<p class="small" id="${id}-hint">${hint}</p>` : ""}
    ${wrong ? `<p class="error" id="${id}-problem" role="alert">${esc(visit.problem)}</p>` : ""}</div>`;
}
const options = (items, chosen) => items.map(([value, label]) => `<option value="${esc(value)}" ${value === chosen ? "selected" : ""}>${esc(label)}</option>`).join("");
const loose = (visit) => (visit.problem && !visit.problemField ? `<p class="notice" role="alert">${esc(visit.problem)}</p>` : "");

/** Who is signed in, at the top of each screen after sign-in. */
function who(visit) {
  const open = visit.requests.filter((item) => OPEN.includes(item.status)).length;
  return `<div class="person who"><span class="avatar" aria-hidden="true">${esc(visit.patient.name[0])}</span><p><b>${esc(visit.patient.name)}</b><br><span class="small">Signed in</span></p>
    <div class="who-links">${'<button class="text-button" type="button" data-do="care.account">Switch patient</button>'}${visit.step !== "visits" && visit.requests.length ? button(open ? `Your visits (${open})` : "Your visits", "back", { value: "visits", kind: "text-button" }) : ""}</div></div>`;
}

/** The ten demo patients. One press opens one of them. */
const patientRows = (visit) => `<ul>${visit.demoPatients.map(({ id, name, age, at, pin }) => `<li><button type="button" data-do="hospitals.useDemoPatient" data-value="${esc(id)}"><b>${esc(name)}, ${esc(age)}</b><span class="num">${esc(id)}</span><span class="small num">Now at ${esc(at)}. Home PIN ${esc(pin)}</span></button></li>`).join("")}</ul>`;

const SCREENS = {
  loading: () => `<h1 tabindex="-1">One moment</h1>${loadingRows()}`,

  offline: (visit) => `<h1 tabindex="-1">This page didn't load</h1><p class="lead">${esc(visit.problem)} In an emergency, dial 112.</p>
    <div>${button("Try again", "open", { kind: "button primary" })}</div>`,

  id: (visit, clinics) => `
    <h1 tabindex="-1">${clinics ? "Find a clinic in time" : "Find a hospital near you"}</h1>
    ${visit.notice ? `<p class="notice">${esc(visit.notice)}</p>` : ""}
    ${loose(visit)}
    <p class="lead">${clinics ? "Sign in with your health ID. Then we work out your drive to each clinic, and which one can see you in time." : "Sign in with your health ID. Then enter your PIN code to see the hospitals around you and ask for a visit."}</p>
    <form class="stack" data-form="hospitals.start" novalidate>
      ${field(visit, { id: "patient-id", name: "id", label: "Your ID number", hint: "14 digits, on your ID card. Please don't enter an Aadhaar number.", input: (more) => `<input ${more} inputmode="numeric" autocomplete="off" maxlength="22" placeholder="00-0000-0000-0000" value="${esc(visit.draft.id ?? "")}">` })}
      <button class="button primary wide" type="submit">Continue</button>
    </form>
    ${visit.demoPatients.length ? `${button("Continue as a demo patient", "useDemoPatient", { kind: "button wide" })}
    <details class="card demo-ids" ${visit.problem ? "" : "open"}><summary>Or choose one of ${visit.demoPatients.length} demo patients</summary>
      ${patientRows(visit)}</details>` : ""}
    <p class="small">We never keep your ID number. Your details are encrypted. ${visit.demoPatients.length ? "Only demo IDs work today." : ""}</p>`,

  code: (visit) => `
    <h1 tabindex="-1">Enter your code</h1>
    <p class="lead">Your 6-digit code goes to the phone number ending in ${esc(visit.challenge.phone_ends)}. It works for 5 minutes.</p>
    <section class="card stack demo-code" aria-label="Demo code"><p>This is a demo ID, so your code is here: <b class="num">${esc(visit.challenge.demo_code)}</b></p>
      <div>${button("Use this code", "useDemoCode")}</div></section>
    <form class="stack" data-form="hospitals.verify" novalidate>
      ${field(visit, { id: "patient-code", name: "code", label: "6-digit code", input: (more) => `<input ${more} class="num" inputmode="numeric" autocomplete="one-time-code" maxlength="8">` })}
      <button class="button primary wide" type="submit">Sign in</button>
    </form>
    <div>${button("Use another ID", "back", { value: "id", kind: "text-button" })}</div>`,

  pin: (visit) => {
    const { patient } = visit;
    return `
    <h1 tabindex="-1">Hello, ${esc(patient.name.split(" ")[0])}</h1>
    ${who(visit)}
    <form class="stack" data-form="hospitals.choosePin" novalidate>
      ${field(visit, { id: "pin", name: "pin", label: "Where do you want to see hospitals?", hint: `Any PIN code in India. Yours at home is ${esc(patient.pin)}.`, input: (more) => `<input ${more} class="num" inputmode="numeric" autocomplete="postal-code" maxlength="7" value="${esc(visit.draft.pin ?? visit.place?.pin ?? patient.pin)}">` })}
      <button class="button primary wide" type="submit">Show hospitals</button>
    </form>
    <details class="card"><summary>Your details</summary><dl class="facts">
      ${[["Age", patient.age], ["Language", patient.language], ["Blood group", patient.blood_group], ["Allergies", patient.allergies], ["Conditions", patient.conditions]].map(([label, value]) => `<dt>${label}</dt><dd>${esc(String(value))}</dd>`).join("")}</dl>
      <p class="small">Only you see these here. They are not sent to a hospital or to the assistant, which gets your age only.</p></details>`;
  },

  list: (visit) => `
    <h1 tabindex="-1">Hospitals near ${esc(visit.place.pin)}</h1>
    <p class="lead">${esc([...new Set([visit.place.office, visit.place.district, visit.place.state])].join(", "))}. ${button("Change PIN code", "back", { value: "pin", kind: "text-button inline" })}</p>
    ${who(visit)}
    <section class="case" aria-labelledby="case-title"><h2 id="case-title">Not sure where to go?</h2>
      <form class="ask-row" data-ask><input id="case-text" name="text" autocomplete="off" maxlength="300" aria-labelledby="case-title" placeholder="Tell us what is wrong"><button class="button" type="submit">Ask</button></form></section>
    <div class="filters">
      ${field(visit, { id: "department", name: "department", label: "Type of doctor", input: (more) => `<select ${more} data-change="hospitals.chooseDepartment">${options([["", "Any"], ...DEPARTMENTS.map(({ id, name }) => [id, name])], visit.department)}</select>` })}
      ${field(visit, { id: "search", name: "search", label: "Hospital name", input: (more) => `<input ${more} type="search" autocomplete="off" data-input="hospitals.searchFor" placeholder="Search" value="${esc(visit.search)}">` })}
    </div>
    ${loose(visit)}
    <div id="hospital-rows" class="stack">${hospitalRows(visit)}</div>
    <p class="small">Please call before you go. We don't know opening hours or free places. Names from <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>, PIN code areas from DataMeet. A place may have moved or closed.</p>`,

  ask: (visit) => {
    const { chosen, draft } = visit;
    const days = Array.from({ length: 14 }, (_, i) => new Date(Date.parse(visit.today) + i * 86_400_000).toISOString().slice(0, 10));
    return `
    <h1 tabindex="-1">Ask for a visit</h1>
    <section class="card" aria-label="The hospital"><h2>${esc(chosen.name)}</h2><p class="num">${kmText(chosen.km)} from ${esc(visit.place.pin)}. ${telephone(chosen.phone)}</p></section>
    <form class="stack" data-form="hospitals.sendRequest" novalidate>
      ${field(visit, { id: "ask-department", name: "department", label: "Type of doctor", input: (more) => `<select ${more}>${options(DEPARTMENTS.map(({ id, name }) => [id, name]), draft.department)}</select>` })}
      <div class="filters">
      ${field(visit, { id: "day", name: "day", label: "Day", input: (more) => `<select ${more}>${options(days.map((day) => [day, shortDay(day, visit.today)]), draft.day ?? days[1])}</select>` })}
      ${field(visit, { id: "part", name: "part", label: "Time of day", input: (more) => `<select ${more}>${options(Object.entries(PARTS), draft.part)}</select>` })}
      </div>
      ${field(visit, { id: "note", name: "note", label: "What should they know? You can leave this empty.", input: (more) => `<textarea ${more} rows="3" maxlength="200">${esc(draft.note ?? "")}</textarea>` })}
      <button class="button primary wide" type="submit">Send request</button>
    </form>
    <p class="small">Nothing is booked until the hospital accepts. This is a demo, so the hospital does not get your request. To see a doctor there, please call them.</p>
    <div>${button("Back to the list", "back", { value: "list", kind: "text-button" })}</div>`;
  },

  visits: (visit) => {
    const items = visit.requests.slice().reverse();
    const newest = items.find((item) => item.id === visit.newest);
    return `
    <h1 tabindex="-1">${newest?.status === "waiting" ? "Your request is waiting" : newest?.status === "booked" ? "Your visit is booked" : "Your visits"}</h1>
    ${newest?.status === "waiting" ? '<p class="lead">It is booked only when the hospital accepts. We\'ll show the answer here.</p>' : ""}
    ${who(visit)}
    ${loose(visit)}
    <ul class="rows">${items.map((item) => visitCard(visit, item)).join("") || '<li class="card">You have no visits yet.</li>'}</ul>
    <div class="actions">${button("Find a hospital", "back", { value: "list", kind: "button primary" })}</div>
    <p class="small">This is a demo, so no real hospital gets these requests. The demo's hospital desk answers them, on the provider side, with its own sign-in. To see a doctor, please call the hospital.</p>`;
  },
};

function visitCard(visit, item) {
  const says = {
    waiting: ["Waiting for the hospital", "late"], booked: [`Booked at ${item.time}`, "good"],
    declined: ["The hospital said no. Please choose another one.", "off"], withdrawn: ["You withdrew this", "off"],
  }[item.status];
  return `<li class="card" data-visit="${esc(item.id)}"><h3>${esc(item.hospital.name)}</h3>
    <p class="tag ${says[1]}">${esc(says[0])}</p>
    <p>${esc(dayText(item.day, visit.today))}, ${PARTS[item.part].toLowerCase()}. ${esc(departmentName(item.department))}.</p>
    ${item.note ? `<p class="small">Your note: ${esc(item.note)}</p>` : ""}
    ${OPEN.includes(item.status) ? `<div class="actions">${button(item.status === "booked" ? "Cancel this visit" : "Withdraw", "withdraw", { value: item.id })}${telephone(item.hospital.phone)}</div>` : ""}</li>`;
}

const count = (number) => (number === 1 ? "1 hospital" : `${number.toLocaleString("en-IN")} hospitals`);

export function hospitalRows(visit) {
  const all = visit.matching;
  const { radius } = visit.found;
  if (!all.length) {
    return `<p class="card">${visit.search ? `No hospital here is called “${esc(visit.search)}”.` : `We know no hospital within ${radius} km of this PIN code. In an emergency, dial 112.`}</p>`;
  }
  const shown = all.slice(0, visit.shown);
  const matches = all.filter((hospital) => hospital.fit === 2).length;
  const special = visit.department && visit.department !== "general";
  const title = !special ? `${count(all.length)} within ${radius} km`
    : matches ? `${count(matches)} for this within ${radius} km` : `No hospital names this within ${radius} km`;
  return `<div><h2 role="status">${title}</h2>${special && all.length > matches ? `<p class="small">After ${matches ? "them" : "this"} come general hospitals, which may have this too.</p>` : ""}</div>
    <ul class="rows">${shown.map((hospital) => {
      const why = whyListed(hospital, visit.department);
      return `
      <li class="card" data-hospital="${esc(hospital.id)}">
        <h3>${esc(hospital.name)}</h3>
        <p class="num">${kmText(hospital.km)} in a straight line. <a href="${osmPage(hospital.id)}">Open map<span class="sr"> for ${esc(hospital.name)}</span></a></p>
        ${why ? `<p class="small">${esc(why)}</p>` : ""}
        <div class="actions">${button(`Ask for a visit<span class="sr"> at ${esc(hospital.name)}</span>`, "askAbout", { value: hospital.id })}${telephone(hospital.phone)}</div>
      </li>`;
    }).join("")}</ul>
    ${shown.length < all.length ? button("Show more", "showMore", { kind: "button wide" }) : ""}`;
}

/** "clinics" is true when the sign-in shows on the Clinics tab. */
export const hospitalView = (visit, clinics = false) => `<div class="stack">${SCREENS[visit.step](visit, clinics)}</div>`;
