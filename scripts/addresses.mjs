// Puts real addresses in place of the .example ones, in the site's code and agent files.
import { extname } from "node:path";

const PLACEHOLDERS = { care: "https://care.example", clinic: "https://clinic.example" };
const TEXT = [".js", ".json", ".hocon", ".html"];

/** True for a file that may hold an address. The official runtime is never changed. */
export const holdsAddresses = (path) =>
  TEXT.includes(extname(path)) && !path.replaceAll("\\", "/").split("/").includes("runtime");

/**
 * :param text: The file's text.
 * :param path: Its path, which decides what else is filled in.
 * :param addresses: { care, clinic, bookingApi }. The sites are origins with no "/" at
 *   the end. bookingApi may be empty.
 */
export function fillAddresses(text, path, { care, clinic, bookingApi = "" }) {
  let filled = text.replaceAll(PLACEHOLDERS.care, care).replaceAll(PLACEHOLDERS.clinic, clinic);
  const name = path.replaceAll("\\", "/");
  if (name.endsWith("shared/config.js") && bookingApi) {
    filled = filled.replace('BOOKING_API = ""', `BOOKING_API = ${JSON.stringify(bookingApi)}`);
  }
  return filled;
}

/** One copy of web/scans/ becomes one scan centre's own site: its name, its id and its colour. */
export const fillCentre = (text, id, { name, colour }) => text.replaceAll("Demo Scan Centre", name).replaceAll("demo-centre-id", id).replaceAll("#8a3f0b", colour);
