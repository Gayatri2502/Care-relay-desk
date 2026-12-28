// Runs both sites on this computer, on two addresses, as they will be when published.
//   node scripts/serve.mjs            serves web/
//   node scripts/serve.mjs --dist     serves the built folders in dist/
//
// The two host names differ on purpose. On a local address the official runtime also keeps
// a visitor's AI key in a cookie, and one host name would send it to the other site too.
import { randomBytes } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chat, models } from "../server/model.js";
import { panel } from "../server/care/panels.js";
import { patients } from "../server/patients.js";
import { health } from "../server/health.js";
import { fillAddresses, holdsAddresses } from "./addresses.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const fromDist = process.argv.includes("--dist");
const PORTS = { care: Number(process.env.CARE_PORT ?? 4173), clinic: Number(process.env.CLINIC_PORT ?? 4174) };
const HOSTS = { care: `127.0.0.1:${PORTS.care}`, clinic: `localhost:${PORTS.clinic}` };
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
  if (fromDist) return join(root, "dist", site, path);
  if (path.startsWith(`${sep}shared${sep}`)) return join(root, "web", path);
  if (path.startsWith(`${sep}runtime${sep}`)) return join(root, "vendor", "agentify-website", path);
  return join(root, "web", site, path);
}

/** The functions in api/, as Vercel runs them. Set MODEL_KEY to switch the assistant on. */
const care = Object.fromEntries(["patient", "partner", "hq"].map((role) => [`POST /api/care/${role}`, panel(role)]));
// On this computer a new key each time is enough. Every sign-in and demo record ends with it.
if (!process.env.PATIENT_DATA_KEY && !process.env.DATABASE_URL) process.env.PATIENT_DATA_KEY = randomBytes(32).toString("base64");

async function serveApi(request, response) {
  const handler = { "GET /api/health": health, "GET /api/models": models, "POST /api/chat/completions": chat, "GET /api/patient": patients, "POST /api/patient": patients, ...care }[`${request.method} ${request.url.split("?")[0]}`];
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
  createServer((request, response) => {
    if (request.url.startsWith("/api/")) return serveApi(request, response);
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
    if (page && request.headers.host !== HOSTS[site]) {
      return response.writeHead(307, { Location: addresses[site] + request.url }).end();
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
    response.end(holdsAddresses(path) ? fillAddresses(body.toString("utf8"), path, addresses) : body);
  }).listen(PORTS[site], "127.0.0.1", () => console.log(`${site}: ${addresses[site]}/`));
}

serve("care");
serve("clinic");
