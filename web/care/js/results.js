// The measured results. The numbers come from scripts/measure.mjs (npm run measure), and this page
// only shows them, so nobody can write a nicer number here.
import { BRAND } from "../../shared/config.js";
import { startGlass } from "../../shared/glass.js";
import { esc, fillBrand } from "../../shared/html.js";
import { keepOneTab } from "../../shared/sheet.js";
import { longText } from "../../shared/time-zone.js";

const table = (label, head, rows) => `<div class="glass thick table-box"><div class="scroll" tabindex="0" role="region" aria-label="${label}"><table><thead><tr>${head.map((one) => `<th scope="col">${one}</th>`).join("")}</tr></thead><tbody>${rows.map(([name, ...cells]) => `<tr><th scope="row">${name}</th>${cells.map((cell) => `<td class="num">${cell}</td>`).join("")}</tr>`).join("")}</tbody></table></div></div>`;
const section = (title, html) => `<section class="glass thick pane stack"><h2>${title}</h2>${html}</section>`;

function page({ runs, patients, urgent, hand, listed, agents, worse, calls, phone, second }) {
  const n = (value) => value.toLocaleString("en-IN");
  const row = (label, of) => [label, of(hand), of(listed), `<b>${of(agents)}</b>`];
  return `<section class="glass thick pane stack"><h1 tabindex="-1">${n(runs)} invented scanner breakdowns, measured</h1>
      <p class="lead">Each breakdown was solved two ways: by one careful person with a phone, and by the rescue plan. Both had the same ${n(patients)} patients and the same three scan centres.</p>
      <ul class="rules"><li><b>Every patient of a breakdown got a new time</b> in ${agents.everyone}% of the breakdowns with our agents, and in ${hand.everyone}% by hand.</li>
        <li><b>The phone work takes about ${longText(phone.usual.minutes)}</b> for one breakdown by hand. The plan needs no call for a patient who has a new time.</li>
        <li><b>A group pays ₹${agents.fee} for each scan</b> after the agents talked, instead of ₹${hand.fee}.</li></ul></section>
    ${table("The first breakdown", ["The first breakdown", "By hand", "Plan", "Plan with agents"], [
      row("Patients with a new time", (one) => `${one.placed}%`), row("Breakdowns where everyone got one", (one) => `${one.everyone}%`),
      row("Away from the old time, on average", (one) => longText(one.away)), row("Drive, on average", (one) => longText(one.drive)), row("Fee for one scan", (one) => `₹${one.fee}`),
      ["Phone work before everyone has a time", longText(phone.usual.minutes), "None", "None"],
    ])}
    ${section("What this does not show", `<p>A careful person finds a time for almost everyone too: ${hand.placed}%. The plan's gain is the work, the last difficult patients and the fee, not a miracle. ${worse ? `In ${worse} breakdowns the person did better.` : "In no breakdown did the person place more patients."}</p>`)}
    ${section("A second centre fails", `<p>One hour later the busiest centre breaks down too, and its ${n(second.both.patients)} patients need another place. ${second.both.no_centre_has_it}% of them can't get one from anybody, because no centre that is left has contrast or a step-free entrance. A person calls them.</p>`)}
    ${table("The second breakdown", ["The second breakdown", "New time found", "Away from the old one"], [["Listed times only", second.listed], ["With the help ledger, without AI", second.ledger], ["With agents, without the ledger", second.agents], ["<b>With both</b>", second.both]].map(([label, one]) => [label, `${one.placed}%`, longText(one.away)]))}
    <p class="small">The ledger alone does as much as the agents alone. So a helper is safe also when an AI service is down. Both together add little more.</p>
    ${section("What we assumed", `<ul class="rules"><li>No real hospital, patient or phone call was measured. All of them are invented.</li>
      <li>One call takes ${calls.list} minutes for a centre's free times, ${calls.keep} to keep one and ${calls.patient} for a patient. With calls half as long the work is ${longText(phone.short.minutes)}, and with calls twice as long ${longText(phone.long.minutes)}.</li>
      <li>The person by hand makes no mistake, and every patient answers at once and says yes. Real days are harder for both ways.</li>
      <li>${n(urgent)} urgent patients are in neither column: a person calls them first, always.</li>
      <li>The failed centre had taken ${second.places} patients more than it gave away.</li>
      <li>No AI model ran here. "With agents" means that the plan uses the group offers that the centres' agents hand out, by the same rules.</li>
      <li>The plan and the centres' desks are the same code as on this site. Run it yourself: <code>npm run measure</code>.</li></ul>`)}`;
}

fillBrand(BRAND.care);
keepOneTab();
startGlass();
const view = document.querySelector("#view");
try {
  const response = await fetch(new URL("../data/results.json", import.meta.url));
  if (!response.ok) throw new Error(`answered ${response.status}`);
  view.innerHTML = page(await response.json());
} catch (error) {
  console.error("The results could not be loaded", error);
  view.innerHTML = `<section class="glass thick pane"><h1 tabindex="-1">The results did not load</h1><p>${esc("Please reload the page to try again.")}</p></section>`;
}
