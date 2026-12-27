// Starts the assistant on the care site. The page works without it.
import { checkProposal } from "./site-actions.js";
import { Assistant } from "./shared/assistant.js";
import { CLINIC_OPENS_IN } from "./shared/config.js";
import { clockText, minutesText } from "./shared/time.js";
import { page } from "./js/session.js";
import { privateDetail, soundsLikeEmergency } from "./js/safety.js";

const isClinics = (info) => info.peerOrigin === page.link.host;

const options = {
  greeting: "Hello. I can find a clinic that can see you in time, tell you what a visit costs, or help you book. What would you like to know?",

  dialogs: {
    book_slot: {
      title: "Shall we book this time?",
      sentence: "The clinic's window will open and keep this time for you for 90 seconds. Nothing is booked until you confirm there.",
      confirm: "Yes, open the booking",
      decline: "Not now",
    },
    request_callback: {
      title: "Ask for a call back?",
      sentence: "Your care coordinator gets this request. This is a demo, so nobody will call.",
      confirm: "Yes, ask for a call",
      decline: "No, thanks",
    },
  },

  reviewDetails(action, args) {
    if (action === "request_callback") {
      return page.callback ? { refusal: "A callback is already requested." }
        : { Coordinator: page.data.coordinator.name, Asked: clockText(page.clock.now()) };
    }
    const check = checkProposal(page, args);
    if (!check.ok) return { refusal: check.reason };
    const { clinic, slotStart } = check.offer;
    return {
      Clinic: `${clinic.name}, ${clinic.place}`,
      Slot: clockText(slotStart),
      Drive: minutesText(clinic.travelMin),
      "Leave by": clockText(page.leaveBy(slotStart, clinic)),
    };
  },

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
    if (!soundsLikeEmergency(text)) return false;
    document.querySelector("#sos-stopped").hidden = false;
    document.querySelector("#sos-sheet").showPopover();
    return true;
  },
};

// The one-address preview shows the design only.
if (CLINIC_OPENS_IN === "window") await Assistant.start(options);
