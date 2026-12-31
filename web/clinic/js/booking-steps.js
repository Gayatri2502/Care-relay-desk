import { TEXT, WHOLE, list, object, withResult } from "../../shared/results.js";
import { HOLD_MS } from "./booking-store.js";

/** How a booking works on this site, as facts for the second agent. The same for people and other sites. */
export const bookingSteps = () => ({
  how_to_book: ["Choose an open time in the list on this site's first page.", "Type any name that the front desk should use.", "Press Confirm booking. The page then shows a reference."],
  hold_seconds: HOLD_MS / 1000,
  hold: "The time is kept only while that page is open, and never longer than this. Without Confirm booking, nothing is booked.",
  look_up: "On the first page, type the reference and the visitor code and press Find my booking.",
  cancel: "Before Confirm booking, press Cancel. A confirmed booking cannot be cancelled on this site.",
  payment: "Visitors pay at the clinic. This site takes no payment.",
  privacy: "The name is not kept. Any name works.",
  demo: "This website is a demo, so no clinic visit is booked for anyone.",
});

export const stepsAction = (extra = {}) => withResult({
  name: "get_booking_steps",
  effect: "read",
  description: "Read how booking works on this site: the steps, how long a time is kept, how to look a booking up, cancelling and payment. It has no slots, no times and no bookings. Changes nothing.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  outputSchema: object({ how_to_book: list(TEXT), hold_seconds: WHOLE, hold: TEXT, look_up: TEXT, cancel: TEXT, payment: TEXT, privacy: TEXT, demo: TEXT }, ["how_to_book", "hold_seconds"]),
  execute: bookingSteps,
  ...extra,
});
