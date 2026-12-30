// The one place for names and addresses. Change the project's name here only.
export const BRAND = {
  care: "Clinic Journey",
  clinic: "Demo Clinic Network",
  scans: "Demo Scan Centre", // The build puts each centre's own name here: server/scans/centres.js.
};

// scripts/serve.mjs and scripts/build.mjs replace the .example addresses, here and in the
// agent files, so each environment links to its own pair of sites.
export const SITES = {
  care: "https://care.example/",
  clinic: "https://clinic.example/",
};

// Off for now: no page asks for the visitor's location, and nothing needs it. location.js and its
// buttons are still there, so true brings them back.
export const LIVE_LOCATION = false;

// The booking service (service/). Empty: bookings stay in this browser.
export const BOOKING_API = "";

// True only in the one-address preview that scripts/build.mjs makes. It has no assistant.
export const PREVIEW = false;
