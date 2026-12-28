// Asks the published websites which parts work, and says what to do about the rest. It only reads.
//
//   npm run check-live                      the Development addresses
//   npm run check-live -- production        the Production addresses
//   npm run check-live -- https://care.example/ https://clinic.example/
import { fileURLToPath } from "node:url";

const SITES = {
  development: ["https://clinic-journey-care-dev.vercel.app/", "https://clinic-journey-clinic-dev.vercel.app/"],
  production: ["https://clinic-journey-care.vercel.app/", "https://clinic-journey-clinic.vercel.app/"],
};
const VERCEL = "Vercel, the care project, Settings, Environment Variables";

/** Returns [{ ok, what, todo }]. "get" is fetch. */
export async function checkLive([care, clinic], get = fetch) {
  const found = [];
  const say = (ok, what, todo = "") => found.push({ ok, what, todo: ok ? "" : todo });
  const read = async (address, as = "json") => {
    try {
      const answer = await get(address, { signal: AbortSignal.timeout(25_000), redirect: "follow" });
      return { status: answer.status, body: answer.ok ? await answer[as]() : null };
    } catch { return { status: 0, body: null }; }
  };
  const at = (base, path) => new URL(path, base).href;
  const [page, health, network, config, times, clinicPage, clinicHealth] = await Promise.all([
    read(care, "text"), read(at(care, "api/health")), read(at(care, "agent-manifest.json")), read(at(care, "shared/config.js"), "text"),
    read(at(clinic, "data/availability.json")), read(clinic, "text"), read(at(clinic, "api/health")),
  ]);

  say(Boolean(page.body), `Care site: ${care}`, "It does not open. Look at the newest deployment in Vercel, and read its build log.");
  const parts = health.body?.parts;
  if (page.body && !parts) say(false, "The care site's own report", "This version has no report, or the server failed. Deploy the newest version.");
  if (parts) {
    say(parts.signIn === "ready", "Sign-in", parts.signIn === "missing" ? `PATIENT_DATA_KEY is missing. Add it in ${VERCEL}, and deploy again.` : "PATIENT_DATA_KEY is not 32 bytes in base64. Make a new one as the README says, and deploy again.");
    say(parts.records !== "unreachable", parts.records === "browser" ? "Records: kept in each visitor's browser, because there is no database" : "Records: the database", "The database did not answer. Try again in a minute. If it stays so, open the database in Vercel under Storage, and check that DATABASE_URL is its address.");
    say(parts.assistant === "set", "The care site's assistant has a key", `The AI key is missing, so "Need help?" is hidden. Add it in ${VERCEL}, as the README says, and deploy again.`);
  }
  if (clinicHealth.body?.parts) say(clinicHealth.body.parts.assistant === "set", "The clinic site's assistant has a key", "The AI key is missing in the clinic project. Add it there too, and deploy again.");
  say(Boolean(clinicPage.body), `Clinic site: ${clinic}`, "It does not open. Look at the newest deployment in Vercel, and read its build log.");
  say(Array.isArray(times.body) && times.body.length > 0, "The clinics' open times", 'Visitors see "The clinics aren\'t answering". The clinic site must publish data/availability.json.');
  say(Boolean(network.body?.networks?.length), "The care site's agents are published", "agent-manifest.json is missing. Read the build log.");
  if (config.body && network.body) {
    const right = (network.body.allowed_peers ?? []).includes(new URL(clinic).origin) && config.body.includes(new URL(clinic).origin);
    say(right, "The care site knows this clinic site", `CLINIC_URL in the care project must be ${clinic}. Correct it, and deploy again.`);
  }
  return found;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const given = process.argv.slice(2);
  const sites = given.length === 2 ? given.map((item) => (item.endsWith("/") ? item : `${item}/`)) : SITES[given[0] ?? "development"];
  if (!sites) {
    console.error("Please give development, production, or the two addresses.");
    process.exit(2);
  }
  const found = await checkLive(sites);
  for (const { ok, what, todo } of found) console.log(`${ok ? "OK  " : "FIX "} ${what}${todo ? `\n     ${todo}` : ""}`);
  console.log(found.every((item) => item.ok) ? "\nEvery part is ready. Whether the AI key itself works: npm run check-ai." : "\nSome parts need you.");
  process.exitCode = found.every((item) => item.ok) ? 0 : 1;
}
