// The one place for names and addresses. Change the project's name here only.
export const BRAND = {
  care: "Clinic Journey",
  clinic: "Demo Clinic Network",
};

const local = ["localhost", "127.0.0.1"].includes(location.hostname);

export const SITES = {
  // TODO before publishing: set the two public HTTPS addresses. Keep the trailing slash.
  care: local ? `http://${location.hostname}:4173/` : "https://care.example/",
  clinic: local ? `http://${location.hostname}:4174/` : "https://clinic.example/",
};

// "window": the clinic's pages open in their own window, on the clinic's own site.
// "frame": they open inside the page. scripts/build.mjs uses it for the one-address
// preview only, where pop-up windows are blocked.
export const CLINIC_OPENS_IN = "window";
