// Puts real addresses in place of the .example ones, in the site's code and agent files.
import { extname } from "node:path";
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
 */
export function fillAddresses(text, path, { care, clinic, bookingApi = "", scans = [] }) {
  let filled = text.replaceAll(PLACEHOLDERS.care, care).replaceAll(PLACEHOLDERS.clinic, clinic);
  scans.forEach((origin, i) => { filled = filled.replaceAll(scanPlaceholder(SCAN_IDS[i]), origin); });
  const name = path.replaceAll("\\", "/");
  if (name.endsWith("shared/config.js") && bookingApi) {
    filled = filled.replace('BOOKING_API = ""', `BOOKING_API = ${JSON.stringify(bookingApi)}`);
  }
  return filled;
}

/** Each centre's network has its own name, so an agent that asks several centres can tell them apart. */
export const NETWORK = "scan_times";
export const networkOf = (id) => `${NETWORK}_${id}`;
/** One copy of web/scans/ becomes one scan centre's own site: its name, its id, its colour and its network. */
export const fillCentre = (text, id, { name, colour }) => text.replaceAll(NETWORK, networkOf(id)).replaceAll("Demo Scan Centre", name).replaceAll("demo-centre-id", id).replaceAll("#8a3f0b", colour);
