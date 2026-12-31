/**
 * Where a demo's records are kept. The rules in network.js never notice the difference.
 *
 *   DemoDatabase     PostgreSQL. One encrypted record for each demo, found with the demo's code.
 *                    Every device that opens the same demo sees the same records.
 *   DemoInBrowser    No database. The records travel with each request, encrypted, and the
 *                    browser keeps them. It can neither read nor change them.
 *
 * Every visitor gets a private demo, because the sign-in names and passwords are public: in one
 * common demo, visitors would change each other's visits and read each other's names.
 *
 * Both have read(), which returns { state, version }, and write(state, version), which returns
 * false when someone else changed the records first. Then the caller reads them and tries again,
 * so of two people who want the same time, the second one is told that it is taken.
 */
import { randomInt } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { ask, databaseUrl, poolOf } from "../database.js";

const pack = (state) => gzipSync(JSON.stringify(state)).toString("base64");
const unpack = (packed) => (packed ? JSON.parse(gunzipSync(Buffer.from(packed, "base64"))) : null);

export class DemoInBrowser {
  /** "purpose" keeps different kinds of records apart: one kind never opens as another. */
  constructor({ vault, records, purpose = "care records" }) { Object.assign(this, { vault, records, purpose }); }

  async read() {
    const packed = this.vault.unlock(Buffer.from(typeof this.records === "string" ? this.records : "", "base64"), this.purpose);
    return { state: unpack(packed), version: 0 };
  }

  async write(state) {
    this.changed = this.vault.lock(pack(state), this.purpose).toString("base64");
    return true;
  }

  async join() { return false; }
  cookies() { return []; }
  /** What the browser needs to keep. */
  reply() { return this.changed ? { records: this.changed } : {}; }
}

const TABLE = `
CREATE TABLE IF NOT EXISTS care_demos (
  mark        bytea PRIMARY KEY,                    -- a keyed fingerprint of the demo's code
  state       bytea NOT NULL,                       -- encrypted
  version     integer NOT NULL DEFAULT 1,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS care_demos_updated_at ON care_demos (updated_at);`;
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // None that look alike.
const CODE = 12; // About 59 bits, so nobody finds a demo by trying.
const LIFE = 30 * 24 * 60 * 60; // Seconds. A demo that nobody used for so long is deleted.
const MOST = 5000; // Demos. The oldest ones go first, so visitors cannot fill the database.

const newCode = () => Array.from({ length: CODE }, () => LETTERS[randomInt(LETTERS.length)]).join("");
/** "abcd efgh-jkmn" is ABCDEFGHJKMN. */
const cleanCode = (text) => String(text ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

export class DemoDatabase {
  constructor({ vault, pool, cookie, secure }) {
    Object.assign(this, { vault, pool, secure });
    this.code = vault.unlock(Buffer.from(cookie ?? "", "base64url"), "care demo")?.code ?? "";
  }

  #mark(code) { return this.vault.fingerprint("care demo", code); }
  #place(mark) { return `care demo ${mark.toString("hex")}`; }

  /** The table is made when the first request finds that it is missing. */
  async #ask(sql, values) {
    try {
      return await ask(this.pool, sql, values);
    } catch (error) {
      if (error.code !== "42P01") throw error;
      await this.pool.query(`SELECT pg_advisory_xact_lock(473002); ${TABLE}`); // One transaction. Two copies may start at once.
      return this.pool.query(sql, values);
    }
  }

  async #find(code) {
    if (code.length !== CODE) return null;
    const mark = this.#mark(code);
    const { rows: [row] } = await this.#ask("SELECT state, version FROM care_demos WHERE mark = $1", [mark]);
    const packed = row && this.vault.unlock(row.state, this.#place(mark));
    return packed ? { state: unpack(packed), version: row.version } : null;
  }

  async read() {
    const found = this.found ?? await this.#find(this.code);
    this.found = null;
    if (!found) this.code = newCode();
    return found ?? { state: null, version: 0 };
  }

  async write(state, version) {
    const mark = this.#mark(this.code);
    const locked = this.vault.lock(pack(state), this.#place(mark));
    if (version) {
      const { rowCount } = await this.pool.query("UPDATE care_demos SET state = $2, version = version + 1, updated_at = now() WHERE mark = $1 AND version = $3", [mark, locked, version]);
      return rowCount === 1;
    }
    await this.#ask("INSERT INTO care_demos (mark, state) VALUES ($1, $2) ON CONFLICT (mark) DO NOTHING", [mark, locked]);
    if (randomInt(20) === 0) await this.#tidy();
    return true;
  }

  #tidy() {
    return this.pool.query("DELETE FROM care_demos WHERE updated_at < now() - make_interval(secs => $1) OR mark IN (SELECT mark FROM care_demos ORDER BY updated_at DESC OFFSET $2)", [LIFE, MOST]);
  }

  /** Opens the demo that another device shows. */
  async join(text) {
    const code = cleanCode(text);
    this.found = await this.#find(code);
    if (this.found) this.code = code;
    return Boolean(this.found);
  }

  /** The three panels send this one, so they all open the same demo. No script can read it. */
  cookies() {
    const value = this.vault.lock({ code: this.code }, "care demo").toString("base64url");
    return [`${DEMO_COOKIE(this.secure)}=${value}; Path=/api/care; HttpOnly; SameSite=Strict; Max-Age=${LIFE}${this.secure ? "; Secure" : ""}`];
  }

  reply() { return { code: this.code.match(/.{4}/g).join("-") }; }
}

export const DEMO_COOKIE = (secure) => `${secure ? "__Secure-" : ""}care_demo`;

export async function openDemo({ env, vault, cookies, secure, records }) {
  const address = databaseUrl(env);
  if (!address) return new DemoInBrowser({ vault, records });
  return new DemoDatabase({ vault, pool: await poolOf(address), cookie: cookies[DEMO_COOKIE(secure)], secure });
}
