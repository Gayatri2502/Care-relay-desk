import { LIVE_LOCATION } from "../../shared/config.js";
import { departmentName } from "../../shared/departments.js";
import { timeIn, whenIn } from "../../shared/time-zone.js";
import { MINUTE } from "../../shared/time.js";
import { India, kmBetween } from "./india.js";
import { LiveLocation, placeMemory } from "./location.js";
import { ACTIVE, BOOK_DAYS, DAY, RADIUS_KM, byDay, dayNumber, doctorsOf, roadMinutes, whyFirst } from "./network/matching.js";
import { PanelNetwork } from "./network/panel-network.js";
import { standing } from "./network/rescue.js";
import { CHECK_IN_MIN } from "./reachability.js";

const refuse = (reason, field = "") => ({ ok: false, reason, field });
const OK = { ok: true };
const FAR_KM = 40; // Further from the network than this, and a search finds nothing.
const HOUR = 60 * MINUTE;
const GONE = "This provider is not taking patients any more. Nothing was booked.";

/** What somebody else did to a visit, for the small notice: [tone, words]. */
const NEWS = {
  accepted: (name, when) => ["good", `${name} confirmed your appointment: ${when}.`],
  declined: (name) => ["bad", `${name} declined your appointment. You can find another time under My visits.`],
  expired: (name) => ["bad", `${name} did not answer in time. You can find another time under My visits.`],
  arrived: (name) => ["good", `You are checked in at ${name}.`],
  completed: (name) => ["good", `Your appointment at ${name} is completed.`],
  missed: (name) => ["bad", `${name} marked your appointment as missed.`],
  cancelled: (name, when) => ["bad", `Your appointment at ${name}, ${when}, was cancelled by headquarters.`],
};

/**
 * The Book and My visits tabs: who is signed in, where they are, what they need, and their
 * visits. The page's buttons and the assistant call the same methods. A pop-up is open while
 * "sheet" is set. tell(text, tone) shows a small notice.
 *
 * Anyone can search and look at times. Booking needs the patient's own sign-in, which the server
 * checks. Nothing here says "booked" before the server did.
 */
export class CareVisit {
  constructor(changed, { network = new PanelNetwork("patient"), location = new LiveLocation(), india = new India(), places = placeMemory, live = LIVE_LOCATION, tell = () => {} } = {}) {
    Object.assign(this, { changed, network, location, india, places, live, tell });
    this.step = "find"; // find | visits
    this.sheet = null; // { name, ...details, problem, field }
    this.service = "general";
    this.kind = ""; // "", hospital, clinic or doctor
    this.words = "";
    this.stepFree = false; // Only places whose profile says that the entrance is step-free.
    this.part = "upcoming"; // of My visits: upcoming | history
    this.radiusKm = RADIUS_KM;
    this.finding = false;
    const kept = places.read();
    this.place = kept && (live || kept.source !== "live") ? kept : this.#demoPlace();
    this.roads = null; // The actual roads (roads.js), once the page has read them.
    this.version = 0; // Goes up when an answer could change, so the assistant cannot book on old facts.
    this.reminded = new Set();
    let who = null;
    let facts = "";
    network.addEventListener("change", () => {
      this.#memo = null;
      const other = this.patientId !== who;
      if (other) {
        if (who) this.#leave(); // Signed out here, in another tab, or by itself after 30 minutes.
        who = this.patientId;
        this.#known = null;
        this.#call = null;
        this.#asked = null;
      }
      const from = this.place;
      if (["demo", "home"].includes(from.source)) this.place = this.#ownPlace();
      // The page asks for news every few seconds. An answer stays good when nothing is new.
      const { centre, providers, bookings } = network.state;
      const now = JSON.stringify([who, centre, providers, bookings, network.state.offers]);
      if (now !== facts) this.version += 1;
      facts = now;
      this.#news();
      this.#callNews();
      this.remind();
      if (other) this.onPatient?.(this.patient);
      else if (from.lat !== this.place.lat || from.lon !== this.place.lon) this.onPlace?.();
      this.changed(false);
    });
  }

  /** Takes everything of the last patient off the page: the next person may be someone else. */
  #leave() {
    this.location.stop();
    this.places.write(null);
    Object.assign(this, { place: this.#demoPlace(), step: "find", part: "upcoming", sheet: null, stepFree: false, offered: null, reminded: new Set() });
    this.onPerson?.(); // The assistant forgets the chat.
  }

  #demoPlace() {
    const { lat, lon, label } = this.network.centre;
    return { lat, lon, label, source: "demo" };
  }

  /** Where this patient is today, by their own record. Without one, or after the demo moved: the demo's place. */
  #ownPlace() {
    const { at } = this.patient ?? {};
    return at && !this.network.centre.moved ? { lat: at.lat, lon: at.lon, label: at.name, source: "home" } : this.#demoPlace();
  }
  get ownPlace() { return this.#ownPlace(); }

  #go(step) {
    this.step = step;
    this.sheet = null;
    this.changed(true);
    return OK;
  }

  #open(sheet) {
    this.sheet = { problem: "", field: "", turn: 0, ...sheet };
    this.changed(false);
    return OK;
  }

  /** Says a problem in the open pop-up, or in a small notice. */
  #say(answer) {
    if (this.sheet) Object.assign(this.sheet, { problem: answer.reason, field: answer.field ?? "", turn: this.sheet.turn + 1 });
    else this.tell(answer.reason, "bad");
    this.changed(false);
    return answer;
  }

  get patientId() { return this.network.session?.who ?? null; }
  get patient() { return this.network.patient(this.patientId); }
  get zone() { return this.network.zone; }
  get now() { return this.network.clock(); }
  get visits() { return this.patientId ? this.network.bookingsOf("patientId", this.patientId) : []; }
  /** Still open, soonest first. */
  get upcoming() { return this.visits.filter((item) => ACTIVE.includes(item.status)); }
  /** Questions of a hospital where something broke. "open" is true while the patient can still answer. */
  get offers() {
    return this.patientId ? this.network.state.offers.map((item) => ({ ...item, open: standing(item, this.now) === "offered" })) : [];
  }
  /** This visit can't happen where it was booked, so nobody should leave home for it. */
  isBroken(id) { return this.offers.some((item) => item.bookingId === id); }
  acceptOffer(id) { return this.#answerOffer(id, true); }
  refuseOffer(id) { return this.#answerOffer(id, false); }
  /** Only the patient's own press on one of the two buttons. The assistant has no action for it. */
  async #answerOffer(id, yes) {
    const answer = await this.network.do("answerOffer", { id, yes });
    if (!answer.ok) return this.#say(answer);
    if (!answer.moved) { this.tell("Your answer is sent. The hospital will call you."); this.changed(false); return answer; }
    this.part = "upcoming";
    this.#go("visits");
    return this.#open({ name: "done", id: answer.id, what: "moved" });
  }
  /** Over, newest first. */
  get history() { return this.visits.filter((item) => !ACTIVE.includes(item.status)).toReversed(); }
  get farAway() { return kmBetween(this.place, this.network.centre) > FAR_KM; }
  when(ms) { return whenIn(ms, this.zone, this.now); }
  clock(ms) { return timeIn(ms, this.zone); }
  /** The drive to a visit from where the patient is now, or as it was when they booked. */
  #driveOf({ providerId, travelMin = 0 }) {
    const provider = providerId && this.network.provider(providerId);
    return (provider && this.driveTo(provider)?.minutes) ?? travelMin;
  }
  leaveBy(visit) { return visit.slotStart - (this.#driveOf(visit) + CHECK_IN_MIN) * MINUTE; }

  /* ---- Who can see the patient ---- */
  /** The page has read the roads: every drive below now follows them. */
  useRoads(roads) {
    this.roads = roads;
    this.#memo = null;
    this.version += 1;
    this.changed(false);
  }

  #drives = { key: "", found: new Map() };
  /** The drive to a provider by the actual roads, { minutes, km }, or null where we don't know them. */
  driveTo(provider) {
    if (!this.roads) return null;
    const { lat, lon } = this.place;
    const { centre } = this.network;
    const key = [lat, lon, centre.lat, centre.lon, this.network.state.providers.map((item) => `${item.id} ${item.east} ${item.north}`)].join();
    if (this.#drives.key !== key) this.#drives = { key, found: this.roads.drivesTo(this.roads.fromLatLon(this.place), this.network.providers) };
    const drive = this.#drives.found.get(provider.id);
    return drive ? { minutes: drive.minutes, km: drive.metres / 1000 } : null;
  }
  /** True when the times on the page come from the roads. */
  get byRoad() { return this.network.providers.some((item) => this.driveTo(item)); }

  #memo = null; // The last search. The list, the map and the assistant share it.
  search(service = this.service, tried = []) {
    const { lat, lon } = this.place;
    const key = [service, tried, lat, lon, this.radiusKm, this.stepFree, this.patient?.prefer, Math.floor(this.now / MINUTE)].join();
    if (this.#memo?.key !== key) this.#memo = { key, answer: this.network.search({ service, from: this.place, radiusKm: this.radiusKm, prefer: this.patient?.prefer ?? "", stepFree: this.stepFree, tried, driveTo: (provider) => this.driveTo(provider) }) };
    return this.#memo.answer;
  }
  whyFirst(matches) { return whyFirst(matches, (ms) => this.when(ms)); }

  /** The search as the page lists it: { soon, later, no }. "later" has no time in the next 36 hours. */
  list() {
    const { matches, excluded } = this.search();
    const words = this.words.trim().toLowerCase();
    const wanted = ({ provider }) => (!this.kind || provider.kind === this.kind)
      && (!words || [provider.name, provider.area, ...doctorsOf(provider).map((item) => item.name)].join(" ").toLowerCase().includes(words));
    const later = excluded.filter((item) => item.reason === "full" && wanted(item))
      .map((item) => ({ ...item, travelMin: this.driveTo(item.provider)?.minutes ?? roadMinutes(item.km), slotStart: this.network.calendar(item.provider.id, { service: this.service, days: BOOK_DAYS })[0]?.at }));
    return {
      soon: matches.filter(wanted),
      later: later.filter((item) => item.slotStart).sort((a, b) => a.slotStart - b.slotStart),
      no: [...later.filter((item) => !item.slotStart), ...excluded.filter((item) => item.reason === "paused" && wanted(item))],
    };
  }

  /* ---- Moving around ---- */
  open() { return this.#go("find"); }
  showVisits() { return this.patient ? this.#go("visits") : this.#open({ name: "signIn", then: "visits" }); }
  showPart(part) { this.part = part; this.changed(false); return OK; }
  closeSheet() { this.sheet = null; this.changed(false); return OK; }
  tryAgain() { return this.network.look(); }

  /* ---- Who ---- */
  /** The black button at the top right. */
  sign() { return this.network.session ? this.signOut() : this.#open({ name: "signIn" }); }
  account() { return this.#open({ name: this.patient ? "me" : "signIn" }); }
  /** "then" is what the visitor wanted before they had to sign in. */
  signInPage() { return this.#open({ name: "signIn", then: this.sheet?.then }); }
  register() { return this.#open({ name: "profile", then: this.sheet?.then }); }
  editProfile() { return this.patient ? this.#open({ name: "profile", id: this.patientId }) : this.register(); }
  askPassword() { return this.#open({ name: "password" }); }

  async signIn(values) { return this.#enter(await this.network.do("signIn", values)); }
  /** One press with the public demo account. */
  async demoIn(user) {
    const { user: name = user, password = "" } = this.network.demo.find((item) => item.user === user) ?? {};
    return this.signIn({ user: name, password });
  }
  /** The assistant opened a demo patient: the chat stays, because it goes on from there. */
  async demoByAssistant(user) {
    const { onPerson } = this;
    this.onPerson = null;
    return this.demoIn(user).finally(() => { this.onPerson = onPerson; });
  }

  async saveProfile(values) {
    if (!this.patient) return this.#enter(await this.network.do("register", values));
    const answer = await this.network.do("saveProfile", values);
    if (!answer.ok) return this.#say(answer);
    this.tell("Changes saved.");
    return this.closeSheet();
  }

  #enter(answer) {
    if (!answer.ok) return this.#say(answer);
    const { then } = this.sheet ?? {};
    this.sheet = null;
    this.tell(`Welcome, ${this.network.session.name}.`);
    if (then?.name) return this.#open({ ...then, problem: "" });
    this.onPerson?.();
    if (then === "visits") return this.#go("visits");
    this.changed(true);
    return OK;
  }

  async changePassword(values) {
    const answer = await this.network.do("changePassword", values);
    if (!answer.ok) return this.#say(answer);
    this.tell("Your new password works from now on.");
    return this.closeSheet();
  }

  async signOut() {
    const answer = await this.network.do("signOut");
    if (!answer.ok) return this.#say(answer);
    this.tell("You are signed out.");
    return this.#go("find");
  }

  /** Shows the same demo as another device. */
  async openDemo(values) {
    const answer = await this.network.do("openDemo", values);
    if (!answer.ok) return this.#say(answer);
    this.tell("This page now shows the other device's demo.");
    return OK;
  }

  /* ---- Where. Live location is off in shared/config.js for now, and nothing else depends on it. ---- */
  async useLiveLocation() {
    if (!this.live) return refuse("Live location is switched off. Please use a PIN code.");
    this.finding = true;
    this.changed(false);
    const answer = await this.location.now();
    this.finding = false;
    return answer.ok ? this.#moveTo(answer.place) : this.#say(answer);
  }

  follow(on) {
    if (on && this.live) this.location.follow((place) => this.#moveTo(place, true), (reason) => this.#say(refuse(reason)));
    else this.location.stop();
    this.changed(false);
    return OK;
  }
  get following() { return this.location.watching !== null; }

  choosePlace() { return this.#open({ name: "place" }); }

  async usePin({ pin }) {
    const clean = String(pin ?? "").replace(/\s/g, "");
    if (!/^\d{6}$/.test(clean)) return this.#say(refuse("A PIN code has 6 digits.", "pin"));
    try {
      const found = await this.india.place(clean);
      if (!found) return this.#say(refuse("We can't find that PIN code. Please check the number.", "pin"));
      return this.#moveTo({ lat: found.lat, lon: found.lon, label: `${found.office}, ${found.pin}`, source: "pin" });
    } catch (error) {
      console.error("The PIN codes could not be read", error);
      return this.#say(refuse("The PIN codes didn't load. Please check your connection and try again.", "pin"));
    }
  }

  /** Back to where the patient is by their record, or to the demo's place. */
  useDemoPlace() { return this.#moveTo(this.#ownPlace()); }

  /** An exact point that the visitor pressed on the map. */
  usePoint({ lat, lon }) {
    const point = this.roads?.fromLatLon({ lat, lon });
    const near = point && Math.hypot(point.x, point.y) <= this.roads.areaM * 1.5;
    const label = near ? this.roads.nameOf(point) : "The place on the map";
    this.#moveTo({ lat, lon, label, source: "map" });
    this.tell(`You now start from ${label}.`);
    return OK;
  }

  /** A town or a village that the visitor named. */
  useNamed({ name, x, y }) { return this.#moveTo({ ...this.roads.toLatLon({ x, y }), label: name, source: "name" }); }

  /** While we follow the visitor, a pop-up that they are using stays open. */
  #moveTo(place, following = false) {
    if (place.source !== "live") this.location.stop();
    this.place = place;
    this.places.write(["demo", "home"].includes(place.source) ? null : place);
    this.version += 1;
    if (!following) this.sheet = null;
    this.onPlace?.();
    this.changed(false);
    if (this.farAway && !following && (this.inView?.() ?? true)) this.#open({ name: "far" });
    return OK;
  }

  /** Puts the invented providers around the visitor, so the demo works anywhere on Earth. */
  async bringNetwork() {
    const { lat, lon } = this.place;
    // An Indian PIN code is in Indian time, wherever the visitor sits.
    const zone = this.place.source === "pin" ? "Asia/Kolkata" : Intl.DateTimeFormat().resolvedOptions().timeZone;
    const answer = await this.network.do("move", { lat, lon, label: this.place.label, zone });
    if (!answer.ok) return this.#say(answer);
    this.tell(`The demo's providers are now around ${this.place.label}.`);
    return this.closeSheet();
  }

  /* ---- What ---- */
  chooseService(service) {
    this.service = service;
    this.version += 1;
    this.changed(false);
    return OK;
  }
  chooseKind(kind) { this.kind = kind; this.changed(false, "rows"); return OK; }
  searchFor(words) { this.words = words; this.changed(false, "rows"); return OK; }

  /** Part of the search itself, so the list, the map, the next best provider and the assistant all keep to it. */
  toggleStepFree() {
    this.stepFree = !this.stepFree;
    this.version += 1;
    this.changed(false, "rows");
    return OK;
  }
  /** The button after a search that found nobody. */
  showEveryone() {
    if (this.stepFree) this.toggleStepFree();
    return this.find();
  }

  /** The whole list again. Only the visitor switches "step-free" off, never the assistant. */
  find() {
    Object.assign(this, { kind: "", words: "", radiusKm: RADIUS_KM });
    if (this.farAway) return this.#open({ name: "far" });
    return this.#go("find");
  }

  /** Only after the visitor asks for it. */
  lookFurther() { this.radiusKm = 50; this.version += 1; this.changed(false); return OK; }

  /* ---- Choosing a doctor, a day and a time. One pop-up does all three. ---- */
  #reach(providerId) {
    const provider = this.network.provider(providerId);
    if (!provider || provider.stage !== "live" || !provider.available) return null;
    const drive = this.driveTo(provider);
    const straight = kmBetween(this.place, provider);
    return { provider, km: drive?.km ?? straight, travelMin: drive?.minutes ?? roadMinutes(straight) };
  }

  /** For the assistant: the drive to a provider, { provider, km, travelMin }, or null when nobody can book there. */
  reach(providerId) { return this.#reach(providerId); }

  /** Opens the times of one provider, with the soonest one chosen. */
  chooseProvider(id) { return this.#choose({ id, service: this.service }); }
  bookAgain(id) {
    const { providerId, service } = this.network.booking(id) ?? {};
    return this.#choose({ id: providerId, service });
  }
  askMove(id) {
    const visit = this.network.booking(id) ?? {};
    const { providerId, service, doctorId } = visit;
    return this.#choose({ id: providerId, service, doctorId, move: id, travelMin: this.#driveOf(visit) });
  }
  #choose(details) {
    if (!this.#reach(details.id)) return this.#say(refuse(GONE));
    this.sheet = { name: "book", turn: 0, doctorId: "", tried: [], ...details };
    return this.#take(this.times[0]);
  }

  /** Every free time for the open pop-up: [{ at, doctors }]. The patient can reach all of them. */
  get times() {
    const { id, service, doctorId, move } = this.sheet;
    const travelMin = this.sheet.travelMin ?? this.#reach(id)?.travelMin ?? 0;
    return this.network.calendar(id, { from: this.now + (travelMin + CHECK_IN_MIN) * MINUTE, service, doctorId, except: move, days: BOOK_DAYS });
  }

  /** Everything that the pop-up shows. "chosen" is empty when somebody else took the time. */
  get choice() {
    const { id, service, at } = this.sheet;
    const reach = this.#reach(id);
    if (!reach) return null;
    const days = byDay(this.times, this.zone);
    const chosen = [...days.values()].flat().find((item) => item.at === at) ?? null;
    const travelMin = this.sheet.travelMin ?? reach.travelMin;
    return { ...reach, travelMin, days, chosen, doctors: doctorsOf(reach.provider).filter((item) => item.active && item.services.includes(service)) };
  }

  #take(time) {
    Object.assign(this.sheet, { at: time?.at ?? null, day: time ? dayNumber(time.at, this.zone) : this.sheet.day, problem: "", field: "" });
    this.changed(false);
    return OK;
  }
  chooseSlot(at) { return this.#take(this.times.find((item) => item.at === Number(at))); }
  chooseDay(day) { return this.#take(byDay(this.times, this.zone).get(Number(day))?.[0]); }
  /** Keeps the time when this doctor is free then, or else the day. */
  chooseDoctor(doctorId) {
    const { at, day } = this.sheet;
    this.sheet.doctorId = doctorId;
    const { times } = this;
    return this.#take(times.find((item) => item.at === at) ?? byDay(times, this.zone).get(day)?.[0] ?? times[0]);
  }

  /** The button in the pop-up. It says "booked" only after the server did. */
  async confirmBooking() {
    const { sheet, choice } = this;
    if (!choice) return this.#say(refuse(GONE));
    if (!choice.chosen) return this.#say(refuse("Please choose a time first."));
    if (!this.patient) return this.#open({ name: "signIn", then: sheet });
    const { id, service, doctorId, at, tried, move } = sheet;
    const answer = move
      ? await this.network.do("reschedule", { id: move, slotStart: at, doctorId: doctorId || choice.chosen.doctors[0].id })
      : await this.request({ providerId: id, doctorId, slotStart: at, service, tried });
    if (!answer.ok) return this.#say(answer);
    this.part = "upcoming";
    this.#go("visits");
    return this.#open({ name: "done", id: answer.id, what: move ? "moved" : "booked" });
  }

  /** The page and the assistant both book here. status is "accepted" or "requested". */
  async request({ providerId, doctorId = "", slotStart, service, tried = [] }) {
    if (!this.patient) return refuse("Please sign in first. Nothing was booked.");
    const reach = this.#reach(providerId);
    if (!reach) return refuse(GONE);
    const answer = await this.network.do("request", { providerId, doctorId, service, slotStart, travelMin: reach.travelMin, tried });
    if (!answer.ok) return answer;
    return { ...answer, booking: this.network.booking(answer.id) };
  }

  /* ---- Visits ---- */
  openVisit(id) { return this.#open({ name: "visit", id }); }

  /** After a no or no answer: the next best provider, and a new question to the patient. */
  nextBest(id) {
    const booking = this.network.booking(id);
    if (!["declined", "expired"].includes(booking?.status)) return this.#say(refuse("This visit does not need another provider."));
    this.service = booking.service;
    const tried = [...new Set([...booking.tried, booking.providerId])];
    const [best] = this.search(booking.service, tried).matches;
    if (!best) return this.#say(refuse(`Nobody else nearby can offer ${departmentName(booking.service).toLowerCase()} care in the next 36 hours. If you feel worse, dial 112.`));
    return this.#choose({ id: best.provider.id, service: booking.service, tried, again: true });
  }

  askCancel(id) { return this.#open({ name: "cancel", id }); }

  async cancelVisit(id) {
    const answer = await this.network.do("cancel", { id });
    if (!answer.ok) return this.#say(answer);
    return this.#open({ name: "done", id, what: "cancelled" });
  }

  /* ---- News and reminders. Only while the page is open: this demo sends no messages. ---- */
  #known = null; // Each visit's last status, to notice what somebody else changed.
  #asked = null; // The open questions that this page showed already.
  #news() {
    const asked = new Set(this.offers.filter((item) => item.open).map((item) => item.bookingId));
    if (this.#asked && [...asked].some((id) => !this.#asked.has(id))) this.tell("One of your visits needs a new time. Please have a look.", "bad");
    this.#asked = asked;
    const before = this.#known;
    this.#known = new Map(this.visits.map((item) => [item.id, item.status]));
    if (!before) return;
    for (const item of this.visits) {
      if (!before.has(item.id) || before.get(item.id) === item.status || item.changes?.at(-1)?.by === "patient") continue;
      const [tone, words] = NEWS[item.status]?.(this.network.providerName(item), this.when(item.slotStart)) ?? [];
      if (words) this.tell(words, tone);
    }
  }

  /* ---- A call back from headquarters. The Clinics tab asks for it. ---- */
  #call = null;
  /** The newest request of this patient: { status: "waiting" | "answered", ... }, or null. */
  get callback() { return this.patientId ? this.network.state.callbacks.at(-1) ?? null : null; }
  askCallback() { return this.network.do("askCallback"); }
  #callNews() {
    const key = this.callback && `${this.callback.id} ${this.callback.status}`;
    if (key === this.#call) return;
    if (this.#call && key === `${this.callback?.id} answered`) this.tell("The care coordinator answered your call-back request.");
    this.#call = key;
    this.onCallback?.();
  }

  /** For the assistant: the free times of a provider, or for moving a visit, as in the pop-up. Opens nothing. */
  timesFor({ id = "", service = this.service, move = "" }) {
    const visit = move ? this.network.booking(move) : null;
    const provider = visit?.providerId ?? id;
    const reach = this.#reach(provider);
    if (!reach) return [];
    const travelMin = visit ? this.#driveOf(visit) : reach.travelMin;
    return this.network.calendar(provider, { from: this.now + (travelMin + CHECK_IN_MIN) * MINUTE, service: visit?.service ?? service, doctorId: visit?.doctorId ?? "", except: move, days: BOOK_DAYS });
  }

  #reminder(item) {
    const left = item.slotStart - this.now;
    const name = left < 0 || left > DAY || item.status !== "accepted" ? "" : left <= HOUR ? "hour" : "day";
    return name && `${item.id} ${item.slotStart} ${name}`;
  }
  /** A day before and an hour before, once each. Not for a time that the patient chose just now. */
  remind() {
    for (const item of this.upcoming) {
      const key = this.#reminder(item);
      if (!key || this.isBroken(item.id) || this.reminded.has(key)) continue;
      this.reminded.add(key);
      const last = item.changes?.at(-1);
      if (last?.by === "patient" && this.now - last.at < 5 * MINUTE) continue;
      this.tell(`Reminder: ${this.network.providerName(item)}, ${this.when(item.slotStart)}. Leave by ${this.when(this.leaveBy(item))}.`, "time");
    }
  }
}
