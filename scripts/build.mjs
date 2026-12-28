// Makes folders that any static host can serve.
//   dist/care and dist/clinic: the two sites, for two separate addresses
//   dist/preview: both in one folder, for looking at the design without two hosts
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { fillAddresses, holdsAddresses } from "./addresses.mjs";
import { addVersions } from "./versions.mjs";
import { models } from "../server/model.js";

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

/** The site works without these, but not all of it. The build says so in its log and goes on. */
function noteMissing(env) {
  if (!models(null, env).ok) console.warn("Note: the assistant has no AI key in this environment. It stays hidden, and the contest's official check fails. The README says how to add one.");
  if (!env.PATIENT_DATA_KEY) console.warn("Note: PATIENT_DATA_KEY is not set for this environment. On the care site, nobody can sign in. The clinic site does not need it.");
}

/** This environment's addresses, or null for a build on your own computer. */
function readAddresses() {
  const { CARE_URL, CLINIC_URL, BOOKING_API_URL, VERCEL } = process.env;
  if (!CARE_URL && !CLINIC_URL && !VERCEL) return null;
  const site = (name) => {
    // A forgotten "/" at the end is not worth a failed build.
    const value = process.env[name]?.trim().replace(/^(https:\/\/[a-z0-9.-]+)$/, "$1/");
    // Stops the build, so a site with dead links is never published.
    if (!/^https:\/\/[a-z0-9.-]+\/$/.test(value ?? "")) {
      throw new Error(`${name} must be an https address that ends with "/". It is: ${value ?? "not set"}`);
    }
    return value.slice(0, -1);
  };
  if (VERCEL) noteMissing(process.env);
  const bookingApi = BOOKING_API_URL ? site("BOOKING_API_URL") : "";
  return {
    care: site("CARE_URL"),
    clinic: site("CLINIC_URL"),
    bookingApi: bookingApi && `${bookingApi}/`,
  };
}

function setAddresses(folder, addresses) {
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name);
    const path = relative(folder, file);
    if (!holdsAddresses(path)) continue;
    const before = readFileSync(file, "utf8");
    const after = fillAddresses(before, path, addresses);
    if (after.includes("https://care.example") || after.includes("https://clinic.example")) throw new Error(`An address is missing in ${path}`);
    if (after !== before) writeFileSync(file, after);
  }
}

rmSync(to(), { recursive: true, force: true });
const addresses = readAddresses();
for (const site of ["care", "clinic"]) {
  copySite(site, to(site));
  cpSync(join(root, "vendor", "agentify-website", "runtime"), to(site, "runtime"), { recursive: true });
  if (addresses) setAddresses(to(site), addresses);
  addVersions(to(site)); // Last, because the version depends on what is in the files.
}

copySite("care", to("preview"));
copySite("clinic", to("preview", "clinic"));
for (const config of [to("preview", "shared", "config.js"), to("preview", "clinic", "shared", "config.js")]) {
  replaceOnce(config, "PREVIEW = false", "PREVIEW = true");
  replaceOnce(config, /export const SITES = \{[\s\S]*?\n\};/, 'export const SITES = { care: "./", clinic: "clinic/" };');
}
if (!existsSync(to("care", ".well-known"))) throw new Error("The agent files are missing. Run: npm run agents");
console.log("Built dist/care, dist/clinic and dist/preview");
