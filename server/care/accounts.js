/**
 * Accounts, passwords and sessions of the three panels. An account belongs to one panel, and
 * works on that panel only. Passwords are kept as scrypt hashes, never as text.
 *
 * The demo accounts are the exception: their passwords are public, so that anyone can try
 * each panel. They open invented records only, in a demo that belongs to that visitor.
 */
import { randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { MINUTE } from "../../web/shared/time.js";

export const DEMO_PASSWORD = { patient: "patient-demo", partner: "provider-demo", hq: "hq-demo-2027" };
/** The ten demo patients, two providers in different places, and headquarters. Nobody else has an account at first. */
const DEMO = { patient: ["u01", "u02", "u03", "u11", "u04", "u06", "u07", "u08", "u10", "u05"], partner: ["p03", "p02"], hq: ["hq"] };
export const SESSION_LIFE = 30 * MINUTE; // Without use.
const SESSION_MOST = 12 * 60 * MINUTE;
const LOCK_AFTER = 5;
const LOCK_LIFE = 5 * MINUTE;
const WRONG = "The sign-in name or the password is wrong.";

const refuse = (reason, field = "") => ({ ok: false, reason, field });
const hashOf = promisify(scrypt);
const COST = { N: 16384, r: 8, p: 5 }; // The OWASP password storage guide's setting for 16 MB.
const same = (a, b) => a.length === b.length && timingSafeEqual(a, b);

async function lock(password) {
  const salt = randomBytes(16);
  return `${salt.toString("base64")} ${(await hashOf(password, salt, 32, COST)).toString("base64")}`;
}

async function opens(password, kept) {
  const [salt, hash] = kept.split(" ").map((part) => Buffer.from(part, "base64"));
  return same(await hashOf(password, salt, 32, COST), hash);
}
const NOBODY = `${randomBytes(16).toString("base64")} ${randomBytes(32).toString("base64")}`;

/** "Dr. Ira Sample" signs in as "dr-ira-sample". */
export const nameFor = (text) => text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "provider";
const demo = (role, who, user) => ({ role, who, user, hash: "", demo: true, temporary: false, wrong: 0, lockedUntil: 0 });

const named = (state, role, who) => (role === "hq" ? "Headquarters" : (role === "patient" ? state.patients : state.providers).find((item) => item.id === who)?.name);
export const demoAccounts = (providers, patients) => Object.entries(DEMO)
  .flatMap(([role, all]) => all.map((who) => demo(role, who, role === "hq" ? "hq" : role === "patient" ? `${nameFor(named({ patients }, role, who).split(" ")[0])}-demo` : nameFor(named({ providers }, role, who)))));

/** An invented patient's age and place, for the list that opens them. */
const publicPatient = ({ age, at } = {}) => ({ age, at: at?.name ?? "" });

/** What the sign-in page may show: accounts that still have the public demo password. */
export function demoSignIns(state, role) {
  return state.accounts.filter((item) => item.role === role && item.demo).map(({ user, who }) => ({
    user, password: DEMO_PASSWORD[role], name: named(state, role, who) ?? user, kind: state.providers.find((item) => item.id === who)?.kind ?? "",
    ...(role === "patient" && publicPatient(state.patients.find((item) => item.id === who))),
  }));
}

function passwordProblem(password, user) {
  if (typeof password !== "string" || password.length < 8) return "Please use at least 8 characters.";
  if (password.length > 100) return "Please use at most 100 characters.";
  if (password.toLowerCase() === user) return "Please don't use your sign-in name as the password.";
  return "";
}

/** Checks a new account before anything is saved. */
export function accountProblem(state, role, { user, password }) {
  if (!/^[a-z0-9](?:[a-z0-9.-]{1,38}[a-z0-9])$/.test(user)) return refuse("Please use 3 to 40 small letters, digits, dots or hyphens.", "user");
  if (state.accounts.some((item) => item.role === role && item.user === user)) return refuse("Someone already has this sign-in name.", "user");
  const problem = passwordProblem(password, user);
  return problem ? refuse(problem, "password") : null;
}

export async function addAccount(state, { role, who, user, password, temporary = false }) {
  state.accounts.push({ ...demo(role, who, user), demo: false, temporary, hash: await lock(password) });
}

/** A name that nobody on this panel has yet. */
export function freeName(state, role, text) {
  const base = nameFor(text);
  let user = base;
  for (let i = 2; state.accounts.some((item) => item.role === role && item.user === user); i += 1) user = `${base}-${i}`;
  return user;
}

/** Twelve letters and digits that are easy to read out: about 59 bits. */
export function temporaryPassword() {
  const letters = "abcdefghjkmnpqrstuvwxyz23456789";
  return [0, 1, 2].map(() => Array.from({ length: 4 }, () => letters[randomInt(letters.length)]).join("")).join("-");
}

/** Gives a provider a new temporary password, and ends its sessions. */
export async function resetAccount(state, role, who, text) {
  let account = state.accounts.find((item) => item.role === role && item.who === who);
  if (!account) state.accounts.push(account = demo(role, who, freeName(state, role, text)));
  const password = temporaryPassword();
  Object.assign(account, { hash: await lock(password), demo: false, temporary: true, wrong: 0, lockedUntil: 0 });
  state.sessions = state.sessions.filter((item) => item.role !== role || item.who !== who);
  return { user: account.user, password };
}

/** Returns { ok, session }. A wrong name and a wrong password get the same answer. */
export async function signIn(state, role, { user, password }, now) {
  const account = state.accounts.find((item) => item.role === role && item.user === user.trim().toLowerCase());
  if (account?.lockedUntil > now) return refuse("Too many wrong passwords. Please wait 5 minutes and try again.", "password");
  const right = account?.demo ? same(Buffer.from(password), Buffer.from(DEMO_PASSWORD[role])) : await opens(password, account?.hash ?? NOBODY);
  if (!account) return refuse(WRONG, "password");
  if (!right) {
    account.wrong += 1;
    if (account.wrong >= LOCK_AFTER) Object.assign(account, { wrong: 0, lockedUntil: now + LOCK_LIFE });
    return refuse(WRONG, "password");
  }
  account.wrong = 0;
  return { ok: true, session: startSession(state, role, account.who, now) };
}

export function startSession(state, role, who, now) {
  const session = { id: randomUUID(), role, who, made: now };
  state.sessions = [...state.sessions.filter((item) => now - item.made < SESSION_MOST), session].slice(-12);
  return session;
}

/** The account behind a session cookie, or null. The cookie must be for this panel and these records. */
export function whoIs(state, role, cookie, now) {
  if (!cookie || cookie.role !== role || cookie.records !== state.id || cookie.until <= now) return null;
  const session = state.sessions.find((item) => item.id === cookie.session && item.role === role && now - item.made < SESSION_MOST);
  return (session && state.accounts.find((item) => item.role === role && item.who === session.who)) || null;
}

export function endSession(state, id) { state.sessions = state.sessions.filter((item) => item.id !== id); }

/** Every other session of this account ends too. */
export async function changePassword(state, account, sessionId, { old, password }) {
  const right = account.demo ? same(Buffer.from(old), Buffer.from(DEMO_PASSWORD[account.role])) : await opens(old, account.hash);
  if (!right) return refuse("The password that you have now is not right.", "old");
  const problem = passwordProblem(password, account.user);
  if (problem) return refuse(problem, "password");
  if (password === old) return refuse("Please choose a new password.", "password");
  Object.assign(account, { hash: await lock(password), demo: false, temporary: false });
  state.sessions = state.sessions.filter((item) => item.role !== account.role || item.who !== account.who || item.id === sessionId);
  return { ok: true };
}
