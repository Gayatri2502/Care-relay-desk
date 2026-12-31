// Locks and unlocks what we keep about patients. Nothing here writes to a log.
//
//   PATIENT_DATA_KEY   32 random bytes in base64 (secret). Make one with:
//                      node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
//
// An ID number is never stored. Its keyed fingerprint finds the record, and nobody can turn
// that back into the number without the key. Everything else is encrypted with AES-256-GCM.
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

// Used only when there is no database, so only the ten demo patients exist. It protects nothing.
const DEMO_KEY = Buffer.alloc(32, "demo patients only");

export class Vault {
  constructor(key = "") {
    const bytes = key ? Buffer.from(key, "base64") : DEMO_KEY;
    if (bytes.length !== 32) throw new Error("PATIENT_DATA_KEY must be 32 bytes in base64.");
    const derive = (use) => Buffer.from(hkdfSync("sha256", bytes, "clinic-journey", use, 32));
    this.lockKey = derive("lock");
    this.markKey = derive("fingerprint");
  }

  /** The same input always gives the same 32 bytes. "use" keeps different kinds apart. */
  fingerprint(use, text) { return createHmac("sha256", this.markKey).update(`${use}\0${text}`).digest(); }

  /** "place" is where the text belongs. A copy moved to another place does not open. */
  lock(value, place) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.lockKey, nonce).setAAD(Buffer.from(place));
    return Buffer.concat([nonce, cipher.update(JSON.stringify(value), "utf8"), cipher.final(), cipher.getAuthTag()]);
  }

  /** Returns null for anything that this key did not lock for this place. */
  unlock(bytes, place) {
    try {
      const tag = bytes.subarray(-16);
      const open = createDecipheriv("aes-256-gcm", this.lockKey, bytes.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(place)).setAuthTag(tag);
      return JSON.parse(Buffer.concat([open.update(bytes.subarray(12, -16)), open.final()]).toString("utf8"));
    } catch {
      return null;
    }
  }

  same(a, b) { return a.length === b.length && timingSafeEqual(a, b); }
}
