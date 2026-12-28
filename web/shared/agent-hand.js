/**
 * The assistant's own pointer. While the assistant works, the visitor sees a second pointer with
 * its own icon go to each button and press it, and a bar that says so, with a Stop button.
 *
 * A page can't move the visitor's mouse, so this one is drawn. It only shows a press: the code
 * then calls the same method of the page that the button names (site-actions.js), so what happens
 * never depends on where the pointer is.
 *
 * While the pointer moves, any press or Escape gives the page back to the visitor. Nothing is
 * booked after that, and the assistant can't go on before the next question.
 */
export const STOPPED = "The visitor stopped the assistant and uses the page now. Do nothing more, call no tool, and say only that you stopped.";

/** Thrown at the next step after the visitor stopped the assistant. */
export class Stopped extends Error {
  constructor() { super(STOPPED); this.name = "Stopped"; }
}

/** For tests and for a page without a pointer: every step runs at once and shows nothing. */
export const STILL = {
  stopped: false, run: (steps) => steps(), check() {}, point: async () => false, press: async () => false, offer: async () => {}, waiting: (answer) => answer,
};

const ARROW = "M5 3.2v17.1c0 .8 1 1.200 1.500.6l4.300-4.900 6.600-.4c.8 0 1.100-1 .5-1.500L6.300 2.500C5.800 2.100 5 2.500 5 3.200Z";
const SPARK = "m22.500 15.500 1.200 3.300 3.300 1.200-3.300 1.200-1.200 3.300-1.200-3.300-3.300-1.200 3.300-1.200Z";
const HTML = `
  <div class="agent-pointer" aria-hidden="true"><svg viewBox="0 0 28 28"><path class="arrow" d="${ARROW}"/><path class="spark" d="${SPARK}"/></svg><span class="agent-label"></span></div>
  <div class="agent-bar glass thick"><p role="status"></p><button class="button mini" type="button">Stop</button></div>`;

const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });

export class AgentHand {
  stopped = false;
  #working = false; // A question is being answered.
  #driving = 0; // Sequences on the page that run now.
  #asking = 0; // Questions that wait for the visitor.
  #at = null; // Where the tip is, in pixels of the window.
  #under = null; // The pop-up that was on top when the pointer was last put above it.
  #root = null;
  #offered = ""; // What the visitor should press.

  constructor() {
    // A press on the page or Escape takes the page back. That first press does nothing else.
    const take = (event) => {
      const button = this.#root?.querySelector(".agent-bar button");
      const onStop = event.type !== "keydown" && button && this.#isOn(button, event);
      if (!event.isTrusted || this.#asking || !(this.#driving || (onStop && this.#working))) return;
      if (event.type === "keydown" && event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.type === "pointerdown") this.#swallow();
      this.stop();
    };
    for (const type of ["pointerdown", "keydown"]) addEventListener(type, take, { capture: true });
  }

  /** A pop-up makes everything outside it deaf, so the Stop button is found by its place. */
  #isOn(element, { clientX, clientY }) {
    const box = element.getBoundingClientRect();
    return box.width > 0 && clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom;
  }

  #swallow() {
    const stop = (event) => { event.preventDefault(); event.stopImmediatePropagation(); };
    const types = ["mousedown", "pointerup", "mouseup", "click"];
    for (const type of types) addEventListener(type, stop, { capture: true });
    const end = () => { for (const type of types) removeEventListener(type, stop, { capture: true }); };
    addEventListener("click", () => setTimeout(end), { capture: true, once: true });
    setTimeout(end, 800);
  }

  #make() {
    if (this.#root) return;
    this.#root = document.createElement("div");
    this.#root.className = "agent-hand";
    this.#root.popover = "manual"; // The top layer, so it is above every pop-up.
    this.#root.innerHTML = HTML;
    document.body.append(this.#root);
    // With the keyboard. A press with the mouse was already taken above.
    this.#root.querySelector(".agent-bar button").addEventListener("click", () => this.stop());
  }

  get #pointer() { return this.#root.querySelector(".agent-pointer"); }
  #say(text) { this.#root.querySelector(".agent-bar p").textContent = text; }

  /** Above the newest pop-up. */
  #raise(again = false) {
    const top = [...document.querySelectorAll(":modal")].at(-1) ?? null;
    const open = this.#root.matches(":popover-open");
    if (open && top === this.#under && !again) return;
    const focused = this.#root.contains(document.activeElement);
    this.#under = top;
    if (open) this.#root.hidePopover();
    this.#root.showPopover();
    if (focused) this.#root.querySelector(".agent-bar button").focus({ preventScroll: true });
  }

  #mark() {
    const { classList } = document.body;
    classList.toggle("agent-on", this.#working && !this.#asking);
    classList.toggle("agent-driving", this.#driving > 0 && !this.#asking);
    this.#root?.classList.toggle("asking", this.#asking > 0);
  }

  /** The assistant begins with a question. The pointer leaves the chat's own button. */
  start() {
    this.#make();
    this.#root.classList.remove("offering");
    this.stopped = false;
    this.#working = true;
    const from = document.querySelector("#ns-send")?.getBoundingClientRect();
    this.#at = from?.width ? { x: from.left + from.width / 2, y: from.top + from.height / 2 } : { x: innerWidth / 2, y: innerHeight * 0.7 };
    this.#place(this.#at);
    this.#label("Thinking…");
    this.#say("The assistant is working");
    this.#raise();
    this.#mark();
  }

  /** The answer is there: the page is the visitor's again. */
  finish() {
    if (this.#offered && !this.stopped) return this.#idle();
    this.#working = false;
    this.#mark();
    if (this.#root?.matches(":popover-open")) this.#root.hidePopover();
    this.#under = null;
  }

  /** Points at something for the visitor to press, also when no question is being answered. "" ends it. */
  async offer(selector, text) {
    this.#offered = selector;
    if (!selector) return this.#working || this.finish();
    const own = !this.#working;
    if (own) this.start();
    this.#say("The assistant shows you what to do");
    try {
      await this.point(selector, text);
    } catch { /* The visitor was quicker. */ }
    if (own) this.#idle();
  }

  /** The pointer stays where it is, and the page is the visitor's. */
  #idle() {
    this.#working = false;
    this.#mark();
    this.#root.classList.add("asking", "offering");
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.finish();
    this.onStop?.();
  }

  check() { if (this.stopped) throw new Stopped(); }

  /** Some steps on the page. While they run, the visitor's first press stops them. */
  async run(steps) {
    this.check();
    if (!this.#working) return steps();
    const typing = document.activeElement?.id === "ns-input";
    this.#driving += 1;
    this.#say("The assistant is using this page");
    this.#mark();
    try {
      return await steps();
    } finally {
      this.#driving -= 1;
      this.#mark();
      if (!this.#driving && !this.stopped) {
        this.#say("The assistant is working");
        this.#label("Thinking…");
      }
      // On a phone the chat was away meanwhile, and lost the focus.
      if (typing && document.activeElement === document.body && !document.querySelector(":modal")) document.querySelector("#ns-input")?.focus({ preventScroll: true });
    }
  }

  /** Now it is the visitor's turn, until the promise settles. */
  async waiting(answer, text = "Your turn: please answer the question") {
    if (!this.#working) return answer;
    this.#asking += 1;
    this.#say(text);
    this.#mark();
    try {
      return await answer;
    } finally {
      this.#asking -= 1;
      this.#say("The assistant is working");
      this.#mark();
    }
  }

  #label(text) {
    const label = this.#root.querySelector(".agent-label");
    label.textContent = text;
    this.#pointer.classList.toggle("left", this.#at.x > innerWidth - 230);
  }

  #place({ x, y }) { this.#pointer.style.transform = `translate(${x}px, ${y}px)`; }

  /** The part of an element to press, or null when it can't be seen. */
  #find(selector) {
    const inside = [...document.querySelectorAll(":modal")].at(-1) ?? document;
    const element = [...inside.querySelectorAll(selector)].find((item) => item.checkVisibility?.({ visibilityProperty: true }) ?? true);
    return element ?? null;
  }

  #middle(element) {
    const box = element.getBoundingClientRect();
    if (!box.width) return null;
    return { x: Math.min(box.left + Math.min(box.width / 2, 120), innerWidth - 12), y: Math.min(Math.max(box.top + Math.min(box.height / 2, 60), 8), innerHeight - 24) };
  }

  /** Goes to an element and says what it is for. False when the page has no such element. */
  async point(selector, text) {
    this.check();
    if (!this.#working) return false;
    const element = this.#find(selector);
    if (!element) return false;
    element.scrollIntoView({ block: "nearest", inline: "nearest" });
    const to = this.#middle(element);
    if (!to) return false;
    this.#raise(Boolean(element.closest("[popover]")));
    const from = this.#at;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const time = calm ? 0 : Math.min(250 + Math.hypot(to.x - from.x, to.y - from.y) * 0.4, 600);
    this.#at = to;
    this.#label(text);
    if (time) this.#pointer.animate([{ transform: `translate(${from.x}px, ${from.y}px)` }, { transform: `translate(${to.x}px, ${to.y}px)` }], { duration: time, easing: "cubic-bezier(.3, .7, .2, 1)" });
    this.#place(to);
    await sleep(time + 120); // Not the animation's own end: a tab in the background never gets it.
    this.check();
    return true;
  }

  /** Goes there and shows a press. The caller then does what the button does. */
  async press(selector, text) {
    if (!await this.point(selector, text)) return false;
    this.#pointer.classList.remove("down");
    void this.#pointer.offsetWidth; // Starts the ripple again.
    this.#pointer.classList.add("down");
    await sleep(190);
    this.check();
    return true;
  }
}
