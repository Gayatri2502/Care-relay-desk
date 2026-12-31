import { India } from "./india.js";
import { soundsLikeEmergency } from "./safety.js";

const refuse = (reason) => ({ ok: false, reason });
const OK = { ok: true };
export const OPEN = ["waiting", "booked"];

/** Calls the site's own server. A refusal comes back as { ok: false, reason }. */
async function callServer(action, body) {
  try {
    const response = await fetch(`/api/patient?do=${action}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
    if (response.ok) return { ok: true, ...(await response.json()) };
    const reason = response.status < 600 && response.headers.get("content-type")?.startsWith("text/plain") ? await response.text() : "";
    return { ...refuse(reason && reason !== "Not found" ? reason : "Sign-in is not working right now. Please try again in a moment."), status: response.status };
  } catch {
    return refuse("We could not reach the website. Please check your connection and try again.");
  }
}

/**
 * Sign-in with an ID, and the Hospitals tab: choose a PIN code, find a hospital and ask
 * it for a visit. The page's buttons and the assistant call the same methods.
 */
export class HospitalVisit {
  /** "changed" is called after every change. "call" and "india" can be replaced in tests. */
  constructor(changed, { call = callServer, india = new India() } = {}) {
    Object.assign(this, { changed, call, india });
    this.#clear();
  }

  #clear() {
    this.step = "loading"; // loading | id | code | pin | list | ask | visits | offline
    this.patient = null;
    this.requests = [];
    this.demoPatients ??= [];
    this.challenge = null; // { phone_ends, demo_code }
    this.place = null;
    this.found = null; // { radius, hospitals }
    this.department = "";
    this.search = "";
    this.shown = 8;
    this.chosen = null;
    this.draft = {};
    this.problem = ""; // Said next to the field that needs a change.
    this.notice = "";
  }

  #go(step) {
    this.step = step;
    this.problem = "";
    this.changed(true);
    return OK;
  }

  #refuse(answer, field = "") {
    if (answer.status === 401) {
      this.#clear();
      this.notice = answer.reason;
      this.ended = true;
      this.onEnd?.(answer.reason);
      this.open();
      return answer;
    }
    this.problem = answer.reason;
    this.problemField = field;
    this.changed(false);
    return answer;
  }

  /** The number of steps done, for the progress line. */
  get stage() { return { list: 1, pin: 1, ask: 1, visits: 2 }[this.step] ?? 0; }

  /**
   * Opens the tab where the visitor left it. The site has one sign-in: "who" is the sign-in name
   * that the other tabs have, and this tab opens the same patient's record.
   */
  open() {
    this.opening ??= this.#open().finally(() => { this.opening = null; });
    return this.opening;
  }

  async #open() {
    await this.ready?.(this.ended); // Who is signed in on the other tabs?
    this.ended = false;
    const wanted = this.who?.() ?? null;
    if (this.patient && (!wanted || this.patient.user === wanted)) return this.changed(true);
    if (!wanted && ["id", "code"].includes(this.step)) return this.changed(true);
    const { notice } = this;
    this.#clear();
    this.notice = notice;
    this.changed(true);
    const me = await this.call("me");
    if (!me.ok) {
      this.problem = me.reason;
      this.step = "offline";
      return this.changed(true);
    }
    this.demoPatients = me.demo_patients ?? this.demoPatients;
    if ((this.who?.() ?? null) !== wanted) return this.#open(); // Somebody signed in or out meanwhile.
    if (!wanted) return me.signed_in ? this.#welcome(me) : this.#go("id");
    if (me.signed_in && me.patient.user === wanted) return this.#welcome(me);
    const own = this.demoPatients.find((item) => item.user === wanted);
    if (own) return this.useDemoPatient(own.id);
    if (me.signed_in) await this.call("signout", {});
    return this.#go("id"); // Someone who registered here has no health ID yet.
  }

  #welcome({ patient, requests, today, demo_patients: demoPatients = [] }) {
    Object.assign(this, { patient, requests, today, demoPatients, challenge: null, notice: "" });
    this.onPatient?.(patient);
    return this.#go("pin");
  }

  async start({ id }) {
    this.draft.id = id;
    // Checked here too, so an Aadhaar number never leaves this page.
    if (/^\d{12}$/.test(String(id).replace(/[\s-]/g, ""))) {
      this.draft.id = "";
      return this.#refuse(refuse("That looks like an Aadhaar number. Please don't enter it here. Use your health ID, which has 14 digits."), "patient-id");
    }
    const answer = await this.call("start", { id });
    if (!answer.ok) return this.#refuse(answer, "patient-id");
    this.challenge = answer;
    this.draft = {};
    return this.#go("code");
  }

  /** Opens a demo patient with one press: the first one, or the one that was chosen. */
  async useDemoPatient(id = this.demoPatients[0]?.id) {
    const answer = await this.call("demo", { id });
    if (!answer.ok) {
      if (this.step === "loading") this.step = "id";
      return this.#refuse(answer);
    }
    return this.#welcome(answer);
  }

  useDemoCode() { return this.verify({ code: this.challenge.demo_code }); }

  async verify({ code }) {
    const answer = await this.call("verify", { code });
    if (answer.ok) return this.#welcome(answer);
    if (answer.status === 410) {
      this.challenge = null;
      this.step = "id";
    }
    return this.#refuse(answer, answer.status === 410 ? "patient-id" : "patient-code");
  }

  back(step) {
    if (step === "id") this.challenge = null;
    if (step === "list" && !this.place) return this.#go("pin");
    return this.#go(step);
  }

  /** Clears everything about the patient from the page, even if the server does not answer. */
  async signOut() {
    const { notice, patient } = this;
    this.#clear();
    if (!patient) this.notice = notice; // Why the session ended is still news.
    this.changed(false);
    await this.call("signout", {});
    return OK;
  }

  /** Finds the place and its hospitals. The page and the assistant both use it. */
  async lookAround(pin, department = "") {
    if (!this.patient) return refuse("The visitor has not signed in.");
    const clean = String(pin ?? "").replace(/\s/g, "");
    if (!/^\d{6}$/.test(clean)) return refuse("A PIN code has 6 digits.");
    try {
      const place = await this.india.place(clean);
      if (!place) return refuse("We can't find that PIN code. Please check the number.");
      return { ok: true, place, found: await this.india.hospitals(place, department) };
    } catch (error) {
      console.error("The hospital list could not be read", error);
      return refuse("The hospital list didn't load. Please check your connection and try again.");
    }
  }

  async choosePin({ pin }) {
    this.draft.pin = pin;
    const answer = await this.lookAround(pin, this.department);
    if (!answer.ok) return this.#refuse(answer, "pin");
    Object.assign(this, { place: answer.place, found: answer.found, search: "", shown: 8 });
    return this.#go("list");
  }

  async chooseDepartment(department) {
    const answer = await this.lookAround(this.place.pin, department);
    if (!answer.ok) return this.#refuse(answer);
    Object.assign(this, { department, found: answer.found, shown: 8, problem: "" });
    this.changed(false);
    return OK;
  }

  /** Hospitals that match the words in the search box. */
  get matching() {
    const words = this.search.toLowerCase().split(/\s+/).filter(Boolean);
    return (this.found?.hospitals ?? []).filter(({ name }) => words.every((word) => name.toLowerCase().includes(word)));
  }

  searchFor(text) {
    this.search = text;
    this.shown = 8;
    this.changed(false, "rows");
    return OK;
  }

  showMore() {
    this.shown += 12;
    this.changed(false, "rows");
    return OK;
  }

  /** Makes sure that the list on the page holds this hospital, after a click on the map. */
  reveal(id) {
    const at = this.matching.findIndex((hospital) => hospital.id === id);
    if (at >= this.shown) {
      this.shown = at + 1;
      this.changed(false, "rows");
    }
  }

  askAbout(id) {
    const hospital = this.found?.hospitals.find((item) => item.id === id);
    if (!hospital) return refuse("That hospital is not in the list.");
    this.chosen = hospital;
    this.draft = { department: this.department || hospital.departments[0] || "general" };
    return this.#go("ask");
  }

  /** Sends the request. "waiting" is all we know until the hospital's desk answers. */
  async sendRequest({ department, day, part, note = "" }, hospital = this.chosen) {
    this.draft = { department, day, part, note };
    if (soundsLikeEmergency(note)) return { ...refuse("Your note sounds urgent, so nothing was sent. Call 112 now."), emergency: true };
    const answer = await this.call("request", {
      hospital: { id: hospital.id, name: hospital.name, phone: hospital.phone, distance_km: Number(hospital.km.toFixed(1)) }, department, day, part, note,
    });
    if (!answer.ok) return this.#refuse(answer, "note");
    this.requests = answer.requests;
    this.draft = {};
    this.place ??= (await this.lookAround(this.patient.pin)).place ?? null; // The assistant may be first.
    this.newest = answer.request.id;
    this.#go("visits");
    return { ok: true, request: answer.request };
  }

  async withdraw(id) {
    const answer = await this.call("withdraw", { id });
    if (!answer.ok) return this.#refuse(answer);
    this.requests = answer.requests;
    this.problem = "";
    this.changed(false);
    return OK;
  }

  /** Reads the hospitals' answers again. Says nothing if the network fails: the next try will do. */
  async refresh() {
    if (!this.patient) return OK;
    const me = await this.call("me");
    if (me.ok && !me.signed_in) return this.#refuse({ ...refuse("Your session has ended. Please sign in again."), status: 401 });
    if (me.ok && JSON.stringify(me.requests) !== JSON.stringify(this.requests)) {
      this.requests = me.requests;
      this.changed(false);
    }
    return OK;
  }
}
