import { esc } from "./html.js";

/**
 * Puts the official browser runtime into the page's #agent-app and adds this site's own
 * questions to the visitor. It follows the agentify-website skill's templates/site.js.
 *
 * Options, all but the greeting optional:
 *   greeting        the first message once a model can answer
 *   dialogs         { action: { title, sentence, confirm, decline } } for each action that
 *                   cannot be undone
 *   reviewDetails   (action, args) => { label: value } or { refusal: reason }
 *   refuseContact   (info) => a reason to never contact another site with this request
 *   consentNote     (info) => a sentence for the card that asks before contact
 *   consentWords    (info) => { title, yes, no } for that card, in the site's own words
 *   onConsent       (info, allowed) => nothing: the visitor answered that card
 *   stopMessage     (text) => true when a message must not be sent to a model
 */
export class Assistant {
  static async start(options) {
    const assistant = new Assistant(options);
    const status = document.querySelector("#assistant-status");
    // ?inspect=1 also shows the agents, their messages and the model settings.
    const inspect = new URLSearchParams(location.search).has("inspect");
    document.body.classList.toggle("inspect", inspect);
    try {
      // The runtime is about 40 files. The page and its buttons come first.
      await quiet();
      const base = new URL("../", import.meta.url).href;
      // The site pays for the model on its own server. Without that, patients see no
      // assistant at all, instead of one that cannot answer.
      const ready = (await fetch(new URL("/api/models", location.origin))).ok;
      const { boot } = await import("../runtime/index.js");
      const { engine } = await boot("#agent-app", {
        originUrl: base,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", base).href,
      });
      assistant.attach(engine);
      status.textContent = ready ? "" : "The assistant is not switched on: this site's server has no AI key yet.";
      status.hidden = ready;
      document.querySelector("#ns-msgs .ns-msg.bot").textContent = options.greeting;
      document.querySelector("#ns-input").placeholder = "Type your question";
      document.querySelector("#ns-input").setAttribute("aria-label", "Your question");
      document.body.classList.toggle("can-ask", ready || inspect);
      return engine;
    } catch (error) {
      status.textContent = "The assistant did not load. You can still use the page.";
      console.error("The assistant could not start", error);
      return null;
    }
  }

  constructor(options) {
    this.options = options;
  }

  attach(engine) {
    this.runtimeReview = engine.onActionConfirm;
    this.runtimeConsent = engine.onConsent;
    engine.onActionConfirm = (items) => this.review(items);
    engine.onConsent = (info) => this.consent(info);
    if (this.options.stopMessage) this.#watchMessages();
  }

  /** Runs before the runtime's own listeners, so a stopped message never reaches a model. */
  #watchMessages() {
    const app = document.querySelector("#agent-app");
    const check = (event) => {
      const box = app.querySelector("#ns-input");
      if (!box?.value.trim() || !this.options.stopMessage(box.value)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    app.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && event.target.id === "ns-input") check(event);
    }, { capture: true });
    app.addEventListener("click", (event) => { if (event.target.closest("#ns-send")) check(event); }, { capture: true });
    app.addEventListener("submit", check, { capture: true });
  }

  /** Asks before an action that cannot be undone. The site's own check comes first. */
  async review(items) {
    const { dialogs = {} } = this.options;
    const own = (item) => item.origin === location.origin && Object.hasOwn(dialogs, item.action);
    if (items.length > 1 && items.some(own)) {
      throw new Error("Nothing ran. An action that cannot be undone needs its own question, so ask for it on its own.");
    }
    if (!own(items[0])) return this.runtimeReview(items);
    const [item] = items;
    const { refusal, ...details } = this.options.reviewDetails?.(item.action, item.arguments) ?? {};
    // A question would offer a button that cannot work. The agent gets the reason instead.
    if (refusal) throw new Error(refusal);
    const yes = await ask(dialogs[item.action], details, item);
    focusChat();
    return yes;
  }

  /** Asks before another site is contacted. */
  async consent(info) {
    const refusal = this.options.refuseContact?.(info);
    if (refusal) throw new Error(refusal);
    const answer = this.runtimeConsent(info);
    const card = [...document.querySelectorAll("#ns-msgs .ns-consent")].at(-1);
    const title = card?.querySelector(".ns-consent-title");
    if (title) {
      const words = this.options.consentWords?.(info);
      if (words) {
        title.textContent = words.title;
        // The site's address stays in view, so visitors know who will be asked.
        card.querySelector(".ns-consent-sub").textContent = info.peerOrigin;
        card.querySelector(".ns-consent-req")?.remove();
        card.querySelector('[data-d="allow"]').textContent = words.yes;
        card.querySelector('[data-d="decline"]').textContent = words.no;
        card.querySelector('[data-d="always"]').remove();
      }
      const note = this.options.consentNote?.(info);
      if (note) {
        const line = document.createElement("p");
        line.className = "ns-consent-note";
        line.textContent = note;
        card.querySelector(".ns-consent-actions").before(line);
      }
      card.setAttribute("role", "group");
      card.setAttribute("aria-label", title.textContent);
      // Enter cannot press a title, so a stray Enter answers nothing.
      const active = document.activeElement;
      if (!active || active === document.body || active.closest("#agent-app")) {
        title.tabIndex = -1;
        title.focus();
      }
      card.scrollIntoView({ block: "nearest" });
    }
    const decision = await answer;
    this.options.onConsent?.(info, decision === "allow" || decision === "always");
    focusChat();
    return decision;
  }
}

/** When the page has loaded and has nothing urgent to do, or two seconds after that. */
const quiet = () => new Promise((done) => {
  const soon = () => (window.requestIdleCallback ? requestIdleCallback(done, { timeout: 2000 }) : setTimeout(done, 200));
  if (document.readyState === "complete") soon();
  else addEventListener("load", soon, { once: true });
});

function focusChat() {
  if (!document.activeElement || document.activeElement === document.body) document.querySelector("#ns-input")?.focus();
}

/** One question with its details and the exact call. Only the confirm button means yes. */
function ask(words, details, item) {
  const dialog = document.createElement("dialog");
  dialog.className = "sheet glass thick review";
  dialog.setAttribute("aria-labelledby", "review-title");
  dialog.innerHTML = `<div class="stack">
    <h2 id="review-title" tabindex="-1" autofocus>${esc(words.title)}</h2>
    <p>${esc(words.sentence)}</p>
    <dl class="card facts">${Object.entries(details).map(([label, value]) => `<dt>${esc(label)}</dt><dd class="num">${esc(value)}</dd>`).join("")}</dl>
    <details class="small"><summary>What exactly is sent</summary><pre>${esc(`${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`)}</pre></details>
    <div class="actions"><button class="button primary" type="button" value="confirm">${esc(words.confirm)}</button><button class="button" type="button" value="decline">${esc(words.decline)}</button></div>
  </div>`;
  if (!Object.keys(details).length) dialog.querySelector("dl").remove();
  document.body.append(dialog);
  return new Promise((resolve) => {
    dialog.addEventListener("click", (event) => {
      const button = event.target.closest("button[value]");
      if (button) dialog.close(button.value);
    });
    // Escape closes with no value, which means no.
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue === "confirm");
    });
    dialog.showModal();
  });
}
