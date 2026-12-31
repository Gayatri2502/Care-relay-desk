import { DemoClock } from "../../shared/demo-clock.js";
import { MINUTE } from "../../shared/time.js";
import { clinicLink } from "./clinic-link.js";
import { CareVisit } from "./care-visit.js";
import { HospitalVisit } from "./hospital-visit.js";
import { CHECK_IN_MIN, RADIUS_M, explain, rankOffers } from "./reachability.js";
import { Roads } from "./roads.js";

const readData = (name) => fetch(new URL(`../data/${name}.json`, import.meta.url)).then((response) => {
  if (!response.ok) throw new Error(`The map data answered ${response.status}`);
  return response.json();
});

const refuse = (reason) => ({ ok: false, reason });
const OK = { ok: true };
const SIGN_IN = "Please sign in first.";

/** What belongs to one patient's visit on the Clinics tab. It is put aside when another patient signs in. */
const VISIT = ["clinicStep", "place", "drives", "placeState", "demoCode", "slots", "slotsState", "slotsReadAt", "clinicAccess", "booking", "minutesLater"];

/**
 * The page object. The page's buttons and the assistant's site actions call the same
 * methods, so both follow one set of rules. A refused call changes nothing and returns
 * { ok: false, reason }.
 */
export class Page extends EventTarget {
  constructor(data, link = clinicLink, load = readData, care = {}, hospitals = {}) {
    super();
    this.load = load;
    this.realMap = null; // The map and its hospitals (data/satara.json).
    this.realMapState = "idle"; // idle | loading | ready | offline
    this.roads = null; // The roads that every drive is worked out from (data/roads.json).
    this.data = data;
    this.link = link;
    this.clock = new DemoClock();
    this.visits = new Map(); // The visits of the other patients who were signed in before, on this page only.
    this.hospitals = new HospitalVisit((moved, part) => this.#tell({ moved, part, only: "hospitals" }), hospitals);
    this.care = new CareVisit((moved, part) => this.#tell({ moved, part, only: "care" }), care);
    // One sign-in for every tab. The care network's session is the one that counts.
    this.care.inView = () => this.step === "care";
    this.care.onPlace = () => this.#followPlace();
    this.care.onCallback = () => this.#tell({});
    this.care.onPatient = (patient) => this.#changePatient(patient);
    this.hospitals.ready = (again) => (this.care.network.fresh && !again) || this.care.network.look();
    this.hospitals.onEnd = (reason) => this.care.tell(reason, "bad");
    this.hospitals.who = () => (this.care.patient ? this.care.network.session.user : null);
    this.hospitals.onPatient = ({ user }) => { if (user && user !== this.hospitals.who()) this.signingIn = this.care.demoIn(user); };
    this.#start();
  }

  #tell(detail) { this.dispatchEvent(new CustomEvent("change", { detail })); }

  #start() {
    this.clock.reset();
    this.step ??= "area"; // area | compare | receipt: the Clinics tab. care | hospitals: the others.
    this.clinicStep = "area";
    this.demoCode = Page.newCode();
    this.slots = null;
    this.slotsState = "idle"; // idle | loading | ready | offline
    this.clinicAccess = "unasked"; // unasked | allowed | declined: may we contact the clinics' site?
    this.booking = null; // { slotId, clinicId, slotStart, status, reference }
    this.notice = "";
    this.windowOpen = false; // The clinic's booking page is open.
    this.visitNumber = (this.visitNumber ?? 0) + 1; // A late answer to an earlier visit is not used.
    this.version += 1;
  }

  /** Who is signed in, or null: the same person on every tab. */
  get patient() { return this.care.patient; }
  /** The Clinics tab's own steps, so that another tab does not lose them. */
  get clinicStep() { return ["care", "hospitals"].includes(this.step) ? this.#clinicStep : this.step; }
  set clinicStep(step) {
    this.#clinicStep = step;
    if (!["care", "hospitals"].includes(this.step)) this.step = step;
  }
  #clinicStep = "area";

  /** Puts one patient's visit aside and opens the next one's. Signing out clears them all. */
  #changePatient(patient) {
    if (this.owner && patient) this.visits.set(this.owner, Object.fromEntries(VISIT.map((name) => [name, this[name]])));
    if (!patient) this.visits.clear();
    this.owner = patient?.id ?? null;
    this.openedByAssistant = false;
    this.#start();
    this.place = null;
    this.drives = new Map();
    this.placeState = "idle";
    const kept = patient && this.visits.get(patient.id);
    if (kept) {
      Object.assign(this, kept);
      this.clock.advance(kept.minutesLater);
      if (this.slotsState === "loading") this.loadSlots();
    }
    if (patient) this.#followPlace();
    // The Hospitals tab holds the ID record of the one before, or its cookie from an earlier visit does.
    if (!patient || (this.hospitals.patient && this.hospitals.patient.user !== this.hospitals.who())) this.leaving = this.hospitals.signOut().then(() => this.#showSignIn());
    else this.#showSignIn();
    this.#changed(this.step !== "care");
  }

  /** The Hospitals tab opens the new patient, and without one, both tabs show the sign-in. */
  #showSignIn() { return this.step === "hospitals" || (this.step !== "care" && !this.patient) ? this.hospitals.open() : OK; }

  get minutesLater() { return Math.round((this.clock.now() - DemoClock.START) / MINUTE); }
  set minutesLater(_) {} // Put back with the clock.

  // ---- Where the patient is, and the drive from there. The Book tab holds the place (care-visit.js). ----

  /** Reads the roads once. A failed read can be tried again. */
  async readRoads() {
    this.roadsRequest ??= this.load("roads").then((data) => new Roads(data));
    try {
      const roads = await this.roadsRequest;
      if (!this.roads) {
        this.roads = roads;
        this.care.useRoads(roads);
      }
      return OK;
    } catch (error) {
      console.error("The roads could not be read", error);
      this.roadsRequest = null;
      return refuse("The road map didn't load. Please check your connection and try again.");
    }
  }

  /** The Clinics tab starts from the same place as the Book tab, until there is a booking. */
  #followPlace() {
    if (!this.patient || this.booking || this.windowOpen) return;
    const { lat, lon, label, source } = this.care.place;
    if (this.place && this.placeState !== "offline" && this.place.lat === lat && this.place.lon === lon) return;
    this.placeReady = this.#startFrom({ lat, lon, name: label, from: source });
  }

  /** Works out the drive to every clinic from one exact point. */
  async #startFrom(place) {
    const number = this.visitNumber;
    this.place = place;
    this.placeState = "loading"; // loading | ready | offline
    this.drives = new Map();
    this.version += 1;
    const read = await this.readRoads();
    if (number !== this.visitNumber || this.place !== place) return OK; // Another patient or place came first.
    if (read.ok) {
      const point = this.roads.fromLatLon(place);
      Object.assign(place, point);
      // A PIN code is an area, so the drive starts on the road nearest to its middle.
      if (this.isCovered) this.drives = this.roads.drives(place.from === "pin" ? this.roads.toRoad(point) : point, this.data.clinics);
    }
    this.placeState = read.ok ? "ready" : "offline";
    this.version += 1;
    this.#changed();
    return read;
  }

  retryPlace() {
    this.#followPlace();
    this.#changed();
    return this.placeReady;
  }

  #covers(point) { return this.data.clinics.some((clinic) => Math.hypot(clinic.x - point.x, clinic.y - point.y) <= this.roads.areaM); }
  /** False when the patient is in another part of India: none of these clinics is near enough to compare. */
  get isCovered() { return !this.roads || this.place?.x == null || this.#covers(this.place); }

  /** Why the place of this tab cannot change now, or null. */
  get placeIsFixed() {
    if (!this.patient) return SIGN_IN;
    if (this.booking) return "There is a booking. Start again to change where you are.";
    if (this.windowOpen) return "The clinic's page is still open. Please finish or close it first.";
    return null;
  }

  /** An exact point that the visitor pressed on the map of Satara, in kilometres from its middle. */
  chooseOnMap({ x, y }) {
    if (this.placeIsFixed) return refuse(this.placeIsFixed);
    if (!this.roads) return refuse("The road map is still loading.");
    return this.care.usePoint(this.roads.toLatLon({ x: Math.round(x * 1000), y: Math.round(y * 1000) }));
  }

  /** A town, a village or a PIN code that the visitor named in the chat. Only a place near the clinics is taken. */
  async chooseNamed(text) {
    if (this.patient && this.placeIsFixed) return refuse(this.placeIsFixed);
    const read = await this.readRoads();
    if (!read.ok) return read;
    const pin = /\b[1-9]\d{2}\s?\d{3}\b/.exec(text)?.[0].replace(/\s/g, "");
    if (!pin) {
      const place = this.roads.find(text);
      if (!place) return refuse("We don't know that place. Please give its PIN code, or press the place on the map.");
      if (!this.#covers(place)) return refuse(`No clinic near ${place.name} shares its times with us yet.`);
      this.care.useNamed(place);
      return (await this.placeReady) ?? OK;
    }
    let found = null;
    try {
      found = await this.care.india.place(pin);
    } catch (error) {
      console.error("The PIN codes could not be read", error);
      return refuse("The PIN codes didn't load. Please check your connection and try again.");
    }
    if (!found) return refuse("We can't find that PIN code. Please check the number.");
    if (!this.#covers(this.roads.fromLatLon(found))) return refuse(`No clinic near ${pin} (${found.district}) shares its times with us yet. The Hospitals tab lists hospitals there.`);
    await this.care.usePin({ pin });
    return (await this.placeReady) ?? OK;
  }

  /** Shows the Hospitals tab for a PIN code that has no clinic of ours. */
  async hospitalsAt(pin) {
    await this.showHospitals();
    return this.hospitals.patient ? this.hospitals.choosePin({ pin }) : OK;
  }

  /** Goes up when an answer about slots could change, so an old answer cannot be booked. */
  version = 0;

  /** Six characters without look-alikes. It holds no personal data. */
  static newCode() {
    const letters = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    return Array.from(crypto.getRandomValues(new Uint8Array(6)), (n) => letters[n % letters.length]).join("");
  }

  #changed(moved = false) {
    this.#tell({ moved });
    return OK;
  }

  /** The visitor agrees that this page contacts the clinics' site. Shows the comparison. */
  allowClinics() {
    if (!this.patient) return refuse(SIGN_IN);
    if (this.booking) return refuse("There is a booking. Start again to compare clinics.");
    this.clinicAccess = "allowed";
    return this.goTo("compare");
  }

  /** The visitor says no. Nothing is sent, and the page shows its own directory. */
  declineClinics() {
    if (!this.patient) return refuse(SIGN_IN);
    if (this.booking) return refuse("There is a booking. Start again to compare clinics.");
    this.clinicAccess = "declined";
    this.slots = null;
    this.slotsState = "idle";
    this.step = "compare";
    this.notice = "";
    this.version += 1;
    return this.#changed(true);
  }

  get deadline() { return Date.parse(this.data.instruction.deadline); }

  /** Clinic facts as seen from where the patient is. "distanceM" is a straight line. */
  clinicFrom(id) {
    const clinic = this.data.clinics.find((item) => item.id === id);
    if (!clinic || this.placeState !== "ready") return null;
    const drive = this.drives.get(id);
    return {
      ...clinic,
      distanceM: Math.round(Math.hypot(clinic.x - this.place.x, clinic.y - this.place.y)),
      travelMin: drive?.minutes ?? null,
      roadM: drive?.metres ?? null,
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
    if (!this.patient) return refuse(SIGN_IN);
    if (!["area", "compare"].includes(step)) return refuse("That step does not exist.");
    if (this.booking) return refuse("There is a booking. Start again to change earlier steps.");
    if (step === "compare" && this.clinicAccess !== "allowed") return refuse("The visitor has not agreed to contact the clinics' site.");
    this.step = step;
    this.notice = "";
    if (step === "compare") this.loadSlots();
    return this.#changed(true);
  }

  /** The Clinics tab: back to the booking if there is one, or to the start. */
  home() {
    this.step = this.booking ? "receipt" : "area";
    this.notice = "";
    this.#changed(true);
    return this.patient || !this.care.network.fresh ? OK : this.hospitals.open(); // Its sign-in shows on this tab too.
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

  /** The black button at the top right: one sign-in for every tab. */
  sign() { return this.care.sign(); }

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
      this.realMap = await (this.mapRequest ??= this.load("satara")); // The map and the list share one request.
      this.realMapState = "ready";
      return OK;
    } catch (error) {
      console.error("The map could not be read", error);
      this.mapRequest = null;
      this.realMapState = "offline";
      return refuse("The hospital list could not be read. Try again.");
    }
  }

  /** Hospitals within 20 km of a point near Satara in a straight line, shortest drive first. */
  hospitalsNear(point) {
    const near = (this.realMap?.hospitals ?? [])
      .map(({ x, y, ...hospital }) => ({ ...hospital, x: x * 1000, y: y * 1000 }))
      .map((hospital) => ({ ...hospital, straight_m: Math.round(Math.hypot(hospital.x - point.x, hospital.y - point.y)) }))
      .filter((hospital) => hospital.straight_m <= RADIUS_M);
    const drives = this.roads.drives(point, near);
    return near
      .map((hospital) => ({ ...hospital, drive_min: drives.get(hospital.id)?.minutes, road_m: drives.get(hospital.id)?.metres }))
      .sort((a, b) => (a.drive_min ?? Infinity) - (b.drive_min ?? Infinity) || a.straight_m - b.straight_m);
  }

  async loadSlots() {
    if (this.clinicAccess !== "allowed") return refuse("The visitor has not agreed to contact the clinics' site.");
    this.slotsState = "loading";
    this.#changed();
    // Two requests at once share one answer.
    this.loading ??= this.link.openSlots(this.data.instruction.service_code);
    let slots = null;
    try {
      slots = await this.loading;
    } catch (error) {
      console.error("The clinic's slots could not be read", error);
    }
    this.loading = null;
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
    if (!this.patient) return refuse(SIGN_IN);
    if (this.booking) return refuse("There is already a booking.");
    const offer = this.results().find((item) => item.slotId === slotId);
    if (!offer) return refuse("That slot does not exist.");
    if (version !== this.version) return refuse("The time, the place or the slots changed after that answer. Find the slots again.");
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

    const number = this.visitNumber;
    let outcome = null;
    let finish;
    const done = new Promise((resolve) => { finish = resolve; });
    const opened = this.link.open("book.html", { slot: slotId, code: this.demoCode, now: this.clock.now() }, {
      onMessage: (message) => {
        if (message.slotId !== slotId || number !== this.visitNumber) return;
        outcome = message.type;
        if (outcome === "confirmed") this.#record(offer, "reported", String(message.reference));
        if (outcome === "taken") {
          this.slots = this.slots?.filter((slot) => slot.slotId !== slotId) ?? null;
          this.version += 1;
        }
        if (outcome !== "sending") finish(outcome);
      },
      onClose: () => {
        if (number !== this.visitNumber) return finish("cancelled");
        this.windowOpen = false;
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
    this.windowOpen = Boolean(opened);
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
    const number = this.visitNumber;
    const params = { code: this.demoCode, slot: slotId, now: this.clock.now(), ...(reference && { ref: reference }) };
    const opened = this.link.open("find.html", params, {
      onMessage: (message) => {
        if (message.slotId !== slotId || !this.booking || number !== this.visitNumber) return;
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

  /** A request that headquarters has not answered yet, or the last one that it did, or null. */
  get callback() { return this.care.callback; }
  get waitsForCall() { return this.callback?.status === "waiting"; }

  /** Headquarters gets the request. The page says so only after the server saved it. */
  requestCallback() {
    if (!this.patient) return refuse(SIGN_IN);
    if (this.waitsForCall) return refuse("A callback is already requested.");
    return this.care.askCallback().then((answer) => {
      if (!answer.ok) this.care.tell(answer.reason, "bad"); // Not every screen of this tab has a place for a problem.
      return answer;
    });
  }

  restart() {
    this.#start();
    this.#followPlace();
    return this.#changed(true);
  }
}
