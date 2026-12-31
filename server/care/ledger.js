/**
 * Signs what the help ledger says, so that a scan centre can check it without trusting the caller.
 *
 *   GET /api/care/ledger   the public key and the rules. Anyone may read it
 *
 * A "pass" says: this organisation has so many extra places now. It is a short text with an Ed25519
 * signature. The rules that count the places are in web/care/js/network/help.js.
 */
import { createPrivateKey, createPublicKey, hkdfSync, sign, verify } from "node:crypto";
import { MINUTE } from "../../web/shared/time.js";
import { HELP_DAYS, MOST_PLACES } from "../../web/care/js/network/help.js";
import { plain } from "../http.js";

const PASS_MIN = 120; // As long as a group offer lasts.
const START = Buffer.from("302e020100300506032b657004220420", "hex"); // What comes before 32 secret bytes in an Ed25519 key file (RFC 8410).
const signed = (body) => Buffer.from(`help pass 1\0${body}`);

/** Its own key, made from PATIENT_DATA_KEY, so it is not one more secret to look after. */
const secretKey = (env) => createPrivateKey({ key: Buffer.concat([START, Buffer.from(hkdfSync("sha256", Buffer.from(env.PATIENT_DATA_KEY, "base64"), "clinic-journey", "help ledger", 32))]), format: "der", type: "pkcs8" });
export const publicKey = (env) => createPublicKey(secretKey(env)).export({ format: "der", type: "spki" }).toString("base64");

/** Empty for somebody without places: there is nothing to say then. */
export function makePass(env, { id, name, places }, now) {
  if (!places) return "";
  const body = Buffer.from(JSON.stringify({ id, name, places, until: now + PASS_MIN * MINUTE })).toString("base64url");
  return `${body}.${sign(null, signed(body), secretKey(env)).toString("base64url")}`;
}

/** What a pass says, or null when it is not from this ledger, is over, or makes no sense. */
export function readPass(text, key, now) {
  try {
    const [body, signature, more] = text.split(".");
    if (more !== undefined || !verify(null, signed(body), createPublicKey({ key: Buffer.from(key, "base64"), format: "der", type: "spki" }), Buffer.from(signature, "base64url"))) return null;
    const { name, places, until } = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    return until > now && until <= now + PASS_MIN * MINUTE && Number.isInteger(places) && places > 0 && places <= MOST_PLACES ? { name: String(name).slice(0, 80), places, until } : null;
  } catch {
    return null;
  }
}

export function ledger(request, env = process.env) {
  if (request.method !== "GET") return plain("Not found", 404);
  if (!env.PATIENT_DATA_KEY) return plain("The ledger is not set up yet: PATIENT_DATA_KEY is missing.", 503);
  return Response.json({
    version: 1, key: publicKey(env), kind: "Ed25519, spki, base64", days: HELP_DAYS, most_places: MOST_PLACES,
    rules: ["One point for each patient you took who said yes.", "One point less for each patient of yours whom somebody else took.", "Above zero, the scan centres open extra times for you when your own machine fails.", "At zero or below, every normal free time stays open to you.", "No money, and no patient's name."],
  }, { headers: { "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*" } });
}
