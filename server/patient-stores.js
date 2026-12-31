// Two places that can keep sign-ins and visit requests. Both have the same methods.
import { randomUUID } from "node:crypto";
import { ask, poolOf } from "./database.js";
import { SCHEMA } from "./patients-schema.js";

const WINDOW = 15 * 60_000;
const MOST_TRIES = 20; // Codes asked for in 15 minutes, from one internet address.
const digits = (id) => id.replace(/\D/g, "");

/** Cookies: "session" says who signed in, "browser" keeps one tester apart from another. */
class Store {
  constructor({ vault, pool, demo, cookies, secure, life, newToken }) {
    Object.assign(this, { vault, pool, demo, secure, life, newToken });
    this.sent = Object.fromEntries(cookies.split(/;\s*/).filter(Boolean).map((pair) => [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)]));
    this.changed = new Map();
  }

  cookieName(name) { return `${this.secure ? "__Host-" : ""}patient_${name}`; }
  cookie(name) { return this.changed.has(name) ? this.changed.get(name).value : this.sent[this.cookieName(name)]; }
  setCookie(name, value, life) { this.changed.set(name, { value, life }); }

  /** HttpOnly: no script on the page can read them. Strict: no other site can send them. */
  setCookies() {
    return [...this.changed].map(([name, { value, life }]) =>
      `${this.cookieName(name)}=${value ?? ""}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${value ? Math.round(life / 1000) : 0}${this.secure ? "; Secure" : ""}`);
  }

  /** What the "browser" cookie holds, after checking that we made it. */
  browser() {
    const kept = this.vault.unlock(Buffer.from(this.cookie("browser") ?? "", "base64url"), "browser");
    return kept ?? { workspace: randomUUID(), requests: [] };
  }

  keepBrowser(state) { this.setCookie("browser", this.vault.lock(state, "browser").toString("base64url"), this.life); }
}

const counts = new Map(); // Used without a database only.

/** No database: everything is encrypted in the visitor's own browser. Demo patients only. */
export class CookieStore extends Store {
  name = "browser";

  #session() { return this.vault.unlock(Buffer.from(this.cookie("session") ?? "", "base64url"), "session"); }
  #keepSession(state, life) { this.setCookie("session", this.vault.lock(state, "session").toString("base64url"), life); }
  #patient(index) { return this.demo[index] && { key: index, demo: true, record: this.demo[index] }; }

  async tooMany(who, now) {
    const seen = (counts.get(who.toString("hex")) ?? []).filter((at) => now - at < WINDOW);
    if (counts.size > 20_000) counts.clear();
    counts.set(who.toString("hex"), [...seen.slice(-MOST_TRIES), now]);
    return seen.length >= MOST_TRIES;
  }

  async findPatient(mark) {
    const index = this.demo.findIndex((item) => this.vault.same(this.vault.fingerprint("id", digits(item.id)), mark));
    return this.#patient(index);
  }

  async openSignIn({ patient, codeMark, expires }) {
    this.#keepSession({ patient: patient.key, code: codeMark.toString("base64"), tries: 0, expires }, 600_000);
  }

  async readSignIn(now) {
    const state = this.#session();
    if (!state || state.expires < now) return null;
    return { patient: this.#patient(state.patient), verified: !state.code, tries: state.tries, codeMark: Buffer.from(state.code ?? "", "base64") };
  }

  async wrongCode() { const state = this.#session(); this.#keepSession({ ...state, tries: state.tries + 1 }, 600_000); }
  async closeSignIn() { this.setCookie("session", null); }
  async confirmSignIn({ patient, expires }) { this.#keepSession({ patient: patient.key, expires }, 3_600_000); }

  async signedIn(now, life) {
    const state = this.#session();
    if (!state || state.code || state.expires < now) return null;
    this.#keepSession({ ...state, expires: now + life }, life);
    return this.#patient(state.patient);
  }

  async requests(patient) { return this.browser().requests.filter((item) => item.patient === patient.key).map(({ patient: _, ...item }) => item); }
  async deskRequests() { return this.browser().requests.map(({ patient, ...item }) => ({ ...item, patient_name: this.demo[patient].name })); }

  async addRequest(patient, item) {
    const state = this.browser();
    // A cookie has little room, so the oldest finished ones go first.
    const requests = [...state.requests, { ...item, patient: patient.key }];
    while (requests.length > 8) requests.splice(Math.max(requests.findIndex((one) => !["waiting", "booked"].includes(one.status)), 0), 1);
    this.keepBrowser({ ...state, requests });
  }

  async answer({ id }, change) {
    const state = this.browser();
    this.keepBrowser({ ...state, requests: state.requests.map((item) => (item.id === id ? { ...item, ...change } : item)) });
  }

  async log() {}
}

/** PostgreSQL. The cookies hold only a random token and the browser's own number. */
export class DatabaseStore extends Store {
  name = "database";

  static async open(address, vault, demo) {
    const pool = await poolOf(address);
    // Usually everything is there already, and one question is enough.
    const marks = demo.map((item) => vault.fingerprint("id", digits(item.id)));
    const ready = await ask(pool, "SELECT count(*)::int AS n FROM patients WHERE id_mark = ANY($1)", [marks]).catch((error) => {
      if (error.code === "42P01") return { rows: [{ n: 0 }] };
      throw error;
    });
    if (ready.rows[0].n === demo.length) return { vault, pool };
    const db = await pool.connect();
    try {
      await db.query("BEGIN; SELECT pg_advisory_xact_lock(473001)"); // Two copies may start at once.
      await db.query(SCHEMA);
      for (const item of demo) {
        const mark = vault.fingerprint("id", digits(item.id));
        const { id, ...record } = item;
        await db.query("INSERT INTO patients (id_mark, record, demo) VALUES ($1, $2, true) ON CONFLICT (id_mark) DO UPDATE SET record = $2", [mark, vault.lock(record, `patient ${mark.toString("hex")}`)]);
      }
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      db.release();
    }
    return { vault, pool };
  }

  #patient(row) {
    const record = row && this.vault.unlock(row.record, `patient ${row.id_mark.toString("hex")}`);
    return record ? { key: row.patient_id, demo: row.demo, record } : null;
  }

  #token() { return this.vault.fingerprint("token", this.cookie("session") ?? ""); }

  /** The browser's own number, made on first use. */
  #workspace() {
    if (!this.workspace) {
      this.workspace = this.browser().workspace;
      this.keepBrowser({ workspace: this.workspace });
    }
    return this.workspace;
  }

  async tooMany(who, now) {
    await this.pool.query("DELETE FROM attempts WHERE at < now() - interval '1 day'");
    const { rows: [seen] } = await this.pool.query("WITH added AS (INSERT INTO attempts (who) VALUES ($1)) SELECT count(*)::int AS n FROM attempts WHERE who = $1 AND at > $2", [who, new Date(now - WINDOW)]);
    return seen.n >= MOST_TRIES;
  }

  async findPatient(mark) {
    return this.#patient((await this.pool.query("SELECT id AS patient_id, id_mark, record, demo FROM patients WHERE id_mark = $1", [mark])).rows[0]);
  }

  async openSignIn({ patient, codeMark, expires }) {
    await this.pool.query("DELETE FROM sign_ins WHERE expires_at < now()");
    this.setCookie("session", this.newToken(), 600_000);
    await this.pool.query("INSERT INTO sign_ins (token_mark, patient_id, workspace, code_mark, expires_at) VALUES ($1, $2, $3, $4, $5)", [this.#token(), patient.key, this.#workspace(), codeMark, new Date(expires)]);
  }

  async readSignIn(now) {
    const { rows: [row] } = await this.pool.query("SELECT s.patient_id, s.code_mark, s.tries, p.id_mark, p.record, p.demo FROM sign_ins s JOIN patients p ON p.id = s.patient_id WHERE token_mark = $1 AND expires_at > $2", [this.#token(), new Date(now)]);
    return row ? { patient: this.#patient(row), verified: !row.code_mark, tries: row.tries, codeMark: row.code_mark } : null;
  }

  async wrongCode() { await this.pool.query("UPDATE sign_ins SET tries = tries + 1 WHERE token_mark = $1", [this.#token()]); }

  async closeSignIn() {
    await this.pool.query("DELETE FROM sign_ins WHERE token_mark = $1", [this.#token()]);
    this.setCookie("session", null);
  }

  /** A new cookie after the code, so one that was seen earlier is worth nothing. */
  async confirmSignIn({ expires }) {
    const before = this.#token();
    this.setCookie("session", this.newToken(), 3_600_000);
    await this.pool.query("UPDATE sign_ins SET token_mark = $2, code_mark = NULL, expires_at = $3 WHERE token_mark = $1", [before, this.#token(), new Date(expires)]);
  }

  async signedIn(now, life) {
    const { rows: [row] } = await this.pool.query("UPDATE sign_ins s SET expires_at = $3 FROM patients p WHERE p.id = s.patient_id AND token_mark = $1 AND code_mark IS NULL AND expires_at > $2 RETURNING s.patient_id, p.id_mark, p.record, p.demo", [this.#token(), new Date(now), new Date(now + life)]);
    if (row) this.setCookie("session", this.cookie("session"), life);
    return this.#patient(row);
  }

  #open(row) { return { id: row.id, status: row.status, ...this.vault.unlock(row.details, `request ${row.id}`) }; }

  async requests(patient) {
    const { rows } = await this.pool.query("SELECT * FROM visit_requests WHERE patient_id = $1 AND workspace = $2 AND created_at > now() - interval '30 days' ORDER BY created_at", [patient.key, this.#workspace()]);
    return rows.map((row) => this.#open(row));
  }

  async deskRequests() {
    const { rows } = await this.pool.query("SELECT v.*, p.id_mark, p.record FROM visit_requests v JOIN patients p ON p.id = v.patient_id WHERE workspace = $1 AND v.created_at > now() - interval '30 days' ORDER BY v.created_at", [this.#workspace()]);
    return rows.map((row) => ({ ...this.#open(row), patient_name: this.#patient(row).record.name }));
  }

  async addRequest(patient, { id, status, ...details }) {
    await this.pool.query("DELETE FROM visit_requests WHERE created_at < now() - interval '30 days'");
    await this.pool.query("INSERT INTO visit_requests (id, patient_id, workspace, status, details) VALUES ($1, $2, $3, $4, $5)", [id, patient.key, this.#workspace(), status, this.vault.lock(details, `request ${id}`)]);
  }

  /** Only a request in the state that was read can change, so two answers at once give one. */
  async answer({ id, status: before, patient_name: _, ...details }, { status, ...more }) {
    const { rowCount } = await this.pool.query("UPDATE visit_requests SET status = $3, details = $4 WHERE id = $1 AND workspace = $2 AND status = $5", [id, this.#workspace(), status, this.vault.lock({ ...details, ...more }, `request ${id}`), before]);
    if (!rowCount) throw new Error("The request changed at the same moment");
  }

  async log(action, patient = null) { await this.pool.query("INSERT INTO access_log (patient_id, action) VALUES ($1, $2)", [patient?.key ?? null, action]); }
}
