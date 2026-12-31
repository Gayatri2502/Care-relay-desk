// Puts real addresses in place of the .example ones, in the site's code and agent files.
import { extname } from "node:path";
import { moreCentres } from "../server/care/centres.js";
import { CENTRES } from "../server/scans/centres.js";

/** The scan centres in the order of SCAN_URLS. The rescue desk's agent calls them by these addresses. */
export const SCAN_IDS = Object.keys(CENTRES);
const scanPlaceholder = (id) => `https://${id}.example`;
const PLACEHOLDERS = { care: "https://care.example", clinic: "https://clinic.example" };
const TEXT = [".js", ".json", ".hocon", ".html"];

/** True for a file that may hold an address. The official runtime is never changed. */
export const holdsAddresses = (path) =>
  TEXT.includes(extname(path)) && !path.replaceAll("\\", "/").split("/").includes("runtime");

/**
 * :param text: The file's text.
 * :param path: Its path, which decides what else is filled in.
 * :param addresses: { care, clinic, bookingApi, scans }. The sites are origins with no "/" at
 *   the end. bookingApi may be empty. scans has one origin for each centre, or none.
 *   more are the centres that joined with the kit.
 */
export function fillAddresses(text, path, { care, clinic, bookingApi = "", scans = [], more = [] }) {
  let filled = addCentres(text, more).replaceAll(PLACEHOLDERS.care, care).replaceAll(PLACEHOLDERS.clinic, clinic);
  scans.forEach((origin, i) => { filled = filled.replaceAll(scanPlaceholder(SCAN_IDS[i]), origin); });
  const name = path.replaceAll("\\", "/");
  if (name.endsWith("shared/config.js") && bookingApi) {
    filled = filled.replace('BOOKING_API = ""', `BOOKING_API = ${JSON.stringify(bookingApi)}`);
  }
  return filled;
}

const LAST = SCAN_IDS.at(-1);
/** Puts more scan centres into the rescue desk's agent files, each time after the last one of ours. */
function addCentres(text, more) {
  if (!more.length || !text.includes(LAST)) return text;
  const { name: last } = CENTRES[LAST];
  const peer = ({ id, url }) => `${url}/${networkOf(id)}`;
  const after = (item, one) => [item, ...more.map(one)].join(", ");
  const label = `"${scanPlaceholder(LAST)}/${networkOf(LAST)}": "${last}"`;
  return text.split(label).map((part) => part
    .replaceAll(`"${scanPlaceholder(LAST)}/${networkOf(LAST)}"`, (item) => after(item, (one) => `"${peer(one)}"`)) // The agent's tools.
    .replaceAll(`"${scanPlaceholder(LAST)}"`, (item) => after(item, ({ url }) => `"${url}"`)) // allowed_peers.
    .replaceAll(`"group_offer_${LAST}"`, (item) => after(item, ({ id }) => `"group_offer_${id}"`))
    .replaceAll(`${networkOf(LAST)} is ${last}`, (item) => after(item, ({ id, name }) => `${networkOf(id)} is ${name}`)))
    .join(after(label, (one) => `"${peer(one)}": "${one.name}"`));
}

/** The centres that joined with the kit. A wrong entry stops the build, so no agent asks half of an address. */
export function readMore(env) {
  const found = moreCentres(env);
  let list;
  try { list = JSON.parse(env.MORE_CENTRES || "[]"); } catch { throw new Error("MORE_CENTRES must be JSON. See kit/README.md"); }
  const names = [...SCAN_IDS, ...found.map((item) => item.id)];
  if (found.length !== list.length || new Set(names).size !== names.length) throw new Error("MORE_CENTRES needs a different id, a name and an address for each centre. See kit/README.md");
  return found;
}

/** Each centre's network has its own name, so an agent that asks several centres can tell them apart. */
export const NETWORK = "scan_times";
export const networkOf = (id) => `${NETWORK}_${id}`;
/** One copy of web/scans/ becomes one scan centre's own site: its name, its id, its colour and its network. */
export const fillCentre = (text, id, { name, colour }) => (Object.hasOwn(CENTRES, id) ? text : text.replace('data-centre="demo-centre-id"', `$& style="${coloursOf(colour)}"`)).replaceAll(NETWORK, networkOf(id)).replaceAll("Demo Scan Centre", name).replaceAll("demo-centre-id", id).replaceAll("#8a3f0b", colour);
/** A new centre gives one colour. The other ones of scans.css come from it. */
function coloursOf(colour) {
  const mix = (other, part) => `color-mix(in oklab, ${colour}, ${other} ${part}%)`;
  return `--accent: ${colour}; --accent-ink: light-dark(${mix("black", 15)}, ${mix("white", 65)}); --ground: light-dark(${mix("white", 88)}, #000); --ring: light-dark(${mix("white", 65)}, ${mix("black", 65)}); --ring-2: light-dark(${mix("white", 45)}, ${mix("black", 40)})`;
}
