// Makes folders that any static host can serve.
//   dist/care and dist/clinic: the two sites, for two separate addresses
//   dist/preview: both in one folder, for looking at the design without two hosts
import { cpSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const from = (...parts) => join(root, "web", ...parts);
const to = (...parts) => join(root, "dist", ...parts);

function copySite(site, folder) {
  cpSync(from(site), folder, { recursive: true });
  cpSync(from("shared"), join(folder, "shared"), { recursive: true });
  // Here, shared/ sits inside the site, one level nearer than in the source.
  for (const name of readdirSync(join(folder, "js"))) {
    const file = join(folder, "js", name);
    if (extname(name) === ".js") writeFileSync(file, readFileSync(file, "utf8").replaceAll('"../../shared/', '"../shared/'));
  }
}

function replaceOnce(file, pattern, text) {
  const before = readFileSync(file, "utf8");
  const after = before.replace(pattern, text);
  if (after === before) throw new Error(`Nothing to replace in ${file}`);
  writeFileSync(file, after);
}

/** Puts this environment's two public addresses into both sites. */
function setAddresses() {
  const { CARE_URL, CLINIC_URL, VERCEL } = process.env;
  if (!CARE_URL && !CLINIC_URL && !VERCEL) return; // A build on your own computer.
  for (const [name, value, placeholder] of [
    ["CARE_URL", CARE_URL, "https://care.example/"],
    ["CLINIC_URL", CLINIC_URL, "https://clinic.example/"],
  ]) {
    // Stops the build, so a site with dead links is never published.
    if (!/^https:\/\/[a-z0-9.-]+\/$/.test(value ?? "")) {
      throw new Error(`${name} must be an https address that ends with "/". It is: ${value ?? "not set"}`);
    }
    for (const site of ["care", "clinic"]) replaceOnce(to(site, "shared", "config.js"), placeholder, value);
  }
}

rmSync(to(), { recursive: true, force: true });
copySite("care", to("care"));
copySite("clinic", to("clinic"));
setAddresses();

copySite("care", to("preview"));
copySite("clinic", to("preview", "clinic"));
for (const config of [to("preview", "shared", "config.js"), to("preview", "clinic", "shared", "config.js")]) {
  replaceOnce(config, 'CLINIC_OPENS_IN = "window"', 'CLINIC_OPENS_IN = "frame"');
  replaceOnce(config, /export const SITES = \{[\s\S]*?\n\};/, 'export const SITES = { care: "./", clinic: "clinic/" };');
}
console.log("Built dist/care, dist/clinic and dist/preview");
