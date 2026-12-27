import { DemoClock } from "../../shared/demo-clock.js";
import { MINUTE } from "../../shared/time.js";
import { clinicLink } from "./clinic-link.js";
import { CareVisit } from "./care-visit.js";
import { HospitalVisit } from "./hospital-visit.js";
import { CHECK_IN_MIN, RADIUS_M, explain, rankOffers } from "./reachability.js";

const readRealMap = () => fetch(new URL("../data/satara.json", import.meta.url)).then((response) => {
  if (!response.ok) throw new Error(`The real map answered ${response.status}`);
  return response.json();
});

const refuse = (reason) => ({ ok: false, reason });
const OK = { ok: true };

/**
 * The page object. The page's buttons and the assistant's site actions call the same
 * methods, so both follow one set of rules. A refused call changes nothing and returns
 * { ok: false, reason }.
 */
export class Page extends EventTarget {
  constructor(data, link = clinicLink, loadRealMap = readRealMap, care = {}) {
    super();
    this.loadRealMap = loadRealMap;
    this.realMap = null; // The map and its hospitals (data/satara.json).
    this.realMapState = "idle"; // idle | loading | ready | offline
    this.data = data;
    this.link = link;
    this.clock = new DemoClock();
    this.hospitals = new HospitalVisit((moved, part) => this.dispatchEvent(new CustomEvent("change", { detail: { moved, part, only: "hospitals" } })));
    this.care = new CareVisit((moved, part) => this.dispatchEvent(new CustomEvent("change", { detail: { moved, part, only: "care" } })), care);
    this.#start();
  }

  #start() {
    this.clock.reset();
    this.step = "area";
    this.areaId = this.data.areas[0].id;
    this.demoCode = Page.newCode();
    this.slots = null;
    this.slotsState = "idle"; // idle | loading | ready | offline
    this.clinicAccess = "unasked"; // unasked | allowed | declined: may we contact the clinics' site?
    this.booking = null; // { slotId, clinicId, slotStart, status, reference }
    this.notice = "";
    this.callback = null;
    this.version += 1;
  }

  /** Goes up when an answer about slots could change, so an old answer cannot be booked. */
  version = 0;

  /** Six characters without look-alikes. It holds no personal data. */
  static newCode() {
    const letters = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    return Array.from(crypto.getRandomValues(new Uint8Array(6)), (n) => letters[n % letters.length]).join("");
  }

  #changed(moved = false) {
    this.dispatchEvent(new CustomEvent("change", { detail: { moved } }));
    return OK;
  }

  /** The visitor agrees that this page contacts the clinics' site. Shows the comparison. */
  allowClinics() {
    if (this.booking) return refuse("There is a booking. Start again to compare clinics.");
    this.clinicAccess = "allowed";
    return this.goTo("compare");
  }

  /** The visitor says no. Nothing is sent, and the page shows its own directory. */
  declineClinics() {
    if (this.booking) return refuse("There is a booking. Start again to compare clinics.");
    this.clinicAccess = "declined";
    this.slots = null;
    this.slotsState = "idle";
    this.step = "compare";
    this.notice = "";
    this.version += 1;
    return this.#changed(true);
  }

  get area() { return this.data.areas.find((area) => area.id === this.areaId); }
  get deadline() { return Date.parse(this.data.instruction.deadline); }

  /** Clinic facts as seen from the chosen area. The distance is a straight line. */
  clinicFrom(id, area = this.area) {
    const clinic = this.data.clinics.find((item) => item.id === id);
    if (!clinic) return null;
    return {
      ...clinic,
      distanceM: Math.round(Math.hypot(clinic.x - area.x, clinic.y - area.y)),
      travelMin: clinic.travel_min[area.id],
    };
  }

  /** Every published slot with its result and reason, best first. */
  results() {
    const offers = (this.slots ?? [])
      .map((slot) => ({ ...slot, clinic: this.clinicFrom(slot.clinicId) }))
      .filter((offer) => offer.clinic);
    return rankOffers({ now: this.clock.now(), deadline: this.deadline, offers });
  }

  leaveBy(slotStart, clinic) { return slotStart - (clinic.travelMin + CHECK_IN_MIN) * MINUTE; }

  goTo(step) {
    if (!["area", "compare"].includes(step)) return refuse("That step does not exist.");
    if (this.booking) return refuse("There is a booking. Start again to change earlier steps.");
    if (step === "compare" && this.clinicAccess !== "allowed") return refuse("The visitor has not agreed to contact the clinics' site.");
    this.step = step;
    this.notice = "";
    if (step === "compare") this.loadSlots();
    return this.#changed(true);
  }

  /** The first tab: back to the booking if there is one, or to the start. */
  home() {
    this.step = this.booking ? "receipt" : "area";
    this.notice = "";
    return this.#changed(true);
  }

  chooseArea(id) {
    if (!this.data.areas.some((area) => area.id === id)) return refuse("That area is not in the demo.");
    if (this.booking) return refuse("There is a booking. Start again to change the area.");
    this.areaId = id;
    this.callback = null;
    this.version += 1;
    return this.#changed();
  }

  /** Open times older than a minute are read again before anyone relies on them. */
  static FRESH_MS = 60_000;
  get slotsAreFresh() { return this.slotsState === "ready" && Date.now() - this.slotsReadAt < Page.FRESH_MS; }

  /** The Book tab has its own rules, in care-visit.js. */
  showCare() {
    this.step = "care";
    this.notice = "";
    return this.care.open();
  }

  showVisits() {
    this.step = "care";
    this.notice = "";
    return this.care.showVisits();
  }

  /** The black button at the top right. The Hospitals tab has accounts of its own. */
  sign() { return (this.step === "hospitals" ? this.hospitals : this.care).sign(); }

  /** The Hospitals tab has its own rules, in hospital-visit.js. */
  showHospitals() {
    this.step = "hospitals";
    this.notice = "";
    return this.hospitals.open();
  }

  /** Reads the map and its hospitals once. A failed read can be tried again. */
  async readHospitals() {
    if (this.realMap) return OK;
    this.realMapState = "loading";
    try {
      this.realMap = await (this.mapRequest ??= this.loadRealMap()); // The map and the list share one request.
      this.realMapState = "ready";
      return OK;
    } catch (error) {
      console.error("The map could not be read", error);
      this.mapRequest = null;
      this.realMapState = "offline";
      return refuse("The hospital list could not be read. Try again.");
    }
  }

  /** Hospitals within 20 km of a place near Satara in a straight line, shortest drive first. */
  hospitalsNear(placeId) {
    return (this.realMap?.hospitals ?? [])
      .filter((hospital) => hospital.from[placeId]?.straight_m <= RADIUS_M)
      .map((hospital) => ({ ...hospital, ...hospital.from[placeId] }))
      .sort((a, b) => (a.drive_min ?? Infinity) - (b.drive_min ?? Infinity) || a.straight_m - b.straight_m);
  }

  async loadSlots() {
    if (this.clinicAccess !== "allowed") return refuse("The visitor has not agreed to contact the clinics' site.");
    this.slotsState = "loading";
    this.#changed();
    // Two requests at once share one answer.
    this.loading ??= this.link.openSlots(this.data.instruction.service_code).finally(() => { this.loading = null; });
    let slots = null;
    try {
      slots = await this.loading;
    } catch (error) {
      console.error("The clinic's slots could not be read", error);
    }
    // The visitor may have started again while we waited.
    if (this.clinicAccess !== "allowed") return refuse("The visitor has not agreed to contact the clinics' site.");
    this.slots = slots;
    this.slotsReadAt = Date.now();
    this.slotsState = slots ? "ready" : "offline";
    this.version += 1;
    return this.#changed();
  }

  moveClock(minutes) {
    if (this.booking) return refuse("There is a booking. Start again to move the clock.");
    if (!(minutes > 0)) return refuse("The clock moves forward only. Use reset to go back.");
    this.clock.advance(minutes);
    this.version += 1;
    return this.#changed();
  }

  /** Leaving now (0) or some minutes later. Every answer on the page follows. */
  leaveIn(minutes) {
    if (this.booking) return refuse("There is a booking. Start again to change when you leave.");
    this.clock.reset();
    this.clock.advance(Number(minutes));
    this.version += 1;
    return this.#changed();
  }

  resetClock() {
    if (this.booking) return refuse("There is a booking. Start again to reset the clock.");
    this.clock.reset();
    this.version += 1;
    return this.#changed();
  }

  /**
   * Checks a booking and changes nothing. The assistant passes the version of the answer
   * it read, so a booking never goes ahead on facts that have changed since.
   */
  checkOffer(slotId, version = this.version) {
    if (this.booking) return refuse("There is already a booking.");
    const offer = this.results().find((item) => item.slotId === slotId);
    if (!offer) return refuse("That slot does not exist.");
    if (version !== this.version) return refuse("The time, the area or the slots changed after that answer. Find the slots again.");
    if (!offer.ok) return refuse(`That slot cannot be booked. ${explain(offer)}`);
    return { ok: true, offer };
  }

  /**
   * Opens the clinic's booking page in a pop-up. Only the slot, demo code and demo time are sent.
   * "done" resolves with the clinic's answer: confirmed, taken, expired, cancelled or
   * unknown.
   */
  book(slotId, version) {
    const check = this.checkOffer(slotId, version);
    if (!check.ok) return check;
    const { offer } = check;

    let outcome = null;
    let finish;
    const done = new Promise((resolve) => { finish = resolve; });
    const opened = this.link.open("book.html", { slot: slotId, code: this.demoCode, now: this.clock.now() }, {
      onMessage: (message) => {
        if (message.slotId !== slotId) return;
        outcome = message.type;
        if (outcome === "confirmed") this.#record(offer, "reported", String(message.reference));
        if (outcome === "taken") {
          this.slots = this.slots?.filter((slot) => slot.slotId !== slotId) ?? null;
          this.version += 1;
        }
        if (outcome !== "sending") finish(outcome);
      },
      onClose: () => {
        if (outcome === "confirmed") return;
        if (outcome === "sending") {
          this.#record(offer, "unknown", null);
          return finish("unknown");
        }
        finish(outcome ?? "cancelled");
        this.notice = outcome === "taken"
          ? "Sorry, that time has just been taken. Here is what is still open."
          : "Nothing was booked. You can choose again whenever you are ready.";
        this.#changed();
      },
    });
    return opened ? { ok: true, done } : refuse("The clinic's page is already open.");
  }

  #record(offer, status, reference) {
    this.booking = {
      slotId: offer.slotId, clinicId: offer.clinicId, slotStart: offer.slotStart, status, reference,
    };
    this.step = "receipt";
    this.notice = "";
    this.version += 1;
    this.#changed(true);
  }

  /** Asks the clinic's own lookup, in the clinic's pop-up. */
  checkBooking() {
    if (!this.booking) return refuse("There is no booking to check.");
    const { slotId, reference } = this.booking;
    const params = { code: this.demoCode, slot: slotId, now: this.clock.now(), ...(reference && { ref: reference }) };
    const opened = this.link.open("find.html", params, {
      onMessage: (message) => {
        if (message.slotId !== slotId || !this.booking) return;
        if (message.type === "found") Object.assign(this.booking, { status: "verified", reference: String(message.reference) });
        if (message.type === "not_found" || message.type === "cancelled") this.booking.status = message.type;
        this.#changed();
      },
      onClose: () => {},
    });
    return opened ? OK : refuse("The clinic's page is already open.");
  }

  /** The clinics' own website, in a pop-up. Nothing about the visitor is sent. */
  visitClinics() {
    return this.link.open("index.html", { now: this.clock.now() }, { onMessage: () => {}, onClose: () => {} }) ? OK : refuse("The clinic's page is already open.");
  }

  requestCallback() {
    if (this.callback) return refuse("A callback is already requested.");
    this.callback = { at: this.clock.now() };
    return this.#changed();
  }

  restart() {
    this.#start();
    return this.#changed(true);
  }
}
