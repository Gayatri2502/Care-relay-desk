/**
 * One panel's link to the server. It holds only what the server lets this panel see, and it
 * asks the server for every change.
 *
 * Three things keep the screen fast, and none of them can show a wrong result for long:
 *   - The last public answer is kept, so a page has something to show before the server speaks.
 *     Nothing about a person is kept.
 *   - A small change can come with a guess. It shows at once, and it goes away again when the
 *     server says no. Bookings never use a guess: they show the server's own answer.
 *   - A page that somebody looks at asks for news by itself, so all panels stay in step.
 *
 * The sign-in is in a cookie that no script can read. Without a database, the browser also keeps
 * the demo's records, as one encrypted text that only the server can open.
 */
import { Records, nothing } from "./records.js";

export const KEY = "care-records-v2";
const CACHE = "care-public-v3";
const LOST = "We could not reach the website. Please check your connection and try again.";
const NEWS = 15_000; // How often a visible page asks for news.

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
  code = ""; // Opens the same demo on another device. Empty without a database.
  ready = false; // There is something to show.
  fresh = false; // The server has answered.
  problem = "";
  #ahead = 0; // The server's clock minus this device's clock.
  #turn = Promise.resolve();
  #said = nothing(); // The server's last answer, without guesses.
  #guesses = new Set();
  #asking = 0;
  #askedAt = 0;
  #stale = false;

  constructor(panel, { storage = safeStorage(), send = post, now = Date.now, locks = globalThis.navigator?.locks } = {}) {
    super();
    Object.assign(this, { panel, storage, send, now, locks });
    this.clock = () => this.now() + this.#ahead;
    this.#recall();
  }

  /**
   * Asks the server for a change, or for a look. One question at a time, so the answers arrive in
   * order. Tabs wait for each other only while the browser itself keeps the records. "guess" gets the records, and shows the likely result at once.
   */
  do(name, details = {}, guess = null) {
    if (guess) { this.#guesses.add(guess); this.#show(); }
    this.#asking += 1;
    const run = () => this.#ask(name, details, guess).finally(() => { this.#asking -= 1; });
    const answer = this.#turn.then(() => (this.locks && !this.code ? this.locks.request(KEY, run) : run()));
    this.#turn = answer.catch(() => {});
    return answer;
  }
  look() { return this.do("look"); }

  async #ask(name, details, guess) {
    let reply;
    this.#askedAt = this.now();
    try {
      const response = await this.send(`/api/care/${this.panel}`, { ...details, do: name, records: this.storage.getItem(KEY) ?? "" });
      if (!response.ok) {
        const reason = response.status < 600 && response.headers.get("content-type")?.startsWith("text/plain") ? await response.text() : "";
        return this.#fail(name, guess, reason && reason !== "Not found" ? reason : "This is not working right now. Please try again in a moment.");
      }
      reply = await response.json();
    } catch {
      return this.#fail(name, guess, LOST);
    }
    if (reply.records) this.storage.setItem(KEY, reply.records);
    else if (reply.code) this.storage.removeItem(KEY);
    this.#ahead = reply.now - this.now();
    this.#stale = false;
    this.#guesses.delete(guess);
    this.#said = { ...nothing(), ...reply.view };
    Object.assign(this, { session: reply.session, demo: reply.demo, code: reply.code ?? "", ready: true, fresh: true, problem: "" });
    this.#remember();
    this.#show();
    if (name !== "look" && reply.answer.ok) this.#channel?.postMessage(name);
    return reply.answer;
  }

  /** The answer got lost, so nobody knows what the server did. The next look finds out. */
  #fail(name, guess, reason) {
    this.problem = reason;
    if (name !== "look" || !this.fresh) this.#stale = true; // Also a page that has never had an answer keeps trying by itself.
    this.#guesses.delete(guess);
    if (guess || !this.fresh) this.#show();
    return { ok: false, reason, field: "" };
  }

  /** The server's answer, with the changes on top that are still on their way. */
  #show() {
    let state = this.#said;
    if (this.#guesses.size) {
      state = structuredClone(state);
      for (const guess of this.#guesses) guess(state);
    }
    this.state = state;
    this.dispatchEvent(new Event("change"));
  }

  /* ---- The first screen, before the server answers ---- */
  #remember() {
    if (this.panel !== "patient" && this.session) return this.#keep({ signedIn: true });
    const { centre, providers, bookings } = this.#said;
    const open = this.panel === "patient" ? { centre, providers: providers.filter((item) => item.stage === "live"), bookings: bookings.filter((item) => !item.patientId) } : { centre };
    return this.#keep({ signedIn: Boolean(this.session), demo: this.demo, view: open });
  }
  #keep(value) {
    const text = JSON.stringify(value);
    const key = `${CACHE}-${this.panel}`;
    if (this.storage.getItem(key) === text) return;
    try { this.storage.setItem(key, text); } catch { /* storage is full: the next visit waits for the server */ }
  }
  #recall() {
    try {
      const kept = JSON.parse(this.storage.getItem(`${CACHE}-${this.panel}`));
      if (!kept) return;
      this.expected = kept.signedIn; // Someone was signed in here, so the page waits with the sign-in form.
      if (!kept.view) return;
      this.#said = this.state = { ...nothing(), ...kept.view };
      this.demo = kept.demo ?? [];
      this.ready = !kept.signedIn || this.panel === "patient";
    } catch { /* unreadable: the server answers soon */ }
  }

  /* ---- News from the other panels ---- */
  #channel = null;
  /** For a page with a screen: other tabs tell it at once, and the server tells it every few seconds. */
  follow() {
    if (globalThis.BroadcastChannel) {
      this.#channel = new BroadcastChannel("care-demo");
      this.#channel.onmessage = () => { this.#stale = true; this.#news(); };
    }
    document.addEventListener("visibilitychange", () => this.#news(3000));
    addEventListener("focus", () => this.#news(3000));
    addEventListener("online", () => this.#news());
    setInterval(() => { if (this.#stale || (this.session && this.code)) this.#news(NEWS); }, 5000);
    return this.look();
  }
  #news(age = 0) {
    if (document.hidden || this.#asking || (!this.#stale && this.now() - this.#askedAt < age)) return;
    this.look();
  }

  /** Called every few seconds: closes late requests, and takes everything off the screen when the session is over. */
  async tick() {
    const now = this.clock();
    const over = this.session && this.session.until <= now;
    if (over) {
      this.#said = this.state = { ...nothing(), centre: this.centre };
      this.session = null;
    }
    if (over || (!this.#asking && this.state.bookings.some((item) => item.status === "requested" && item.answerBy <= now))) await this.look();
  }
}

/** Changes one record in the guess of a panel. */
export const change = (list, id, values) => (state) => { Object.assign(state[list].find((item) => item.id === id) ?? {}, values); };

