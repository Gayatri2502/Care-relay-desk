// Runs every site on this computer, each on its own address, as they will be when published:
// the care site, the clinics' site, and the three scan centres.
//   node scripts/serve.mjs            serves web/
//   node scripts/serve.mjs --dist     serves the built folders in dist/
//   node scripts/serve.mjs --centre kit/centre.example.json   adds a new centre to the network
//
// The host names differ on purpose. On a local address the official runtime also keeps
// a visitor's AI key in a cookie, and one host name would send it to the other site too.
import { randomBytes } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chat, models } from "../server/model.js";
import { ledger } from "../server/care/ledger.js";
import { tour } from "../server/care/tour.js";
import { panel } from "../server/care/panels.js";
import { patients } from "../server/patients.js";
import { CENTRES as OURS, centreFrom, problemsOf } from "../server/scans/centres.js";
import { MemoryStore } from "../server/scans/copy-store.js";
import { copies } from "../server/scans/copies.js";
import { scans } from "../server/scans/desk.js";
import { NETWORK, fillAddresses, fillCentre, holdsAddresses, networkOf, readMore } from "./addresses.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const fromDist = process.argv.includes("--dist");
const PORTS = { care: Number(process.env.CARE_PORT ?? 4173), clinic: Number(process.env.CLINIC_PORT ?? 4174) };
const HOSTS = { care: `127.0.0.1:${PORTS.care}`, clinic: `localhost:${PORTS.clinic}` };
/** A new centre's settings from the join kit, to try them before anything is published. */
const file = process.argv.includes("--centre") ? readFileSync(process.argv[process.argv.indexOf("--centre") + 1], "utf8") : "";
const joined = file && centreFrom(file);
if (file && !joined) throw new Error(problemsOf(JSON.parse(file)).join("\n"));
const CENTRES = { ...OURS, ...(joined && { [joined.id]: joined.centre }) };
const SCAN_PORT = Number(process.env.SCAN_PORT ?? 4176); // The first of three. The booking service has 4175.
Object.keys(CENTRES).forEach((id, i) => {
  PORTS[`scans-${id}`] = SCAN_PORT + i;
  HOSTS[`scans-${id}`] = `${id}.localhost:${SCAN_PORT + i}`; // Browsers know that this is your own computer.
});
/** "scans-pine" is the centre "pine". Nothing for the two other sites. */
const centreOf = (site) => (site.startsWith("scans-") ? site.slice("scans-".length) : "");
const addresses = {
  care: `http://${HOSTS.care}`,
  clinic: `http://${HOSTS.clinic}`,
  bookingApi: process.env.BOOKING_API_URL ?? "",
};
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8",
};
const rules = JSON.parse(readFileSync(join(root, "vercel.json"), "utf8")).headers;

/** The same headers as on Vercel. Locally, the pages may also reach http addresses. */
function headersFor(path, query) {
  // While you work on web/, a change shows after a reload.
  const headers = { "Cache-Control": fromDist ? "public, max-age=0, must-revalidate" : "no-store" };
  for (const rule of rules) {
    if (!new RegExp(`^${rule.source}$`).test(path)) continue;
    if (rule.has?.some(({ type, key }) => type !== "query" || !query.has(key))) continue;
    for (const { key, value } of rule.headers) {
      headers[key] = key === "Content-Security-Policy"
        ? value.replace(/(connect-src|frame-src) ([^;]*https:)/g, "$1 $2 http://localhost:* http://127.0.0.1:*") : value;
    }
  }
  return headers;
}

/** Shared files and the runtime live once in the source. The build copies them. */
function fileFor(site, path) {
  path = path.replace(`${sep}rescue${sep}runtime${sep}`, `${sep}runtime${sep}`); // As "rewrites" in vercel.json does.
  if (fromDist) return join(root, "dist", site, path);
  if (path.startsWith(`${sep}shared${sep}`)) return join(root, "web", path);
  if (path.startsWith(`${sep}runtime${sep}`)) return join(root, "vendor", "agentify-website", path);
  if (centreOf(site) && path.startsWith(`${sep}planner${sep}`)) return join(root, "web", "care", "js", path.slice("/planner/".length));
  if (centreOf(site)) path = path.replace(networkOf(centreOf(site)), NETWORK);
  return join(root, "web", centreOf(site) ? "scans" : site, path);
}

/** The functions in api/, as Vercel runs them. Set MODEL_KEY to switch the assistant on. */
const care = Object.fromEntries(["patient", "partner", "hq"].map((role) => [`POST /api/care/${role}`, panel(role)]));
care["POST /api/care/tour"] = tour;
care["GET /api/care/ledger"] = ledger;
// On this computer a new key each time is enough. Every sign-in and demo record ends with it.
if (!process.env.PATIENT_DATA_KEY && !process.env.DATABASE_URL) process.env.PATIENT_DATA_KEY = randomBytes(32).toString("base64");
const SCAN_KEY = process.env.SCAN_KEY ?? randomBytes(32).toString("base64");
if (joined) process.env.MORE_CENTRES = JSON.stringify([{ id: joined.id, name: joined.centre.name, url: `http://127.0.0.1:${PORTS[`scans-${joined.id}`]}` }]);
process.env.SCAN_URLS ??= Object.keys(OURS).map((id) => `http://127.0.0.1:${PORTS[`scans-${id}`]}`).join(",");
addresses.scans = process.env.SCAN_URLS.split(",").map((item) => item.trim()).filter(Boolean);
addresses.more = readMore(process.env);

/** The addresses of one site. A scan centre has its own booking desk, and nothing of the care site. */
const MODEL = { "GET /api/models": models, "POST /api/chat/completions": chat };
const routes = (site) => {
  const id = centreOf(site);
  if (!id) return { ...MODEL, "GET /api/patient": patients, "POST /api/patient": patients, ...care };
  // As when published, one centre keeps locked copies for hospitals.
  const env = { SCAN_CENTRE: id === joined?.id ? file : id, SCAN_KEY, LEDGER_URL: addresses.care, SCAN_URLS: process.env.SCAN_URLS, ...(id === "harbour" && { COPY_STORE: new MemoryStore() }) };
  const desk = (request) => scans(request, env);
  return { ...MODEL, "GET /api/scans": desk, "POST /api/scans": desk, "POST /api/copies": (request) => copies(request, env) };
};

async function serveApi(api, request, response) {
  const handler = api[`${request.method} ${request.url.split("?")[0]}`];
  if (!handler) return response.writeHead(404).end("Not found");
  const answer = await handler(new Request(`http://${request.headers.host}${request.url}`, {
    method: request.method, headers: request.headers,
    ...(request.method === "POST" && { body: Readable.toWeb(request), duplex: "half" }),
  }));
  response.writeHead(answer.status, { ...Object.fromEntries(answer.headers), "set-cookie": answer.headers.getSetCookie() });
  if (answer.body) Readable.fromWeb(answer.body).on("error", () => response.destroy()).pipe(response);
  else response.end();
}

function serve(site) {
  const api = routes(site);
  const id = centreOf(site);
  createServer((request, response) => {
    if (request.url.startsWith("/api/")) return serveApi(api, request, response);
    let path;
    let query;
    try {
      const address = new URL(request.url, "http://x");
      query = address.searchParams;
      path = normalize(decodeURIComponent(address.pathname));
    } catch {
      return response.writeHead(400).end("Bad address");
    }
    const page = !path.includes("..") && (path.endsWith(sep) || extname(path) === ".html");
    // The scan centres' pages also open on 127.0.0.1, because the official check knows no other local name.
    if (page && !id && request.headers.host !== HOSTS[site]) {
      return response.writeHead(307, { Location: `http://${HOSTS[site]}${request.url}` }).end();
    }
    if (path.endsWith(sep)) path += "index.html";
    const file = fileFor(site, path);
    let found = false;
    try { found = file.startsWith(root) && statSync(file).isFile(); } catch { /* not found */ }
    if (!found) return response.writeHead(404, { "Access-Control-Allow-Origin": "*" }).end("Not found");
    response.writeHead(200, {
      ...headersFor(path.replaceAll(sep, "/"), query),
      "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
    });
    const body = readFileSync(file);
    if (!holdsAddresses(path)) return response.end(body);
    const filled = fillAddresses(body.toString("utf8"), path, addresses);
    return response.end(id ? fillCentre(filled, id, CENTRES[id]) : filled);
  }).listen(PORTS[site], "127.0.0.1", () => console.log(`${site}: http://${HOSTS[site]}/`));
}

Object.keys(PORTS).forEach(serve);
