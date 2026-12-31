// Makes the built pages load quickly.
//
//   1. Every script and style gets ?v=<hash of all of them>. Such an address never changes its
//      content, so a browser may keep it for a year (vercel.json) and asks for nothing on the
//      next visit. A new release has a new hash.
//   2. Each page names all the scripts it needs. Without that list, a browser finds them one
//      after another: a script, then what it imports, then what that imports.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";

// The official runtime loads these by their plain address (agent-manifest.json). Two addresses
// for one file would be two copies of it in the page.
const PLAIN = new Set(["site-actions.js", "bridge/bridge-actions.js", "rescue/site-actions.js"]);
const OURS = (name) => /\.(js|css|html)$/.test(name) && !/^(runtime|lib)\//.test(name);
const IMPORTS = /((?:^|\n)\s*(?:import|export)\b[^"'`;]*?|\bimport\()"(\.{1,2}\/[^"?]+\.js)"/g;
const FONT = "shared/fonts/inter-latin-wght-normal.woff2";

export function addVersions(folder) {
  const names = readdirSync(folder, { recursive: true }).map((name) => name.replaceAll("\\", "/")).filter(OURS).sort();
  const text = new Map(names.map((name) => [name, readFileSync(join(folder, name), "utf8")]));
  const hash = createHash("sha256");
  for (const [name, body] of text) hash.update(`${name}\n${body}\n`);
  const version = hash.digest("hex").slice(0, 12);

  // A browser never goes above the top folder, so "../shared" at the top is "shared".
  const target = (from, specifier) => posix.join(dirname(from), specifier).replace(/^(\.\.\/)+/, "");
  const marked = (path, address = path) => (text.has(path) && !PLAIN.has(path) ? `${address}?v=${version}` : address);
  /** What a script needs before it can start. Scripts it loads later, with import(), are left out. */
  const needs = (name, found = new Set()) => {
    if (found.has(name) || !text.has(name)) return found;
    found.add(name);
    for (const [, start, specifier] of text.get(name).matchAll(IMPORTS)) if (!start.endsWith("import(")) needs(target(name, specifier), found);
    return found;
  };

  for (const [name, body] of text) {
    let after = body;
    if (name.endsWith(".js")) after = body.replace(IMPORTS, (all, start, specifier) => `${start}"${marked(target(name, specifier), specifier)}"`);
    if (name.endsWith(".html")) {
      const scripts = new Set([...body.matchAll(/<script type="module" src="([^"]+)"/g)].flatMap(([, src]) => [...needs(target(name, src))]));
      after = body.replace(/(<script[^>]* src|<link rel="stylesheet" href)="([^":?]+)"/g, (all, start, address) => `${start}="${marked(target(name, address), address)}"`);
      if (scripts.size && !name.includes("/")) {
        const early = [
          `<link rel="preload" href="${FONT}" as="font" type="font/woff2" crossorigin>`,
          // js/session.js waits for this file before the page can draw anything.
          ...(scripts.has("js/session.js") ? ['<link rel="preload" href="data/clinics.json" as="fetch" crossorigin>'] : []),
          ...[...scripts].map((path) => `<link rel="modulepreload" href="${marked(path)}">`),
        ];
        after = after.replace("</head>", `${early.join("\n")}\n</head>`);
      }
    }
    if (after !== body) writeFileSync(join(folder, name), after);
  }
  return version;
}
