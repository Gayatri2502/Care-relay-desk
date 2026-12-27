// The one place for names and addresses. Change the project's name here only.
export const BRAND = {
  care: "Clinic Journey",
  clinic: "Demo Clinic Network",
};

// scripts/serve.mjs and scripts/build.mjs replace the .example addresses, here and in the
// agent files, so each environment links to its own pair of sites.
export const SITES = {
  care: "https://care.example/",
  clinic: "https://clinic.example/",
};

// The booking service (service/). Empty: bookings stay in this browser.
export const BOOKING_API = "";

// "window": the clinic's pages open in their own window, on the clinic's own site.
// "frame": they open inside the page. scripts/build.mjs uses it for the one-address
// preview only, where pop-up windows are blocked. That preview has no assistant.
export const CLINIC_OPENS_IN = "window";
