// Makes folders that any static host can serve.
//   dist/care and dist/clinic: the two sites, for two separate addresses
//   dist/scans-pine, -kettle and -harbour: one site for each scan centre
//   dist/scans-<id>: a new centre's own site, when SCAN_CENTRE holds its settings (kit/README.md)
//   dist/preview: both in one folder, for looking at the design without two hosts
import { cpSync, existsSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { CENTRES, centreFrom, problemsOf } from "../server/scans/centres.js";
import { NETWORK, SCAN_IDS, fillAddresses, fillCentre, holdsAddresses, networkOf, readMore } from "./addresses.mjs";
import { addVersions } from "./versions.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const from = (...parts) => join(root, "web", ...parts);
const to = (...parts) => join(root, "dist", ...parts);

function copySite(site, folder) {
  cpSync(from(site), folder, { recursive: true });
  cpSync(from("shared"), join(folder, "shared"), { recursive: true });
  // Here, shared/ sits inside the site, one level nearer than in the source.
  for (const name of readdirSync(join(folder, "js"), { recursive: true })) {
    const file = join(folder, "js", name);
    if (extname(name) === ".js") writeFileSync(file, readFileSync(file, "utf8").replace(/"((?:\.\.\/)+)\.\.\/shared\//g, '"$1shared/'));
  }
}

function replaceOnce(file, pattern, text) {
  const before = readFileSync(file, "utf8");
  const after = before.replace(pattern, text);
  if (after === before) throw new Error(`Nothing to replace in ${file}`);
  writeFileSync(file, after);
}

const NO_SITES = /export const SITES = \{[\s\S]*?\n\};/;

/** This environment's addresses, or null for a build on your own computer. */
function readAddresses() {
  const { CARE_URL, CLINIC_URL, BOOKING_API_URL, SCAN_CENTRE, SCAN_URLS, VERCEL } = process.env;
  if (!CARE_URL && !CLINIC_URL && !VERCEL) return null;
  if (SCAN_CENTRE) return null; // A scan centre's own project. It links to no other site.
  const site = (name) => {
    const value = process.env[name];
    // Stops the build, so a site with dead links is never published.
    if (!/^https:\/\/[a-z0-9.-]+\/$/.test(value ?? "")) {
      throw new Error(`${name} must be an https address that ends with "/". It is: ${value ?? "not set"}`);
    }
    return value.slice(0, -1);
  };
  const bookingApi = BOOKING_API_URL ? site("BOOKING_API_URL") : "";
  const scans = (SCAN_URLS ?? "").split(",").map((item) => item.trim()).filter(Boolean).map((item) => new URL(item).origin);
  if (scans.length && scans.length !== SCAN_IDS.length) throw new Error(`SCAN_URLS needs one address for each centre, in this order: ${SCAN_IDS.join(", ")}`);
  const more = readMore(process.env);
  if (more.length && !scans.length) throw new Error("MORE_CENTRES needs SCAN_URLS too");
  return {
    scans, more,
    care: site("CARE_URL"),
    clinic: site("CLINIC_URL"),
    bookingApi: bookingApi && `${bookingApi}/`,
  };
}

/** Changes the text of every file that may hold an address or a name. */
function fill(folder, change) {
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name);
    const path = relative(folder, file);
    if (!holdsAddresses(path)) continue;
    const before = readFileSync(file, "utf8");
    const after = change(before, path);
    if (after !== before) writeFileSync(file, after);
  }
}

function setAddresses(folder, addresses) {
  fill(folder, (text, path) => {
    const after = fillAddresses(text, path, addresses);
    if (addresses.scans.length && SCAN_IDS.some((id) => after.includes(`https://${id}.example`))) throw new Error(`A scan centre's address is missing in ${path}`);
    if (after.includes("https://care.example") || after.includes("https://clinic.example")) throw new Error(`An address is missing in ${path}`);
    return after;
  });
}

rmSync(to(), { recursive: true, force: true });
const addresses = readAddresses();
for (const site of ["care", "clinic"]) {
  copySite(site, to(site));
  cpSync(join(root, "vendor", "agentify-website", "runtime"), to(site, "runtime"), { recursive: true });
  // Without scan centres nobody can be asked, so the rescue desk is not published.
  if (site === "care" && addresses && !addresses.scans.length) rmSync(to(site, "rescue"), { recursive: true });
  if (addresses) setAddresses(to(site), addresses);
  addVersions(to(site)); // Last, because the version depends on what is in the files.
}

const PLANNER = ["india.js", "reachability.js", "network/matching.js", "network/rescue.js"];
const { SCAN_CENTRE = "" } = process.env;
const mine = centreFrom(SCAN_CENTRE);
if (SCAN_CENTRE && !mine) {
  let own = null;
  try { own = JSON.parse(SCAN_CENTRE); } catch { /* It is no JSON, so it was meant as a name. */ }
  throw new Error(own ? `SCAN_CENTRE is not right yet: ${problemsOf(own).join("; ")}. See kit/README.md` : `SCAN_CENTRE must be one of: ${Object.keys(CENTRES).join(", ")}. Or a new centre's settings as JSON: see kit/README.md`);
}
for (const [id, centre] of Object.entries({ ...CENTRES, ...(mine && { [mine.id]: mine.centre }) })) {
  const folder = to(`scans-${id}`);
  copySite("scans", folder);
  cpSync(join(root, "vendor", "agentify-website", "runtime"), join(folder, "runtime"), { recursive: true });
  // The care network's own planner. The lights-out page works while the care site is down, so it needs its own.
  for (const name of PLANNER) cpSync(from("care", "js", name), join(folder, "planner", name));
  replaceOnce(join(folder, "shared", "config.js"), NO_SITES, "export const SITES = {};");
  fill(folder, (text) => fillCentre(text, id, centre));
  for (const end of [".hocon", ".network.json"]) renameSync(join(folder, NETWORK + end), join(folder, networkOf(id) + end));
  addVersions(folder);
}

copySite("care", to("preview"));
copySite("clinic", to("preview", "clinic"));
rmSync(to("preview", "rescue"), { recursive: true });
for (const config of [to("preview", "shared", "config.js"), to("preview", "clinic", "shared", "config.js")]) {
  replaceOnce(config, "PREVIEW = false", "PREVIEW = true");
  replaceOnce(config, NO_SITES, 'export const SITES = { care: "./", clinic: "clinic/" };');
}
if (!existsSync(to("care", ".well-known"))) throw new Error("The agent files are missing. Run: npm run agents");
console.log("Built dist/care, dist/clinic, dist/scans-* and dist/preview");
