// Draws the rescue desk and starts its agents. The rules are in js/rescue-desk.js.
import { Assistant } from "../shared/assistant.js";
import { startGlass } from "../shared/glass.js";
import { esc } from "../shared/html.js";
import { longText } from "../shared/time-zone.js";
import { desk } from "../js/rescue-desk.js";

const ASK_ALL = "Please ask every scan centre for a group offer, and compare the plans.";
const part = (id) => document.querySelector(`#${id}`);
let working = false;

/* ---- The page ---- */
const STATE = {
  "": () => "Not asked yet", asked: () => "Asked. Waiting for an answer…", no: () => "You said no, so it was not asked", silent: () => "It made no offer",
  offer: ({ offer }) => (offer.ok ? `<b>₹${esc(offer.fee)}</b> <s>₹${esc(offer.usual)}</s>, ${esc(offer.times)} more ${offer.times === 1 ? "time" : "times"}, up to ${esc(offer.most)} patients. Ends at ${esc(offer.until)}` : esc(offer.reason)),
};
function draw() {
  const { need, centres, comparison } = desk;
  if (need) {
    const extra = [need.contrast && `${need.contrast} need contrast`, need.step_free && `${need.step_free} need a step-free entrance`].filter(Boolean).join(", ");
    part("need").textContent = need.patients ? `${need.example ? "Example: " : ""}${need.patients} patients need another CT scanner${need.broke ? `, because the ${esc(need.broke)} failed too` : ""}${extra ? `. ${extra}` : ""}.` : "No patient has to move right now.";
  }
  part("centres").innerHTML = centres.map((item) => `<li data-centre="${esc(item.key)}" data-state="${item.state}"><div><b>${esc(item.name)}</b> <span class="small">${esc(item.host)}</span></div><p class="num">${STATE[item.state](item)}</p></li>`).join("");
  part("ask").disabled = working || !need?.patients || !document.body.classList.contains("can-ask");
  part("ask").textContent = working ? "The agents are talking…" : comparison ? "Ask them again" : `Ask the ${centres.length} centres' agents`;
  const result = part("result");
  result.hidden = !comparison;
  if (!comparison) return;
  const { before, after, better } = comparison;
  const row = (label, now, then) => `<tr><th scope="row">${label}</th><td class="num">${now}</td><td class="num"><b>${then}</b></td></tr>`;
  result.innerHTML = `<h2 tabindex="-1">${better ? "The offers make the plan better" : "The offers change the plan"}</h2>
    <table><thead><tr><th scope="col"><span class="sr">What</span></th><th scope="col">Plan now</th><th scope="col">With offers</th></tr></thead><tbody>
    ${row("Patients with a new time", before.placed, after.placed)}${row("Away from the old time, on average", longText(before.shift), longText(after.shift))}${row("Drive to the scan, on average", longText(before.drive), longText(after.drive))}${row("Fee for each patient, on average", `₹${before.fee}`, `₹${after.fee}`)}</tbody></table>
    <p class="small">Nothing has changed yet. You still approve the plan afterwards, and each patient is asked.</p>
    <p class="notice" role="alert" hidden></p>
    <div class="actions"><button class="button ${better ? "primary" : ""}" type="button" id="use">Use this plan</button></div>`;
  part("use").onclick = async ({ target }) => {
    target.disabled = true;
    const answer = await desk.use(); // After a yes, the panel closes this page.
    if (answer.ok) return;
    target.disabled = false;
    Object.assign(result.querySelector("[role=alert]"), { textContent: answer.reason, hidden: false });
  };
}
desk.addEventListener("change", draw);

/** The centres that this site's own agent file names, so nobody else can be asked. */
async function partners() {
  const { link_labels: labels } = await (await fetch(new URL("rescue_desk.network.json", import.meta.url))).json();
  return Object.entries(labels).map(([address, name]) => ({ key: address.split("_").at(-1), id: new URL(address).origin, host: new URL(address).host, name }));
}

/* ---- The question before the centres are asked: one card for all of them ---- */
function askOnce(engine) {
  let batch = [];
  const known = ({ info }) => Boolean(desk.centre(info.peerOrigin)); // The others can't help now, for example because their own scanner failed.
  const answers = (items) => new Promise((resolve) => {
    const card = document.createElement("div");
    card.className = "ns-msg bot ns-consent";
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", "May we ask these centres for you?");
    // In one piece: the chat shows every line break of a message.
    card.innerHTML = [
      `<div class="ns-consent-title" tabindex="-1">May we ask ${items.length === 1 ? "this centre's agent" : `these ${items.length} centres' agents`} for you?</div>`,
      ...items.map(({ info }, i) => `<label class="ns-consent-sub"><input type="checkbox" checked value="${i}"> <span><b>${esc(desk.centre(info.peerOrigin)?.name ?? info.peerLabel)}</b>, ${esc(info.peerOrigin)}</span></label>`),
      ...[...new Set(items.map(({ info }) => info.requestText))].map((text) => `<div class="ns-consent-req">“${esc(text)}”</div>`),
      '<p class="ns-consent-note">They get exactly these words, and no patient\'s name from us. Nothing is booked.</p>',
      '<div class="ns-consent-actions"><button type="button" data-d="allow">Yes, ask them</button><button type="button" data-d="decline" class="ghost">No, thanks</button></div>',
    ].join("");
    part("ns-msgs").append(card);
    card.scrollIntoView({ block: "center" });
    card.querySelector(".ns-consent-title").focus({ preventScroll: true });
    card.addEventListener("click", ({ target }) => {
      const choice = target.closest("button")?.dataset.d;
      if (!choice) return;
      const chosen = new Set([...card.querySelectorAll("input:checked")].map((box) => Number(box.value)));
      for (const box of card.querySelectorAll("input")) box.disabled = true;
      const decided = items.map((_, i) => (choice === "allow" && chosen.has(i) ? "allow" : "decline"));
      card.querySelector(".ns-consent-actions").outerHTML = `<div class="ns-consent-done">${decided.includes("allow") ? "✓ You said yes" : "✕ You said no"}</div>`;
      resolve(decided);
    });
  });
  // The runtime asks for each centre by itself. The questions of one moment go on one card, and the clock of the message stops while it is open.
  engine.requestConsent = (info, composition) => new Promise((resolve, reject) => {
    batch.push({ info, resolve, reject });
    if (batch.length > 1) return;
    setTimeout(async () => {
      const items = batch.filter(known);
      batch.filter((item) => !known(item)).forEach((item) => item.resolve("decline"));
      batch = [];
      if (!items.length) return;
      try {
        const decided = await engine.askVisitor(() => answers(items), composition);
        items.forEach((item, i) => {
          desk.mark(item.info.peerOrigin, decided[i] === "allow" ? "asked" : "no");
          item.resolve(decided[i]);
        });
      } catch (error) { items.forEach((item) => item.reject(error)); }
    }, 50);
  });
}

/* ---- The agents ---- */
const names = await partners();
const isCentre = (name) => names.some((item) => name === `scan_times_${item.key}`);
let asksAll = false;
const engine = await Assistant.start({
  base: new URL("./", import.meta.url).href,
  greeting: "I ask the scan centres' own agents what they can do for all your patients together. Press the button above, or write to me what matters to you.",
  calls: {
    // The button always means the same, so the first step needs no model.
    start: (text) => { asksAll = text === ASK_ALL; return asksAll ? { name: "website_get_rescue_need", args: {} } : null; },
    // The model writes the question once, and every centre gets the same words.
    also: (name, args, offered) => (asksAll && isCentre(name) ? offered.filter((one) => isCentre(one) && one !== name && desk.centres.some((item) => one === `scan_times_${item.key}`)).map((one) => ({ name: one, args })) : []),
    goesOn: isCentre, // A centre's answer is only the first half: the plans are compared then.
  },
  notLookedUp: () => "I could not find that out, so I won't guess. Please ask me again, or press the button above.",
});

if (engine) {
  askOnce(engine);
  const { actions } = engine;
  const execute = actions.execute.bind(actions);
  actions.execute = async (plan, ...more) => {
    const receipts = await execute(plan, ...more);
    const [{ entry }] = plan;
    const [receipt] = receipts ?? [];
    if (entry.name === "get_group_offer" && receipt?.status === "succeeded") {
      const { ok, reason, group_fee: fee, usual_fee: usual, extra_times: times, most_patients: most, valid_until: until } = receipt.result;
      desk.keep(receipt.slyData);
      const rupees = (text = "") => text.replace("₹", "");
      desk.mark(new URL(entry.base).origin, "offer", { ok, reason, fee: rupees(fee), usual: rupees(usual), times, most, until });
    }
    return receipts;
  };
  const runTurn = engine.runTurn.bind(engine);
  engine.runTurn = async (...turn) => {
    working = true;
    const { comparison } = desk; // An earlier one stays in view while the manager asks something else.
    const known = JSON.stringify(desk.offers);
    draw();
    try {
      const result = await runTurn(...turn);
      // A model may forget to compare. The offers are here, so the page does it.
      if (JSON.stringify(desk.offers) !== known && desk.comparison === comparison) await desk.compare();
      return result;
    } finally {
      working = false;
      desk.rest();
    }
  };
}
part("ask").addEventListener("click", () => {
  const box = part("ns-input");
  box.value = ASK_ALL;
  part("ns-send").click();
});
await desk.open(names);
startGlass();
