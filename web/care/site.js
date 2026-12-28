// Starts the assistant on the care site. The page works without it.
import { checkCallback, checkDemo, checkProposal, checkRequest } from "./site-actions.js";
import { AgentHand } from "./shared/agent-hand.js";
import { Assistant } from "./shared/assistant.js";
import { PREVIEW } from "./shared/config.js";
import { clockText, minutesText } from "./shared/time.js";
import { kmText } from "./js/reachability.js";
import { page } from "./js/session.js";
import { dayText } from "./shared/time-zone.js";
import { departmentName } from "./shared/departments.js";
import { choices, plainAnswer, prepare, showChoice } from "./js/assistant-care.js";
import { showEmergency, watchAnswer } from "./js/emergency.js";
import { holdsLongNumber, privateDetail, soundsLikeEmergency } from "./js/safety.js";

const isClinics = (info) => info.peerOrigin === page.link.host;

page.hand = new AgentHand();
page.showEmergency = showEmergency;

const options = {
  hand: page.hand,
  onAnswer: watchAnswer,
  greeting: "Hello. Tell me what is wrong, and I will look for who can see you soonest. I can also book it for you, or list hospitals near you. How can I help?",

  dialogs: {
    use_demo_patient: {
      title: "Open a demo patient?",
      sentence: "Nobody is signed in, so we don't know where to start from. This signs in an invented patient on this website.",
      confirm: "Yes, open one",
      decline: "Not now",
      declined: "You chose Not now, so nobody was signed in.",
    },
    set_place: {
      title: "Start from this place?",
      sentence: "Every drive on this website is then worked out from there. Clinics and providers don't see it.",
      confirm: "Yes, start there",
      decline: "Not now",
      declined: "You chose Not now, so your starting place stays as it was.",
    },
    book_care: {
      title: "Book this visit?",
      sentence: "They see your name, age and language, but not where you are. This is a demo, so no real provider gets it.",
      confirm: "Yes, book it",
      decline: "Not now",
      declined: "You chose Not now, so nothing was booked.",
      done: ({ status }) => (/not booked/.test(status) ? "Your request is waiting for their answer. It is not booked yet." : ""),
    },
    move_care: {
      title: "Change this appointment?",
      sentence: "You keep the old time until the new one is saved. This is a demo, so no real provider gets it.",
      confirm: "Yes, change it",
      decline: "Not now",
      declined: "You chose Not now, so your appointment stays as it was.",
      done: ({ status }) => (/not booked/.test(status) ? "Your new time is waiting for their answer. It is not booked yet." : ""),
    },
    book_slot: {
      title: "Shall we book this time?",
      sentence: "The clinic's page will open here and keep this time for you for 90 seconds. Nothing is booked until you confirm there.",
      confirm: "Yes, open the booking",
      decline: "Not now",
      declined: "You chose Not now, so nothing was booked.",
    },
    request_visit: {
      title: "Send this request?",
      sentence: "The visit is booked only when the hospital accepts. This is a demo, so the hospital does not get it.",
      confirm: "Yes, send it",
      decline: "Not now",
      declined: "You chose Not now, so nothing was sent to the hospital.",
      done: () => "Your request is waiting for the hospital. It is not booked until they accept.",
    },
    request_callback: {
      title: "Ask for a call back?",
      sentence: "Headquarters gets this request, with your name and the phone number in your profile. This is a demo, so nobody will call.",
      confirm: "Yes, ask for a call",
      decline: "No, thanks",
      declined: "You said no, so nobody was asked to call you.",
    },
  },

  reviewDetails(action, args) {
    if (action === "use_demo_patient") {
      const check = checkDemo(page, args);
      return check.ok ? { Patient: args.name ? check.found?.name ?? args.name : "The first one in the list" } : { refusal: check.reason };
    }
    if (action === "set_place") return { "New starting place": args.place };
    if (action === "request_callback") {
      const refusal = checkCallback(page);
      return refusal ? { refusal }
        : { Coordinator: page.data.coordinator.name, Asked: clockText(page.clock.now()) };
    }
    if (action === "book_care") {
      const plan = prepare(page, action, args);
      if (!plan.ok) return { refusal: plan.reason, say: plan.say_this };
      const { care } = page;
      const { provider } = plan;
      return {
        With: provider.name, Where: provider.area, When: care.when(plan.slotStart), Drive: `About ${plan.travelMin} min, ${plan.km.toFixed(1)} km`,
        For: care.patient.name, "Type of doctor": departmentName(plan.service), "Fee, paid there": `₹${provider.fee}`, Booking: provider.instant ? "Confirmed at once" : "Only when they accept",
      };
    }
    if (action === "move_care") {
      const plan = prepare(page, action, args);
      if (!plan.ok) return { refusal: plan.reason, say: plan.say_this };
      const { care } = page;
      return { With: care.network.providerName(plan.visit), Now: care.when(plan.visit.slotStart), "New time": care.when(plan.slotStart), For: care.patient.name };
    }
    if (action === "request_visit") {
      const check = checkRequest(page, args);
      if (!check.ok) return { refusal: check.reason, say: check.say_this };
      return {
        Hospital: check.hospital.name, Distance: `About ${check.hospital.km.toFixed(1)} km`, "Type of doctor": departmentName(args.department),
        Day: dayText(check.day, page.hospitals.today), "Time of day": check.part, ...(args.note && { Note: args.note }),
      };
    }
    const check = checkProposal(page, args);
    if (!check.ok) return { refusal: check.reason };
    const { clinic, slotStart } = check.offer;
    return {
      Clinic: `${clinic.name}, ${clinic.place}`,
      Slot: clockText(slotStart),
      Drive: `${minutesText(clinic.travelMin)}, ${kmText(clinic.roadM)} by road`,
      "Leave by": clockText(page.leaveBy(slotStart, clinic)),
    };
  },

  /** The pointer opens the free times and chooses one. Then the visitor is asked, and nothing is booked before their yes. */
  async prepare(action) {
    if (!["book_care", "move_care"].includes(action)) return null;
    const shown = await showChoice(page, page.care.plan.plan);
    return shown.ok ? null : { refusal: shown.reason, say: shown.say_this };
  },
  onNo(action) {
    if (["book_care", "move_care"].includes(action)) page.care.closeSheet();
  },

  choices: () => choices(page.care),

  calls: {
    start(text, interaction) {
      if (!interaction) return plainAnswer(page, text);
      // A press on one of our own buttons. It goes through the same checks and the same question as any other call.
      let pressed = null;
      try { pressed = JSON.parse(interaction.value); } catch { /* Not one of ours. */ }
      return ["website_book_care", "website_move_care", "website_find_times"].includes(pressed?.name) ? pressed : null;
    },
    first(name, args, offered) {
      const signIn = { name: "website_use_demo_patient", args: {} };
      if (["website_book_care", "website_find_slots"].includes(name) && !page.patient) return signIn;
      if (name === "website_find_slots" && page.clinicAccess === "unasked" && offered.includes("clinic_slots")) {
        return { name: "clinic_slots", args: { request: "Which urgent_exam slots are open, and what does each clinic charge?" } };
      }
      // A request goes only to a hospital from the list for this type of doctor, so the list comes first.
      if (name === "website_request_visit" && page.patient && page.hospitals.offeredFor !== args.department) return { name: "website_find_doctor", args: { department: args.department } };
      return null;
    },
    declined: (name) => (name === "website_use_demo_patient"
      ? "Nobody is signed in, so I don't know where you start from. You can press \"Sign in\" at the top right of the page whenever you like."
      : `${options.dialogs[name.replace("website_", "")]?.declined ?? ""} Is there something else I can help you with?`.trim()),
    // To book at Clinic A to D, the answer of the first specialist is only the first half.
    // The list of times or hospitals is the answer to a question, but only the first half of a booking.
    unfinished: (name, offered, request) => (name === "website_find_slots" && offered.includes("website_book_slot"))
      || (name === "website_find_doctor" && /\b(?:visit|book\w*|appointment|request|reserve|send|today|tomorrow|morning|afternoon|evening|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/i.test(`${request} ${page.lastMessage ?? ""}`)),
    goesOn: (agent, text) => agent === "access_finder" && /\b(?:book|reserve|take)\b/i.test(text),
  },

  notLookedUp: () => (page.patient
    ? "I could not find that on this website, so I won't guess. Please ask me again, or use the page: every step works with its buttons."
    : "I can look that up when somebody is signed in. Press Sign in at the top of the page, and open one of the demo patients."),

  refuseContact(info) {
    const found = privateDetail(info.requestText ?? "", page);
    return found && `Nothing was sent. The request to ${info.peerOrigin} named ${found}. Ask again without it.`;
  },

  consentNote: (info) => (isClinics(info)
    ? "We'll ask for their open times and fees during this visit. We won't tell them your name or where you are."
    : null),

  consentWords: (info) => (isClinics(info)
    ? { title: "May we ask the clinics for you?", yes: "Yes, ask them", no: "No, thanks" }
    : null),

  onConsent(info, allowed) {
    if (!isClinics(info) || page.clinicAccess === "allowed") return;
    if (allowed) page.allowClinics();
    else page.declineClinics();
  },

  stopMessage(text) {
    const number = holdsLongNumber(text);
    document.querySelector("#assistant-stopped").hidden = !number;
    if (number) return true;
    page.lastMessage = text;
    if (!soundsLikeEmergency(text)) return false;
    showEmergency({ notSent: true });
    return true;
  },
};

// The one-address preview shows the design only.
if (!PREVIEW) await Assistant.start(options);

// Nothing that one patient said may stay on the screen for the next one.
page.care.onPerson = () => document.querySelector("#ns-newchat")?.click();
