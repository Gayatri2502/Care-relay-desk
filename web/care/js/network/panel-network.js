/**
 * One panel's link to the server. It holds only what the server lets this panel see, and it
 * asks the server for every change.
 *
 * The browser keeps the demo's records as one encrypted text. Only the server can open it, so no
 * panel can read another panel's records there. The sign-in is in a cookie that no script can read.
 */
import { Records, nothing } from "./records.js";

export const KEY = "care-records-v2";
const LOST = "We could not reach the website. Please check your connection and try again.";

/** Browser storage, or this page's memory when the browser blocks it. */
export function safeStorage() {
  try {
    localStorage.setItem("probe", "1");
    localStorage.removeItem("probe");
    return localStorage;
  } catch {
    const memory = new Map();
    return { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value), removeItem: (key) => memory.delete(key) };
  }
}

const post = (address, body) => fetch(address, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });

export class PanelNetwork extends Records {
  session = null; // { who, user, name, temporary, until }
  demo = []; // Public demo accounts of this panel, for its sign-in page.
  ready = false;
  problem = "";
  #ahead = 0; // The server's clock minus this device's clock.
  #turn = Promise.resolve();

  constructor(panel, { storage = safeStorage(), send = post, now = Date.now } = {}) {
    super();
    Object.assign(this, { panel, storage, send, now });
    this.clock = () => this.now() + this.#ahead;
    globalThis.addEventListener?.("storage", (event) => { if (event.key === KEY || event.key === null) this.look(); }); // Another tab changed something.
  }

  /** One question at a time, on the newest records, even with two tabs open. */
  do(name, details = {}) {
    const run = () => this.#ask(name, details);
    if (globalThis.navigator?.locks) return navigator.locks.request(KEY, run);
    return (this.#turn = this.#turn.then(run));
  }
  look() { return this.do("look"); }

  async #ask(name, details) {
    let reply;
    try {
      const response = await this.send(`/api/care/${this.panel}`, { ...details, do: name, records: this.storage.getItem(KEY) ?? "" });
      if (!response.ok) {
        const reason = response.status < 600 && response.headers.get("content-type")?.startsWith("text/plain") ? await response.text() : "";
        return this.#fail(reason && reason !== "Not found" ? reason : "Sign-in is not working right now. Please try again in a moment.");
      }
      reply = await response.json();
    } catch {
      return this.#fail(LOST);
    }
    if (reply.records) this.storage.setItem(KEY, reply.records);
    this.#ahead = reply.now - this.now();
    Object.assign(this, { state: { ...nothing(), ...reply.view }, session: reply.session, demo: reply.demo, ready: true, problem: "" });
    this.dispatchEvent(new Event("change"));
    return reply.answer;
  }

  #fail(reason) {
    this.problem = reason;
    if (!this.ready) this.dispatchEvent(new Event("change"));
    return { ok: false, reason, field: "" };
  }

  /** Called every few seconds: closes late requests, and takes everything off the screen when the session is over. */
  async tick() {
    const now = this.clock();
    const over = this.session && this.session.until <= now;
    if (over) Object.assign(this, { session: null, state: { ...nothing(), centre: this.centre } });
    if (over || this.state.bookings.some((item) => item.status === "requested" && item.answerBy <= now)) await this.look();
  }
}
