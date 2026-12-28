// The 112 panel. It opens at once, with no question and no model: typed danger words, the
// assistant's action and its answer all end here. The visitor presses Call. This page never calls.
import { page } from "./session.js";

const $ = (selector) => document.querySelector(selector);
/** The words that the agents must use for danger, in the three languages of the panel. */
const SAID = /call 112 now|अभी 112 पर कॉल|आत्ताच 112/iu;

/** notSent: the visitor's message was kept here, away from the assistant. */
export function showEmergency({ notSent = false } = {}) {
  $("#sos-stopped").hidden = !notSent;
  if (!$("#sos-sheet").matches(":popover-open")) $("#sos-sheet").showPopover();
  page.hand?.offer("#sos-call", "Press here to call");
}

/** Opens the panel when an answer says to call, also when the model forgot the action. */
export function watchAnswer(text) { if (SAID.test(text)) showEmergency(); }
