import { departmentName } from "../../shared/departments.js";
import { timeIn, whenIn } from "../../shared/time-zone.js";
import { India, kmBetween } from "./india.js";
import { LiveLocation, placeMemory } from "./location.js";
import { RADIUS_KM, whyFirst } from "./network/matching.js";
import { Network } from "./network/store.js";

const refuse = (reason, field = "") => ({ ok: false, reason, field });
const OK = { ok: true };
const FAR_KM = 40; // Further from the network than this, and a search finds nothing.
const ME = "care-me";

/**
 * The Book tab: who the visit is for, where they are, what they need, and their visits. The
 * page's buttons and the assistant call the same methods. A pop-up is open while "sheet" is set.
 */
export class CareVisit {
  constructor(changed, { network = new Network(), location = new LiveLocation(), india = new India(), places = placeMemory } = {}) {
    Object.assign(this, { changed, network, location, india, places });
    this.step = "start"; // start | matches | visits
    this.sheet = null; // { name, ...details, problem, field }
    this.service = "general";
    this.radiusKm = RADIUS_KM;
    this.finding = false;
    this.notice = "";
    this.place = places.read() ?? this.#demoPlace();
    this.version = 0; // Goes up when an answer could change, so the assistant cannot book on old facts.
    const known = network.storage.getItem(ME);
    this.patientId = network.patient(known) ? known : null;
    network.addEventListener("change", () => {
      if (!network.patient(this.patientId)) this.patientId = null;
      if (this.place.source === "demo") this.place = this.#demoPlace();
      this.version += 1;
      this.changed(false);
    });
  }

  #demoPlace() {
    const { lat, lon, label } = this.network.centre;
    return { lat, lon, label, source: "demo" };
  }

  #go(step) {
    this.step = step;
    this.sheet = null;
    this.changed(true);
    return OK;
  }

  #open(sheet) {
    this.sheet = { problem: "", field: "", key: `${sheet.name} ${sheet.id ?? ""} ${sheet.slotStart ?? ""}`, ...sheet };
    this.changed(false);
    return OK;
  }

  /** Says a problem in the open pop-up, or on the page. */
  #say(answer) {
    if (this.sheet) Object.assign(this.sheet, { problem: answer.reason, field: answer.field ?? "" });
    else this.notice = answer.reason;
    this.changed(false);
    return answer;
  }

  get patient() { return this.network.patient(this.patientId); }
  get zone() { return this.network.zone; }
  get now() { return this.network.clock(); }
  get visits() { return this.patientId ? this.network.bookingsOf("patientId", this.patientId).toReversed() : []; }
  get farAway() { return kmBetween(this.place, this.network.centre) > FAR_KM; }
  when(ms) { return whenIn(ms, this.zone, this.now); }
  clock(ms) { return timeIn(ms, this.zone); }

  search(service = this.service, tried = []) {
    return this.network.search({ service, from: this.place, radiusKm: this.radiusKm, prefer: this.patient?.prefer ?? "", tried });
  }
  whyFirst(matches) { return whyFirst(matches, (ms) => this.when(ms)); }

  /* ---- Moving around ---- */
  open() { return this.#go(this.step); }
  start() { return this.#go("start"); }
  showVisits() { this.notice = ""; return this.patient ? this.#go("visits") : this.choosePerson(); }
  closeSheet() { this.sheet = null; this.changed(false); return OK; }

  /* ---- Who ---- */
  choosePerson() { return this.#open({ name: "people" }); }
  /** "then" is the time that someone chose before we knew who the visit is for. */
  register() { return this.#open({ name: "profile", id: "", then: this.sheet?.then }); }
  editProfile() { return this.patient ? this.#open({ name: "profile", id: this.patientId }) : this.register(); }

  usePerson(id) {
    if (!this.network.patient(id)) return this.#say(refuse("This person is not in the demo any more."));
    this.patientId = id;
    this.network.storage.setItem(ME, id);
    this.version += 1;
    this.notice = "";
    const { then } = this.sheet ?? {};
    this.sheet = null;
    if (then) return this.chooseTime(then);
    this.onPerson?.();
    this.changed(true);
    return OK;
  }

  async saveProfile(values) {
    const answer = await this.network.savePatient({ ...values, id: this.sheet?.id || undefined });
    return answer.ok ? this.usePerson(answer.patient.id) : this.#say(answer);
  }

  /* ---- Where ---- */
  async useLiveLocation() {
    this.finding = true;
    this.notice = "";
    this.changed(false);
    const answer = await this.location.now();
    this.finding = false;
    return answer.ok ? this.#moveTo(answer.place) : this.#say(answer);
  }

  follow(on) {
    if (on) this.location.follow((place) => this.#moveTo(place, true), (reason) => this.#say(refuse(reason)));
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

  useDemoPlace() { return this.#moveTo(this.#demoPlace()); }

  /** While we follow the visitor, a pop-up that they are using stays open. */
  #moveTo(place, following = false) {
    if (place.source !== "live") this.location.stop();
    this.place = place;
    this.places.write(place.source === "demo" ? null : place);
    this.version += 1;
    if (!following) this.sheet = null;
    this.changed(false);
    if (this.farAway && !following) this.#open({ name: "far" });
    return OK;
  }

  /** Puts the invented providers around the visitor, so the demo works anywhere on Earth. */
  async bringNetwork() {
    const { lat, lon } = this.place;
    // An Indian PIN code is in Indian time, wherever the visitor sits.
    const zone = this.place.source === "pin" ? "Asia/Kolkata" : Intl.DateTimeFormat().resolvedOptions().timeZone;
    const answer = await this.network.moveTo({ lat, lon, label: this.place.label, zone });
    if (!answer.ok) return this.#say(answer);
    this.sheet = null;
    this.changed(false);
    return OK;
  }

  /* ---- What, and with whom ---- */
  chooseService(service) {
    this.service = service;
    this.version += 1;
    this.changed(false);
    return OK;
  }

  find() {
    if (this.farAway) return this.#open({ name: "far" });
    this.notice = "";
    this.radiusKm = RADIUS_KM;
    return this.#go("matches");
  }

  /** Only after the visitor asks for it. */
  lookFurther() { this.radiusKm = 50; this.version += 1; this.changed(false); return OK; }

  /** The question before a request is sent. value is "provider time". */
  chooseTime(value) {
    if (!this.patient) return this.#open({ name: "people", then: value });
    const [providerId, time] = String(value).split(" ");
    const slotStart = Number(time);
    const item = this.search().matches.find((one) => one.provider.id === providerId);
    if (!item) return this.#say(refuse("This provider cannot see you any more. Here is what is open now."));
    return this.#open({ name: "confirm", id: providerId, slotStart, tried: this.tried ?? [] });
  }

  otherTimes(providerId) { return this.#open({ name: "times", id: providerId }); }

  /** Sends the request in the open pop-up. */
  async sendRequest() {
    const { id, slotStart, tried } = this.sheet;
    const answer = await this.request({ providerId: id, slotStart, service: this.service, tried });
    return answer.ok ? answer : this.#say(answer);
  }

  /** The page and the assistant both book here. */
  async request({ providerId, slotStart, service, tried = [] }) {
    if (!this.patient) return refuse("Please choose who the visit is for.");
    const item = this.search(service).matches.find((one) => one.provider.id === providerId);
    if (!item) return refuse("This provider cannot see you any more. Nothing was booked.");
    const answer = await this.network.request({ patientId: this.patientId, providerId, service, slotStart, travelMin: item.travelMin, tried });
    if (!answer.ok) return answer;
    this.newest = answer.booking.id;
    this.tried = [];
    this.notice = "";
    this.#go("visits");
    return answer;
  }

  /* ---- Visits ---- */
  /** After a no or no answer: the next best provider, and a new question to the patient. */
  nextBest(id) {
    const booking = this.network.booking(id);
    if (!["declined", "expired"].includes(booking?.status)) return this.#say(refuse("This visit does not need another provider."));
    this.service = booking.service;
    this.tried = [...new Set([...booking.tried, booking.providerId])];
    const [best] = this.search(booking.service, this.tried).matches;
    if (!best) return this.#say(refuse(`Nobody else nearby can offer ${departmentName(booking.service).toLowerCase()} care in the next 36 hours. If you feel worse, dial 112.`));
    return this.#open({ name: "confirm", id: best.provider.id, slotStart: best.slotStart, tried: this.tried, again: true });
  }

  askCancel(id) { return this.#open({ name: "cancel", id }); }
  askMove(id) { return this.#open({ name: "move", id }); }

  async cancelVisit(id) {
    const answer = await this.network.cancel(id);
    if (!answer.ok) return this.#say(answer);
    return this.closeSheet();
  }

  async moveVisit(value) {
    const answer = await this.network.reschedule(this.sheet.id, Number(value));
    if (!answer.ok) return this.#say(answer);
    return this.closeSheet();
  }

  askReset() { return this.#open({ name: "reset" }); }
  async reset() {
    this.location.stop();
    this.places.write(null);
    this.network.storage.removeItem(ME);
    this.patientId = null;
    await this.network.reset();
    this.place = this.#demoPlace();
    this.notice = "";
    return this.#go("start");
  }
}
