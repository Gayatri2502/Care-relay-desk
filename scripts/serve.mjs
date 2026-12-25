// Runs both sites on this computer, on two addresses, as they will be when published.
//   node scripts/serve.mjs
import { createReadStream, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("../web/", import.meta.url));
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8",
};

function serve(site, port) {
  createServer((request, response) => {
    let path;
    try {
      path = normalize(decodeURIComponent(new URL(request.url, "http://x").pathname));
    } catch {
      return response.writeHead(400).end("Bad address");
    }
    if (path.endsWith(sep)) path += "index.html";
    // Both sites use the same shared folder. The build copies it into each of them.
    const file = path.startsWith(`${sep}shared${sep}`) ? join(web, path) : join(web, site, path);
    let found = false;
    try { found = file.startsWith(web) && statSync(file).isFile(); } catch { /* not found */ }
    if (!found) return response.writeHead(404).end("Not found");
    response.writeHead(200, {
      "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
    });
    createReadStream(file).pipe(response);
  }).listen(port, "127.0.0.1", () => console.log(`${site}: http://localhost:${port}/`));
}

serve("care", 4173);
serve("clinic", 4174);
