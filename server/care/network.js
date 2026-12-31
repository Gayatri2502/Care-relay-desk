/**
 * The care network's rules: what the patient, the provider and HQ may change. Every change is
 * made here, on the server. panels.js decides who is asking, and what each panel gets to see.
 *
 * A refused change returns { ok: false, reason, field } and changes nothing.
 */
import { DEPARTMENTS } from "../../web/shared/departments.js";
import { MINUTE } from "../../web/shared/time.js";
import { ACTIVE, ALL_DAYS, BOOK_DAYS, DAY, doctorOf, openTimes, usualDelay } from "../../web/care/js/network/matching.js";
import { CHECKS, KINDS, NEXT, Records, STAGES } from "../../web/care/js/network/records.js";
import { VERSION, newState } from "./seed.js";

export const ANSWER_MIN = 10; // A provider has this long to answer. Then the patient can ask the next one.
const STALE = 12 * 60 * MINUTE;
export const CALL_MIN = 10; // Headquarters has this long to answer a call-back request. Then its page marks it as late.
const MAX_OPEN = 5;

const refuse = (reason, field = "") => ({ ok: false, reason, field });
const words = (value, most) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const whole = (value) => (/^\d+$/.test(String(value ?? "").trim()) ? Number(value) : NaN);
const between = (value, low, high) => value >= low && value <= high;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const GONE = "This profile does not exist any more.";

export class Network extends Records {
  /** Without records, or with ones from an older version, the demo starts new. */
  constructor({ state = null, clock = Date.now } = {}) {
    super();
    this.clock = clock;
    // A demo that nobody used gets fresh times, so its "today" is not last week.
    const stale = state && !state.touched && clock() - state.madeAt > STALE;
    this.isNew = state?.version !== VERSION || stale;
    this.state = this.isNew ? newState(clock(), state?.centre) : state;
  }

  /** Works on a copy, so a refused change leaves nothing behind. */
  async #change(work) {
    const draft = structuredClone(this.state);
    this.#expire(draft);
    const answer = work(draft);
    if (!answer.ok) return answer;
    draft.touched = true;
    draft.log = draft.log.slice(-400);
    this.state = draft;
    return answer;
  }

  /** For the rules in rescue.js: the same safe copy, history and log as every change here. */
  apply(work) {
    return this.#change((draft) => work(draft, { log: (...line) => this.#log(draft, ...line), mark: (...step) => this.#mark(...step), id: (prefix) => this.#id(prefix) }));
  }

  #log(draft, who, text, kind = "visit") { draft.log.push({ at: this.clock(), kind, who, text }); }
  #id(prefix) { return `${prefix}-${crypto.randomUUID().slice(0, 8)}`; }
  /** Every change of a visit's status or time, so all three panels can show the same history. */
  #mark(booking, status, by) {
    booking.status = status;
    booking.changes = [...(booking.changes ?? []), { at: this.clock(), status, slotStart: booking.slotStart, by }].slice(-10);
  }

  /** A request that nobody answered in time is closed, and counts against the provider. */
  #expire(draft) {
    for (const booking of draft.bookings) {
      if (booking.status !== "requested" || booking.answerBy > this.clock()) continue;
      this.#mark(booking, "expired", "");
      const provider = draft.providers.find((item) => item.id === booking.providerId);
      if (provider) provider.refused += 1;
      this.#log(draft, provider?.name ?? "A provider", "Did not answer a request in time");
    }
  }

  /** Closes late requests. */
  async tick() {
    if (!this.state.bookings.some((item) => item.status === "requested" && item.answerBy <= this.clock())) return;
    const { touched } = this.state;
    await this.#change(() => ({ ok: true }));
    this.state.touched = touched;
  }

  /* ---- The patient ---- */
  savePatient({ id, name, age, language, phone, prefer }, { by = "" } = {}) {
    return this.#change((draft) => {
      const record = { name: words(name, 60), age: whole(age), language: words(language, 30), phone: words(phone, 20), prefer: Object.hasOwn(KINDS, prefer) ? prefer : "" };
      if (record.name.length < 2) return refuse("Please type a name with at least 2 letters.", "name");
      if (!between(record.age, 0, 120)) return refuse("Please type an age from 0 to 120.", "age");
      if (record.phone && !/^\+?[\d\s-]{6,20}$/.test(record.phone)) return refuse("Please use digits only, or leave it empty.", "phone");
      let patient = draft.patients.find((item) => item.id === id);
      if (id && !patient) return refuse(GONE);
      if (patient) Object.assign(patient, record);
      else draft.patients.push(patient = { id: this.#id("u"), ...record, since: this.clock() });
      this.#log(draft, by || patient.name, by ? `Changed the details of ${patient.name}` : id ? "Changed their profile" : "Registered as a patient", "account");
      return { ok: true, patient };
    });
  }

  /**
   * Takes a free time with a doctor. A provider that confirms by itself books at once. The
   * others get a request, and it is booked only when they accept. No doctorId means anyone free.
   */
  request({ patientId, providerId, doctorId = "", service, slotStart, travelMin, tried = [] }) {
    return this.#change((draft) => {
      const patient = draft.patients.find((item) => item.id === patientId);
      const provider = draft.providers.find((item) => item.id === providerId);
      if (!patient) return refuse("Please choose who the visit is for.");
      if (provider?.stage !== "live" || !provider.available) return refuse("This provider is not taking patients right now. Nothing was booked.");
      if (!provider.services.includes(service)) return refuse("This provider does not offer that type of care. Nothing was booked.");
      const open = draft.bookings.filter((item) => item.patientId === patientId && ACTIVE.includes(item.status));
      if (open.some((item) => item.slotStart === slotStart)) return refuse("There is already a visit at that time. Nothing was booked.");
      if (open.length >= MAX_OPEN) return refuse(`You have ${MAX_OPEN} open visits. Please cancel one first.`);
      const { doctor, problem } = this.#freeDoctor(draft, provider, { doctorId, service, slotStart, travelMin });
      if (problem) return refuse(problem);
      const now = this.clock();
      const booking = {
        id: this.#id("b"), patientId, providerId, doctorId: doctor.id, doctorName: doctor.name, service, slotStart, askedAt: now,
        answerBy: Math.min(now + ANSWER_MIN * MINUTE, slotStart), travelMin, delayMin: usualDelay(provider), tried: [...tried], reason: "", changes: [],
      };
      this.#hold(booking, provider);
      draft.bookings.push(booking);
      this.#log(draft, patient.name, `${provider.instant ? "Booked" : "Asked for"} a visit with ${doctor.name} at ${provider.name}`);
      return { ok: true, booking };
    });
  }

  /** Booked at once, or waiting for the provider. */
  #hold(booking, provider) {
    this.#mark(booking, provider.instant ? "accepted" : "requested", "patient");
    if (provider.instant) provider.accepted += 1;
  }

  /** The doctor who is free at that time, or the reason why nobody is. */
  #freeDoctor(draft, provider, { doctorId, service, slotStart, travelMin, except = null }) {
    const now = this.clock();
    const [first] = openTimes(provider, { now, zone: draft.centre.zone, bookings: draft.bookings, from: slotStart, except, service, doctorId, ahead: BOOK_DAYS * DAY });
    if (first?.at !== slotStart) return { problem: "That time has just been taken. Nothing was booked. Please choose another." };
    if (now + travelMin * MINUTE > slotStart) return { problem: "You cannot get there in time any more. Nothing was booked. Please choose another." };
    return { doctor: first.doctors[0], problem: "" };
  }

  reschedule(id, patientId, slotStart, doctorId = "") {
    return this.#change((draft) => {
      const booking = draft.bookings.find((item) => item.id === id && item.patientId === patientId);
      if (!["requested", "accepted"].includes(booking?.status)) return refuse("This visit cannot be moved any more.");
      const provider = draft.providers.find((item) => item.id === booking.providerId);
      if (provider?.stage !== "live" || !provider.available) return refuse("This provider is not taking new times right now. Your old time is unchanged.");
      const wanted = doctorId || booking.doctorId;
      if (slotStart === booking.slotStart && wanted === booking.doctorId) return refuse("This is the time you already have.");
      if (draft.bookings.some((item) => item !== booking && item.patientId === patientId && item.slotStart === slotStart && ACTIVE.includes(item.status))) return refuse("You have another visit at that time. Your old time is unchanged.");
      const { doctor, problem } = this.#freeDoctor(draft, provider, { doctorId: wanted, service: booking.service, slotStart, travelMin: booking.travelMin, except: id });
      if (problem) return refuse(problem.replace("Nothing was booked.", "Your old time is unchanged."));
      if (booking.status === "accepted" && provider.instant) provider.accepted -= 1; // It is counted again below.
      Object.assign(booking, { slotStart, doctorId: doctor.id, doctorName: doctor.name, askedAt: this.clock(), answerBy: Math.min(this.clock() + ANSWER_MIN * MINUTE, slotStart) });
      this.#hold(booking, provider);
      this.#log(draft, draft.patients.find((item) => item.id === patientId).name, `${provider.instant ? "Moved" : "Asked to move"} a visit at ${provider.name}`);
      return { ok: true, booking };
    });
  }

  /** "who" is the patient's id, or HQ. */
  cancel(id, who, { byHQ = false, reason = "" } = {}) {
    return this.#change((draft) => {
      const booking = draft.bookings.find((item) => item.id === id && (byHQ || item.patientId === who));
      if (!["requested", "accepted"].includes(booking?.status)) return refuse("This visit cannot be cancelled any more.");
      if (byHQ) booking.reason = words(reason, 120);
      this.#mark(booking, "cancelled", byHQ ? "HQ" : "patient");
      const patient = draft.patients.find((item) => item.id === booking.patientId)?.name ?? "A patient";
      this.#log(draft, byHQ ? "HQ" : patient, `Cancelled a visit${byHQ ? ` of ${patient}` : ""} at ${draft.providers.find((item) => item.id === booking.providerId)?.name ?? booking.providerName ?? "a provider"}`);
      return { ok: true, booking };
    });
  }

  /* ---- Call-back requests: from the Clinics tab to headquarters ---- */
  askCallback(patientId) {
    return this.#change((draft) => {
      const patient = draft.patients.find((item) => item.id === patientId);
      if (!patient) return refuse(GONE);
      if (draft.callbacks.some((item) => item.patientId === patientId && item.status === "waiting")) return refuse("A callback is already requested.");
      const now = this.clock();
      draft.callbacks = [...draft.callbacks, { id: this.#id("c"), patientId, askedAt: now, callBy: now + CALL_MIN * MINUTE, status: "waiting", answeredAt: null }].slice(-100);
      this.#log(draft, patient.name, "Asked for a call back", "callback");
      return { ok: true };
    });
  }

  answerCallback(id) {
    return this.#change((draft) => {
      const callback = draft.callbacks.find((item) => item.id === id);
      if (callback?.status !== "waiting") return refuse("This request was answered already.");
      Object.assign(callback, { status: "answered", answeredAt: this.clock() });
      this.#log(draft, "HQ", `Answered the call-back request of ${draft.patients.find((item) => item.id === callback.patientId)?.name ?? "a patient"}`, "callback");
      return { ok: true };
    });
  }

  /* ---- The provider ---- */
  /** answer is accepted, declined, arrived, completed or missed. Only the next step is allowed. */
  answer(id, providerId, answer, { reason = "", late = "0" } = {}) {
    return this.#change((draft) => {
      const booking = draft.bookings.find((item) => item.id === id && item.providerId === providerId);
      const provider = draft.providers.find((item) => item.id === providerId);
      const allowed = { requested: ["accepted", "declined"], accepted: ["arrived", "missed", "declined"], arrived: ["completed"] }[booking?.status] ?? [];
      if (!allowed.includes(answer)) return refuse("This visit has changed. Please look at it again.");
      if (answer === "missed" && booking.slotStart > this.clock()) return refuse("This visit has not started yet, so nobody missed it.");
      if (answer === "completed") {
        const minutes = whole(late);
        if (!between(minutes, 0, 240)) return refuse("Please type the minutes, from 0 to 240.", "late");
        provider.delays = [...provider.delays, minutes].slice(-20);
      }
      if (answer === "accepted") provider.accepted += 1;
      if (answer === "declined") {
        if (booking.status === "accepted") provider.accepted -= 1; // A yes that was taken back.
        provider.refused += 1;
        booking.reason = words(reason, 120);
      }
      this.#mark(booking, answer, "provider");
      const patient = draft.patients.find((item) => item.id === booking.patientId)?.name ?? "a patient";
      this.#log(draft, provider.name, { accepted: `Accepted the visit of ${patient}`, declined: `Said no to the visit of ${patient}`, arrived: `Checked ${patient} in`, completed: `Finished the visit of ${patient}`, missed: `Marked the visit of ${patient} as missed` }[answer]);
      return { ok: true, booking };
    });
  }

  setAvailable(providerId, available) {
    return this.#change((draft) => {
      const provider = draft.providers.find((item) => item.id === providerId);
      if (!provider) return refuse(GONE);
      provider.available = Boolean(available);
      this.#log(draft, provider.name, available ? "Is taking new patients again" : "Stopped taking new patients", "provider");
      return { ok: true };
    });
  }

  /** Closes or opens one time of one doctor. */
  toggleTime(providerId, slotStart, doctorId = "") {
    return this.#change((draft) => {
      const provider = draft.providers.find((item) => item.id === providerId);
      const doctor = provider && doctorOf(provider, doctorId);
      if (!doctor || !Number.isFinite(slotStart)) return refuse("This time does not exist any more.");
      if (draft.bookings.some((item) => item.providerId === providerId && (item.doctorId ?? "") === doctorId && item.slotStart === slotStart && ACTIVE.includes(item.status))) return refuse("A patient has this time. Answer that visit first.");
      const keeper = doctorId ? doctor : provider; // A provider who works alone keeps its own closed times.
      const closed = keeper.closed.filter((at) => at > this.clock());
      keeper.closed = closed.includes(slotStart) ? closed.filter((at) => at !== slotStart) : [...closed, slotStart];
      return { ok: true };
    });
  }

  /** Adds a doctor, or changes one. */
  saveDoctor(providerId, values) {
    return this.#change((draft) => {
      const provider = draft.providers.find((item) => item.id === providerId);
      if (!provider) return refuse(GONE);
      if (provider.kind === "doctor") return refuse("You work alone, so your profile holds your hours.");
      const old = values.id ? provider.doctors.find((item) => item.id === values.id) : null;
      if (values.id && !old) return refuse("This doctor is not in the list any more.");
      const record = {
        name: words(values.name, 60), opens: values.opens, closes: values.closes,
        services: provider.services.filter((id) => [values.services ?? []].flat().includes(id)),
        days: ALL_DAYS.filter((day) => [values.days ?? []].flat().map(Number).includes(day)),
      };
      if (record.name.length < 3) return refuse("Please type a name with at least 3 letters.", "name");
      if (provider.doctors.some((item) => item !== old && item.name.toLowerCase() === record.name.toLowerCase())) return refuse("Another doctor here already has this name.", "name");
      if (!record.services.length) return refuse("Please choose at least one type of care.", "services");
      if (!record.days.length) return refuse("Please choose at least one day.", "days");
      for (const field of ["opens", "closes"]) if (!CLOCK.test(record[field] ?? "")) return refuse("Please choose a time.", field);
      if (provider.doctors.length >= 30 && !old) return refuse("This list is full.");
      if (old) Object.assign(old, record);
      else {
        // The first doctor takes over the visits that the provider had without one.
        const doctor = { id: this.#id("d"), ...record, active: true, closed: [] };
        if (!provider.doctors.length) for (const item of draft.bookings) if (item.providerId === providerId && !item.doctorId) Object.assign(item, { doctorId: doctor.id, doctorName: doctor.name });
        provider.doctors.push(doctor);
      }
      this.#log(draft, provider.name, old ? `Changed the hours of ${record.name}` : `Added ${record.name}`, "provider");
      return { ok: true };
    });
  }

  /** A doctor who is away gets no new visits. The booked ones stay. */
  setDoctor(providerId, id, active) {
    return this.#change((draft) => {
      const provider = draft.providers.find((item) => item.id === providerId);
      const doctor = provider?.doctors.find((item) => item.id === id);
      if (!doctor) return refuse("This doctor is not in the list any more.");
      doctor.active = Boolean(active);
      this.#log(draft, provider.name, `${doctor.name} ${active ? "is taking visits again" : "is away"}`, "provider");
      return { ok: true };
    });
  }

  removeDoctor(providerId, id) {
    return this.#change((draft) => {
      const provider = draft.providers.find((item) => item.id === providerId);
      const doctor = provider?.doctors.find((item) => item.id === id);
      if (!doctor) return refuse("This doctor is not in the list any more.");
      const open = draft.bookings.filter((item) => item.doctorId === id && ACTIVE.includes(item.status)).length;
      if (open) return refuse(`${open === 1 ? "One patient still has" : `${open} patients still have`} a visit with ${doctor.name}. Mark the doctor as away instead, until those visits are over.`);
      if (provider.doctors.length === 1) return refuse("This is the only doctor. Please add another one first.");
      provider.doctors = provider.doctors.filter((item) => item !== doctor);
      this.#log(draft, provider.name, `Removed ${doctor.name}`, "provider");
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
      if (values.id && !old) return refuse(GONE);
      const services = [values.services ?? []].flat().filter((id) => DEPARTMENTS.some((item) => item.id === id));
      const record = {
        kind: values.kind, name: words(values.name, 80), area: words(values.area, 80), about: words(values.about, 240), services,
        fee: whole(values.fee), opens: values.opens, closes: values.closes, slotMin: whole(values.slotMin), noticeMin: whole(values.noticeMin), instant: String(values.instant) !== "false",
        stepFree: String(values.stepFree) === "true", // Only a clear yes counts.
      };
      if (!Object.hasOwn(KINDS, record.kind)) return refuse("Please choose a type.", "kind");
      if (record.name.length < 3) return refuse("Please type a name with at least 3 letters.", "name");
      if (draft.providers.some((item) => item !== old && item.name.toLowerCase() === record.name.toLowerCase())) return refuse("Another profile already has this name.", "name");
      if (!services.length) return refuse("Please choose at least one type of care.", "services");
      if (!between(record.fee, 0, 100_000)) return refuse("Please type a fee from 0 to 100000.", "fee");
      for (const field of ["opens", "closes"]) if (!CLOCK.test(record[field] ?? "")) return refuse("Please choose a time.", field);
      if (![15, 20, 30, 60].includes(record.slotMin)) return refuse("Please choose how long a visit is.", "slotMin");
      if (!between(record.noticeMin, 0, 1440)) return refuse("Please type the minutes, from 0 to 1440.", "noticeMin");
      const lost = old?.doctors.find((item) => !item.services.some((id) => services.includes(id)));
      if (lost) return refuse(`${lost.name} works here only for care that you took off the list. Please change or remove that doctor first.`, "services");
      if (values.km !== undefined) {
        const km = Number(values.km);
        if (String(values.km).trim() === "" || !between(km, 0, 60)) return refuse("Please type a distance from 0 to 60 km.", "km");
        const angle = { E: 0, NE: 45, N: 90, NW: 135, W: 180, SW: 225, S: 270, SE: 315 }[values.side];
        if (angle === undefined) return refuse("Please choose a direction.", "side");
        record.east = Number((Math.cos((angle * Math.PI) / 180) * km).toFixed(3));
        record.north = Number((Math.sin((angle * Math.PI) / 180) * km).toFixed(3));
      }
      let provider = old;
      if (old) {
        Object.assign(old, record);
        for (const doctor of old.doctors) doctor.services = doctor.services.filter((id) => services.includes(id));
      } else {
        provider = { id: this.#id("p"), east: 0, north: 0, ...record, doctors: [], things: [], available: true, closed: [], delays: [], accepted: 0, refused: 0, checks: [], stage: "applied", since: this.clock() };
        draft.providers.push(provider);
      }
      this.#log(draft, by === "HQ" ? "HQ" : record.name, old ? `Changed the profile of ${record.name}` : by === "HQ" ? `Made a profile for ${record.name}` : "Asked to join the network", "provider");
      return { ok: true, provider };
    });
  }

  /** Moves a provider along the pipeline. "Verified" needs every check. */
  setStage(id, stage, checks = []) {
    return this.#change((draft) => {
      const provider = draft.providers.find((item) => item.id === id);
      if (!provider) return refuse(GONE);
      if (!NEXT[provider.stage].includes(stage)) return refuse(`A profile cannot go from ${STAGES[provider.stage]} to ${STAGES[stage] ?? "there"}.`);
      if (provider.stage === "checking" && stage === "verified") {
        if (!Object.keys(CHECKS).every((check) => [checks].flat().includes(check))) return refuse("Please finish every check first.", "checks");
        provider.checks = Object.keys(CHECKS);
      }
      if (stage === "checking") provider.checks = [];
      provider.stage = stage;
      this.#log(draft, "HQ", `Moved ${provider.name} to ${STAGES[stage]}`, "provider");
      return { ok: true };
    });
  }

  removeProvider(id) {
    return this.#change((draft) => {
      const provider = draft.providers.find((item) => item.id === id);
      if (!provider) return refuse(GONE);
      const open = draft.bookings.filter((item) => item.providerId === id && ACTIVE.includes(item.status)).length;
      if (open) return refuse(`${open === 1 ? "One patient still has" : `${open} patients still have`} a visit there. Pause it instead, until those visits are over.`);
      draft.providers = draft.providers.filter((item) => item !== provider);
      draft.tasks = draft.tasks.filter((item) => item.providerId !== id);
      draft.accounts = draft.accounts.filter((item) => item.who !== id);
      draft.sessions = draft.sessions.filter((item) => item.who !== id);
      // Past visits stay in the figures, so they keep the name.
      for (const booking of draft.bookings) if (booking.providerId === id) booking.providerName = provider.name;
      this.#log(draft, "HQ", `Removed ${provider.name}`, "provider");
      return { ok: true };
    });
  }

  /**
   * Puts the invented network around a new centre. Open visits end, because every distance
   * changes. So nobody may do it while another person has a visit that they asked for.
   */
  moveTo({ lat, lon, label, zone }, patientId = null) {
    return this.#change((draft) => {
      const others = draft.bookings.some((item) => item.id.startsWith("b-") && item.patientId !== patientId && ACTIVE.includes(item.status));
      if (others) return refuse("Another patient in this demo has an open visit, and moving would end it. Please use the demo's place.");
      if (!between(lat, -85, 85) || !between(lon, -180, 180)) return refuse("That place is not on the map.");
      try { new Intl.DateTimeFormat("en", { timeZone: zone }); } catch { return refuse("We don't know the time zone of that place."); }
      for (const booking of draft.bookings) if (ACTIVE.includes(booking.status)) this.#mark(booking, "cancelled", "HQ");
      // The plans after a breakdown were for the old distances.
      for (const rescue of draft.rescues.filter((item) => item.status !== "closed")) {
        const provider = draft.providers.find((item) => item.id === rescue.providerId);
        for (const thing of provider?.things ?? []) thing.down = false;
        for (const doctor of provider?.doctors ?? []) if (rescue.paused.includes(doctor.id)) doctor.active = true;
      }
      draft.rescues = [];
      draft.centre = { lat, lon, label: words(label, 80), zone, moved: true };
      this.#log(draft, "HQ", "Moved the demo network", "provider");
      return { ok: true };
    });
  }

  async reset() {
    this.state = newState(this.clock());
    return { ok: true };
  }
}
