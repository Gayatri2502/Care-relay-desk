/**
 * The care network's records: providers, patients, bookings, notes and tasks. The patient, the
 * provider and the HQ panels all read and change them here, so all three always agree.
 *
 * Everything stays in this browser, so each visitor has a private demo. To share one network
 * between devices, replace #read and #write with calls to a server. The rules can stay.
 *
 * A refused change returns { ok: false, reason, field } and changes nothing.
 */
import { DEPARTMENTS } from "../../../shared/departments.js";
import { MINUTE } from "../../../shared/time.js";
import { ACTIVE, freeTimes, match, usualDelay } from "./matching.js";
import { HOME, KINDS, newState, place } from "./seed.js";

export const KEY = "care-network-v1";
export const ANSWER_MIN = 10; // A provider has this long to answer. Then the patient can ask the next one.
export const STAGES = { applied: "Applied", checking: "Checking", verified: "Verified", live: "Live", paused: "Paused" };
export const CHECKS = { registration: "The registration number is valid", address: "The address is right", services: "The services match the licence" };
const NEXT = { applied: ["checking"], checking: ["verified", "applied"], verified: ["live", "checking"], live: ["paused"], paused: ["live", "checking"] };
const STALE = 12 * 60 * MINUTE;
const MAX_OPEN = 5;

const refuse = (reason, field = "") => ({ ok: false, reason, field });
const words = (value, most) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const whole = (value) => (/^\d+$/.test(String(value ?? "").trim()) ? Number(value) : NaN);
const between = (value, low, high) => value >= low && value <= high;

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

export class Network extends EventTarget {
  constructor({ storage = safeStorage(), clock = Date.now } = {}) {
    super();
    Object.assign(this, { storage, clock });
    this.#load();
    // Another panel of this browser changed something.
    globalThis.addEventListener?.("storage", (event) => { if (event.key === KEY || event.key === null) { this.#load(); this.#tell(); } });
  }

  #tell() { this.dispatchEvent(new Event("change")); }

  #load() {
    let state = null;
    try { state = JSON.parse(this.storage.getItem(KEY)); } catch { /* damaged: start again */ }
    // A demo that nobody used gets fresh times, so its "today" is not last week.
    const stale = state && !state.touched && this.clock() - state.madeAt > STALE;
    if (state?.version !== 1 || stale) {
      state = newState(this.clock(), state?.centre ?? HOME);
      this.#write(state);
    }
    this.state = state;
  }

  #write(state) {
    try { this.storage.setItem(KEY, JSON.stringify(state)); } catch (error) { console.error("The demo could not be saved", error); }
  }

  /** One change at a time, on the newest records, even with two panels open. */
  #change(work) {
    const run = () => {
      this.#load();
      const draft = structuredClone(this.state);
      this.#expire(draft);
      const answer = work(draft);
      if (!answer.ok) return answer;
      draft.touched = true;
      draft.log = draft.log.slice(-200);
      this.state = draft;
      this.#write(draft);
      this.#tell();
      return answer;
    };
    return globalThis.navigator?.locks ? navigator.locks.request(KEY, run) : Promise.resolve().then(run);
  }

  #log(draft, who, text) { draft.log.push({ at: this.clock(), who, text }); }
  #id(prefix) { return `${prefix}-${crypto.randomUUID().slice(0, 8)}`; }

  /** A request that nobody answered in time is closed, and counts against the provider. */
  #expire(draft) {
    for (const booking of draft.bookings) {
      if (booking.status !== "requested" || booking.answerBy > this.clock()) continue;
      booking.status = "expired";
      const provider = draft.providers.find((item) => item.id === booking.providerId);
      if (provider) provider.refused += 1;
      this.#log(draft, provider?.name ?? "A provider", "Did not answer a request in time");
    }
  }

  /** Closes late requests. The panels call it every few seconds. */
  async tick() {
    if (!this.state.bookings.some((item) => item.status === "requested" && item.answerBy <= this.clock())) return;
    const { touched } = this.state;
    await this.#change((draft) => { draft.touched = touched; return { ok: true }; });
  }

  /* ---- Reading ---- */
  get zone() { return this.state.centre.zone; }
  get centre() { return this.state.centre; }
  get providers() { return this.state.providers.map((item) => place(item, this.centre)); }
  provider(id) { return this.providers.find((item) => item.id === id) ?? null; }
  patient(id) { return this.state.patients.find((item) => item.id === id) ?? null; }
  booking(id) { return this.state.bookings.find((item) => item.id === id) ?? null; }
  bookingsOf(field, id) { return this.state.bookings.filter((item) => item[field] === id).sort((a, b) => a.slotStart - b.slotStart); }

  /** The patients that one provider may see: only those who asked it for a visit. */
  patientsOf(providerId) {
    const ids = new Set(this.state.bookings.filter((item) => item.providerId === providerId).map((item) => item.patientId));
    return this.state.patients.filter((item) => ids.has(item.id));
  }

  search({ service, from, radiusKm, prefer, tried }) {
    return match({ providers: this.providers, bookings: this.state.bookings, service, from, now: this.clock(), zone: this.zone, radiusKm, prefer, tried });
  }

  timesOf(providerId, { from, limit = 12, except } = {}) {
    const provider = this.provider(providerId);
    return provider ? freeTimes(provider, { now: this.clock(), zone: this.zone, bookings: this.state.bookings, from, limit, except }) : [];
  }

  /* ---- The patient ---- */
  savePatient({ id, name, age, language, phone, prefer }) {
    return this.#change((draft) => {
      const record = { name: words(name, 60), age: whole(age), language: words(language, 30), phone: words(phone, 20), prefer: Object.hasOwn(KINDS, prefer) ? prefer : "" };
      if (record.name.length < 2) return refuse("Please type a name with at least 2 letters.", "name");
      if (!between(record.age, 0, 120)) return refuse("Please type an age from 0 to 120.", "age");
      if (record.phone && !/^\+?[\d\s-]{6,20}$/.test(record.phone)) return refuse("Please use digits only, or leave it empty.", "phone");
      let patient = draft.patients.find((item) => item.id === id);
      if (id && !patient) return refuse("This profile does not exist any more.");
      if (patient) Object.assign(patient, record);
      else draft.patients.push(patient = { id: this.#id("u"), ...record, since: this.clock() });
      this.#log(draft, "A patient", id ? "Changed a profile" : "Registered");
      return { ok: true, patient };
    });
  }

  /** Asks a provider for a time. It is booked only when the provider accepts. */
  request({ patientId, providerId, service, slotStart, travelMin, tried = [] }) {
    return this.#change((draft) => {
      const patient = draft.patients.find((item) => item.id === patientId);
      const provider = draft.providers.find((item) => item.id === providerId);
      if (!patient) return refuse("Please choose who the visit is for.");
      if (provider?.stage !== "live" || !provider.available) return refuse("This provider is not taking patients right now. Nothing was booked.");
      if (!provider.services.includes(service)) return refuse("This provider does not offer that type of care. Nothing was booked.");
      const open = draft.bookings.filter((item) => item.patientId === patientId && ACTIVE.includes(item.status));
      if (open.some((item) => item.slotStart === slotStart)) return refuse("There is already a visit at that time. Nothing was booked.");
      if (open.length >= MAX_OPEN) return refuse(`You have ${MAX_OPEN} open visits. Please cancel one first.`);
      const problem = this.#timeProblem(draft, provider, slotStart, travelMin);
      if (problem) return refuse(problem);
      const now = this.clock();
      const booking = {
        id: this.#id("b"), patientId, providerId, service, slotStart, status: "requested", askedAt: now,
        answerBy: Math.min(now + ANSWER_MIN * MINUTE, slotStart), travelMin, delayMin: usualDelay(provider), tried: [...tried], reason: "",
      };
      draft.bookings.push(booking);
      this.#log(draft, "A patient", `Asked ${provider.name} for a visit`);
      return { ok: true, booking };
    });
  }

  #timeProblem(draft, provider, slotStart, travelMin, except = null) {
    const now = this.clock();
    const free = freeTimes(provider, { now, zone: draft.centre.zone, bookings: draft.bookings, from: slotStart, except })[0] === slotStart;
    if (!free) return "That time has just been taken. Nothing was booked. Please choose another.";
    if (now + travelMin * MINUTE > slotStart) return "You cannot get there in time any more. Nothing was booked. Please choose another.";
    return "";
  }

  reschedule(id, slotStart) {
    return this.#change((draft) => {
      const booking = draft.bookings.find((item) => item.id === id);
      if (!["requested", "accepted"].includes(booking?.status)) return refuse("This visit cannot be moved any more.");
      const provider = draft.providers.find((item) => item.id === booking.providerId);
      if (provider?.stage !== "live" || !provider.available) return refuse("This provider is not taking new times right now. Your old time is unchanged.");
      if (slotStart === booking.slotStart) return refuse("This is the time you already have.");
      const problem = this.#timeProblem(draft, provider, slotStart, booking.travelMin, id);
      if (problem) return refuse(problem.replace("Nothing was booked.", "Your old time is unchanged."));
      Object.assign(booking, { slotStart, status: "requested", askedAt: this.clock(), answerBy: Math.min(this.clock() + ANSWER_MIN * MINUTE, slotStart) });
      this.#log(draft, "A patient", `Asked ${provider.name} for a new time`);
      return { ok: true, booking };
    });
  }

  cancel(id) {
    return this.#change((draft) => {
      const booking = draft.bookings.find((item) => item.id === id);
      if (!["requested", "accepted"].includes(booking?.status)) return refuse("This visit cannot be cancelled any more.");
      booking.status = "cancelled";
      this.#log(draft, "A patient", "Cancelled a visit");
      return { ok: true, booking };
    });
  }

  /* ---- The provider ---- */
  /** answer is accepted, declined, arrived, completed or missed. Only the next step is allowed. */
  answer(id, providerId, answer, { reason = "", late = "0" } = {}) {
    return this.#change((draft) => {
      const booking = draft.bookings.find((item) => item.id === id && item.providerId === providerId);
      const provider = draft.providers.find((item) => item.id === providerId);
      const allowed = { requested: ["accepted", "declined"], accepted: ["arrived", "missed"], arrived: ["completed"] }[booking?.status] ?? [];
      if (!allowed.includes(answer)) return refuse("This visit has changed. Please look at it again.");
      if (answer === "completed") {
        const minutes = whole(late);
        if (!between(minutes, 0, 240)) return refuse("Please type the minutes, from 0 to 240.", "late");
        provider.delays = [...provider.delays, minutes].slice(-20);
      }
      if (answer === "accepted") provider.accepted += 1;
      if (answer === "declined") { provider.refused += 1; booking.reason = words(reason, 120); }
      booking.status = answer;
      this.#log(draft, provider.name, { accepted: "Accepted a visit", declined: "Said no to a visit", arrived: "Checked a patient in", completed: "Finished a visit", missed: "Marked a visit as missed" }[answer]);
      return { ok: true, booking };
    });
  }

  setAvailable(providerId, available) {
    return this.#change((draft) => {
      const provider = draft.providers.find((item) => item.id === providerId);
      if (!provider) return refuse("This profile does not exist any more.");
      provider.available = Boolean(available);
      this.#log(draft, provider.name, available ? "Is taking new patients again" : "Stopped taking new patients");
      return { ok: true };
    });
  }

  /** Closes or opens one time in the provider's day. */
  toggleTime(providerId, slotStart) {
    return this.#change((draft) => {
      const provider = draft.providers.find((item) => item.id === providerId);
      if (!provider || !Number.isFinite(slotStart)) return refuse("This time does not exist any more.");
      if (draft.bookings.some((item) => item.providerId === providerId && item.slotStart === slotStart && ACTIVE.includes(item.status))) return refuse("A patient has this time. Answer that visit first.");
      const closed = provider.closed.filter((at) => at > this.clock());
      provider.closed = closed.includes(slotStart) ? closed.filter((at) => at !== slotStart) : [...closed, slotStart];
      return { ok: true };
    });
  }

  addNote({ providerId, patientId, text }) {
    return this.#change((draft) => {
      const note = words(text, 300);
      if (!note) return refuse("Please write something first.", "text");
      if (!draft.bookings.some((item) => item.providerId === providerId && item.patientId === patientId)) return refuse("This patient has no visit here.");
      draft.notes.push({ id: this.#id("n"), providerId, patientId, text: note, at: this.clock() });
      return { ok: true };
    });
  }

  addTask({ providerId, patientId, text, days }) {
    return this.#change((draft) => {
      const task = words(text, 160);
      if (!task) return refuse("Please write what has to be done.", "text");
      if (!between(whole(days), 0, 60)) return refuse("Please choose when it is due.", "days");
      if (!draft.bookings.some((item) => item.providerId === providerId && item.patientId === patientId)) return refuse("Please choose one of your patients.", "patientId");
      draft.tasks.push({ id: this.#id("t"), providerId, patientId, text: task, due: this.clock() + whole(days) * 24 * 60 * MINUTE, done: false });
      return { ok: true };
    });
  }

  setTask(id, providerId, done) {
    return this.#change((draft) => {
      const task = draft.tasks.find((item) => item.id === id && item.providerId === providerId);
      if (!task) return refuse("This follow-up does not exist any more.");
      task.done = Boolean(done);
      return { ok: true };
    });
  }

  /* ---- Profiles: HQ makes and changes them. A provider changes its own, or asks to join. ---- */
  saveProvider(values, { by = "HQ" } = {}) {
    return this.#change((draft) => {
      const old = values.id ? draft.providers.find((item) => item.id === values.id) : null;
      if (values.id && !old) return refuse("This profile does not exist any more.");
      const services = [values.services ?? []].flat().filter((id) => DEPARTMENTS.some((item) => item.id === id));
      const record = {
        kind: values.kind, name: words(values.name, 80), area: words(values.area, 80), about: words(values.about, 240), services,
        fee: whole(values.fee), opens: values.opens, closes: values.closes, slotMin: whole(values.slotMin), noticeMin: whole(values.noticeMin),
      };
      if (!Object.hasOwn(KINDS, record.kind)) return refuse("Please choose a type.", "kind");
      if (record.name.length < 3) return refuse("Please type a name with at least 3 letters.", "name");
      if (draft.providers.some((item) => item !== old && item.name.toLowerCase() === record.name.toLowerCase())) return refuse("Another profile already has this name.", "name");
      if (!services.length) return refuse("Please choose at least one type of care.", "services");
      if (!between(record.fee, 0, 100_000)) return refuse("Please type a fee from 0 to 100000.", "fee");
      for (const field of ["opens", "closes"]) if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(record[field] ?? "")) return refuse("Please choose a time.", field);
      if (![15, 20, 30, 60].includes(record.slotMin)) return refuse("Please choose how long a visit is.", "slotMin");
      if (!between(record.noticeMin, 0, 1440)) return refuse("Please type the minutes, from 0 to 1440.", "noticeMin");
      if (values.km !== undefined) {
        const km = Number(values.km);
        if (String(values.km).trim() === "" || !between(km, 0, 60)) return refuse("Please type a distance from 0 to 60 km.", "km");
        const angle = { E: 0, NE: 45, N: 90, NW: 135, W: 180, SW: 225, S: 270, SE: 315 }[values.side];
        if (angle === undefined) return refuse("Please choose a direction.", "side");
        record.east = Number((Math.cos((angle * Math.PI) / 180) * km).toFixed(3));
        record.north = Number((Math.sin((angle * Math.PI) / 180) * km).toFixed(3));
      }
      let provider = old;
      if (old) Object.assign(old, record);
      else {
        provider = { id: this.#id("p"), east: 0, north: 0, ...record, available: true, closed: [], delays: [], accepted: 0, refused: 0, checks: [], stage: "applied", since: this.clock() };
        draft.providers.push(provider);
      }
      this.#log(draft, by === "HQ" ? "HQ" : record.name, old ? `Changed the profile of ${record.name}` : by === "HQ" ? `Made a profile for ${record.name}` : "Asked to join the network");
      return { ok: true, provider };
    });
  }

  /** Moves a provider along the pipeline. "Verified" needs every check. */
  setStage(id, stage, checks = []) {
    return this.#change((draft) => {
      const provider = draft.providers.find((item) => item.id === id);
      if (!provider) return refuse("This profile does not exist any more.");
      if (!NEXT[provider.stage].includes(stage)) return refuse(`A profile cannot go from ${STAGES[provider.stage]} to ${STAGES[stage] ?? "there"}.`);
      if (provider.stage === "checking" && stage === "verified") {
        if (!Object.keys(CHECKS).every((check) => [checks].flat().includes(check))) return refuse("Please finish every check first.", "checks");
        provider.checks = Object.keys(CHECKS);
      }
      if (stage === "checking") provider.checks = [];
      provider.stage = stage;
      this.#log(draft, "HQ", `Moved ${provider.name} to ${STAGES[stage]}`);
      return { ok: true };
    });
  }

  nextStages(provider) { return NEXT[provider.stage]; }

  removeProvider(id) {
    return this.#change((draft) => {
      const provider = draft.providers.find((item) => item.id === id);
      if (!provider) return refuse("This profile does not exist any more.");
      const open = draft.bookings.filter((item) => item.providerId === id && ACTIVE.includes(item.status)).length;
      if (open) return refuse(`${open === 1 ? "One patient still has" : `${open} patients still have`} a visit there. Pause it instead, until those visits are over.`);
      draft.providers = draft.providers.filter((item) => item !== provider);
      draft.tasks = draft.tasks.filter((item) => item.providerId !== id);
      // Past visits stay in the figures, so they keep the name.
      for (const booking of draft.bookings) if (booking.providerId === id) booking.providerName = provider.name;
      this.#log(draft, "HQ", `Removed ${provider.name}`);
      return { ok: true };
    });
  }

  /** Puts the invented network around a new centre. Open visits end, because every distance changes. */
  moveTo({ lat, lon, label, zone }) {
    return this.#change((draft) => {
      if (!between(lat, -85, 85) || !between(lon, -180, 180)) return refuse("That place is not on the map.");
      for (const booking of draft.bookings) if (ACTIVE.includes(booking.status)) booking.status = "cancelled";
      draft.centre = { lat, lon, label, zone, moved: true };
      this.#log(draft, "HQ", "Moved the demo network");
      return { ok: true };
    });
  }

  async reset() {
    this.state = newState(this.clock());
    this.#write(this.state);
    this.#tell();
    return { ok: true };
  }
}
