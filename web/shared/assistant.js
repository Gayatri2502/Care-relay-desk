import { fewerCalls } from "./fewer-calls.js";
import { keepToFacts } from "./grounding.js";
import { esc } from "./html.js";
import { helpOwnKey } from "./own-key.js";
import { keepSpecRules } from "./spec-rules.js";
import { showSteps } from "./steps.js";

/**
 * Puts the official browser runtime into the page's #agent-app and adds this site's own
 * questions to the visitor. It follows the agentify-website skill's templates/site.js.
 *
 * Options, all but the greeting optional:
 *   base            the folder of the agent's own files, when it is not the site's top folder
 *   greeting        the first message once a model can answer
 *   dialogs         { action: { title, sentence, confirm, decline, declined } } for each action that
 *                   changes something. done(result) can add a line of the page's own after a yes
 *   reviewDetails   (action, args) => { label: value } or { refusal: reason }
 *   refuseContact   (info) => a reason to never contact another site with this request
 *   consentNote     (info) => a sentence for the card that asks before contact
 *   consentWords    (info) => { title, yes, no } for that card, in the site's own words
 *   onConsent       (info, allowed) => nothing: the visitor answered that card
 *   stopMessage     (text) => true when a message must not be sent to a model
 *   hand            the assistant's own pointer, see agent-hand.js
 *   prepare         (action, args) => nothing, or { refusal }: shows on the page what the visitor is about to be asked
 *   onNo            (action) => nothing: the visitor said no
 *   calls           { start, first, instead, goesOn, passOn, unfinished }: steps that need no AI model, see fewer-calls.js
 *   choices         () => [{ title, subtitle, value }]: buttons under the answer. "value" comes back to calls.start
 *   onAnswer        (text) => nothing: the visitor is about to read this answer
 *   notLookedUp     () => the answer to show when a model made one up, see grounding.js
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
        originUrl: options.base ?? base,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", base).href,
      });
      if (inspect) assistant.step = showSteps(engine, document.querySelector("#agent-app"));
      await helpOwnKey(engine, { ready, tell: (text) => assistant.say(text), step: (text) => assistant.step(text) });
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
    this.step = () => {}; // Writes one line for developers.
    this.refused = ""; // What the visitor just said no to, in the page's words.
    this.refusal = ""; // Why the site's own check said no, in words for the visitor.
  }

  attach(engine) {
    this.runtimeReview = engine.onActionConfirm;
    this.runtimeConsent = engine.onConsent;
    engine.onActionConfirm = (items) => this.review(items);
    engine.onConsent = (info) => this.consent(info);
    fewerCalls(engine, {
      ...this.options.calls,
      finished: () => (this.options.hand?.stopped ? "I stopped." : ""),
      refused: () => { const words = this.refusal; this.refusal = ""; return words; },
      step: (text) => this.step(text),
    });
    keepSpecRules(engine);
    keepToFacts(engine, {
      instead: () => this.options.notLookedUp?.() ?? "I could not find that on this website, so I won't guess. Please ask me again, or use the page itself.",
      onPage: () => document.body.innerText,
      refused: () => {
        const words = this.refused;
        this.refused = "";
        return words && `${words} Is there something else I can help you with?`;
      },
      held: (fact) => {
        this.step(`Answer held back: no result has "${fact}"`);
        console.info(`Answer held back: no result has "${fact}"`);
      },
    });
    this.#showWork(engine);
    if (this.options.stopMessage) this.#watchMessages();
    const { actions } = engine;
    const execute = actions.execute.bind(actions);
    actions.execute = async (plan, confirm, id) => {
      const receipts = await execute(plan, confirm, id);
      const [{ entry }] = plan;
      for (const { requestId, status, error } of receipts ?? []) this.step(`Receipt: ${entry.name} on ${new URL(entry.base).host}, ${entry.effect}, ${status}, ${requestId}${error ? `, ${error}` : ""}`);
      // Said by the page itself, so it is there even when a model forgets it.
      const [receipt] = receipts ?? [];
      const done = entry.effect !== "read" && receipt?.status === "succeeded" && receipt.result?.ok && this.options.dialogs?.[entry.name]?.done?.(receipt.result);
      if (done) this.say(done);
      return receipts;
    };
    // The runtime's own note says that only some actions ask. Here every change does.
    const describe = actions.onChange;
    actions.onChange = () => {
      describe?.();
      const [note, names] = document.querySelectorAll("#agent-app .ns-action-status p");
      if (!names?.textContent) return;
      note.textContent = "You confirm every action that changes something before it runs. Reading runs right away.";
      names.textContent = `Actions: ${[...actions.entries.values()].map(({ name, effect }) => `${name.replaceAll("_", " ")}${effect === "read" ? "" : " (asks you first)"}`).join(", ")}.`;
    };
    actions.onChange();
  }

  /** The pointer and the bar are there from the question to the answer. After Stop, nothing more runs. */
  #showWork(engine) {
    const { hand, onAnswer } = this.options;
    let done = false; // Something was booked or sent for this question.
    const { actions } = engine;
    if (hand) {
      const execute = actions.execute.bind(actions);
      actions.execute = async (...call) => {
        hand.check();
        const receipts = await execute(...call);
        done ||= call[0][0].entry.effect !== "read" && Boolean(receipts?.some(({ status, result }) => status === "unknown" || (status === "succeeded" && result?.ok)));
        return receipts;
      };
      hand.onStop = () => this.say("You stopped the assistant. The page is yours.");
    }
    const runTurn = engine.runTurn.bind(engine);
    engine.runTurn = async (...turn) => {
      done = false;
      hand?.start();
      try {
        const result = await runTurn(...turn);
        // A model may still say that it goes on. What was already booked stays in the answer.
        if (hand?.stopped && !done) {
          result.text = "I stopped, and nothing was booked or sent. Ask me again whenever you like.";
          delete result.presentation;
          const last = engine.history.at(-1);
          if (last?.role === "assistant") last.content = result.text;
        }
        const options = this.options.choices?.() ?? [];
        if (options.length && !result.presentation && !hand?.stopped) {
          result.presentation = { version: 1, components: [{ kind: "choice", id: "next", title: "Choose one, or just write to me", choosePrefix: "My choice", options }] };
        }
        onAnswer?.(result.text);
        return result;
      } finally {
        hand?.finish();
      }
    };
  }

  /** Runs before the runtime's own listeners, so a stopped message never reaches a model. */
  #watchMessages() {
    const app = document.querySelector("#agent-app");
    const check = (event) => {
      const box = app.querySelector("#ns-input");
      if (!box?.value.trim()) return;
      this.say("");
      if (!this.options.stopMessage(box.value)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    app.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && event.target.id === "ns-input") check(event);
    }, { capture: true });
    app.addEventListener("click", (event) => { if (event.target.closest("#ns-send")) check(event); }, { capture: true });
    app.addEventListener("submit", check, { capture: true });
  }

  /** Asks before an action that changes something. The site's own check comes first. */
  async review(items) {
    const { dialogs = {} } = this.options;
    const own = (item) => item.origin === location.origin && Object.hasOwn(dialogs, item.action);
    if (items.length > 1 && items.some(own)) {
      throw new Error("Nothing ran. An action that changes something needs its own question, so ask for it on its own.");
    }
    if (!own(items[0])) return this.runtimeReview(items);
    const [item] = items;
    const { refusal, say = "", ...details } = this.options.reviewDetails?.(item.action, item.arguments) ?? {};
    // A question would offer a button that cannot work. The agent gets the reason instead.
    this.refusal = say;
    if (refusal) throw new Error(refusal);
    const shown = await this.options.prepare?.(item.action, item.arguments);
    if (shown?.refusal) {
      this.refusal = shown.say ?? "";
      throw new Error(shown.refusal);
    }
    const question = ask(dialogs[item.action], details, item);
    const yes = await (this.options.hand?.waiting(question) ?? question);
    this.step(`Visitor's answer: ${yes ? "yes" : "no"} to ${item.action} on ${new URL(item.origin).host}`);
    // Said by the page itself, so it is true whatever a model says next.
    const no = yes ? "" : dialogs[item.action].declined ?? "You said no, so nothing was done.";
    this.say(no);
    this.refused = item.effect === "irreversible" ? no : "";
    if (!yes) this.options.onNo?.(item.action);
    focusChat();
    return yes;
  }

  /** One line above the chat, in the page's own words. It goes when the visitor writes again. */
  say(text) {
    const status = document.querySelector("#assistant-status");
    status.textContent = text;
    status.hidden = !text;
    status.classList.toggle("notice", Boolean(text));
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
        // The exact question, for visitors who want to see what leaves this page.
        const request = card.querySelector(".ns-consent-req");
        if (request) {
          const more = document.createElement("details");
          more.className = "small ns-consent-more";
          more.innerHTML = "<summary>What exactly we ask them</summary>";
          request.before(more);
          more.append(request);
        }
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
    const decision = await (this.options.hand?.waiting(answer) ?? answer);
    this.step(`Visitor's answer: ${decision} for ${info.peerOrigin}`);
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
