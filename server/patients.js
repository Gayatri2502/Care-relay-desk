// Patients: sign-in with an ID number and a one-time code, and their visit requests.
//
//   DATABASE_URL       PostgreSQL, see database.js. Without it, only the ten demo patients work,
//                      and their visit requests stay in an encrypted cookie in their own browser.
//   PATIENT_DATA_KEY   see vault.js. Required with a database.
//
// Rules: an ID number is never stored, logged or sent back. Records and requests are encrypted.
// A code works for 5 minutes and 5 tries. A session ends after 30 minutes without use.
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { DEPARTMENTS } from "../web/shared/departments.js";
import { databaseUrl } from "./database.js";
import { DEMO_PATIENTS as DEMO } from "./demo-patients.js";
import { fromThisSite, plain } from "./http.js";
import { CookieStore, DatabaseStore } from "./patient-stores.js";
import { Vault } from "./vault.js";

const MINUTE = 60_000;
const CODE_LIFE = 5 * MINUTE;
const SESSION_LIFE = 30 * MINUTE;
const BROWSER_LIFE = 30 * 24 * 60 * MINUTE;
const MAX_TRIES = 5;
const MAX_REQUESTS = 6; // Waiting or booked at the same time.
export const PARTS = ["morning", "afternoon", "evening"];
export const DAYS_AHEAD = 14;

class Refusal extends Error {
  constructor(text, status = 400) { super(text); this.status = status; }
}

/** The last digit catches a typing mistake (Luhn), before anything is looked up. */
export function cleanId(text) {
  const digits = String(text ?? "").replace(/[\s-]/g, "");
  if (/^\d{12}$/.test(digits)) throw new Refusal("That looks like an Aadhaar number. Please don't enter it here. Use your health ID, which has 14 digits.");
  if (!/^\d{14}$/.test(digits)) throw new Refusal("An ID has 14 digits. Please check the number.");
  const sum = [...digits].reverse().reduce((total, digit, i) => total + (i % 2 ? (digit * 2 > 9 ? digit * 2 - 9 : digit * 2) : Number(digit)), 0);
  if (sum % 10) throw new Refusal("One of the digits is wrong. Please check the number.");
  return digits;
}

/** Today in India, as 2027-01-05. */
export const today = (now) => new Date(now + 330 * MINUTE).toISOString().slice(0, 10);

const text = (value, most) => (typeof value === "string" && value.length <= most ? value.trim() : null);

function readRequest({ hospital, department, day, part, note = "" }, now) {
  const wanted = {
    hospital: {
      id: /^[nwr]\d{1,15}$/.test(hospital?.id) ? hospital.id : null,
      name: text(hospital?.name, 120),
      phone: text(hospital?.phone ?? "", 40),
      distance_km: Number.isFinite(hospital?.distance_km) ? hospital.distance_km : null,
    },
    department: DEPARTMENTS.some((item) => item.id === department) ? department : null,
    day: /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= today(now) && day <= today(now + DAYS_AHEAD * 24 * 60 * MINUTE) ? day : null,
    part: PARTS.includes(part) ? part : null,
    note: text(note, 200),
  };
  if (!wanted.hospital.id || !wanted.hospital.name) throw new Refusal("Please choose a hospital from the list.");
  if (!wanted.department) throw new Refusal("Please choose a type of doctor.");
  if (!wanted.day || !wanted.part) throw new Refusal("Please choose a day in the next two weeks.");
  if (wanted.note === null) throw new Refusal("The note is too long. Please use at most 200 characters.");
  return wanted;
}

/** What each address does. Every one returns plain data, or throws a Refusal. */
const ACTIONS = {
  async "POST start"({ store, vault, body, now, place }) {
    const id = cleanId(body.id);
    if (await store.tooMany(place, now)) throw new Refusal("Too many tries. Please wait 15 minutes and try again.", 429);
    const patient = await store.findPatient(vault.fingerprint("id", id));
    if (!patient) throw new Refusal("We don't know this ID. Please check the number.", 404);
    // A text message needs a paid service. Until then only demo patients exist, and the page
    // shows them their code. Before that changes, also limit the tries for each ID.
    if (!patient.demo) throw new Refusal("This ID cannot sign in yet, because we cannot send codes to phones.", 503);
    const code = String(randomInt(1_000_000)).padStart(6, "0");
    await store.openSignIn({ patient, codeMark: vault.fingerprint("code", code), expires: now + CODE_LIFE });
    await store.log("asked for a code", patient);
    return { phone_ends: patient.record.phone_ends, demo_code: code };
  },

  async "POST verify"({ store, vault, body, now }) {
    const signIn = await store.readSignIn(now);
    if (!signIn || signIn.verified) throw new Refusal("That code has expired. Please ask for a new one.", 410);
    if (signIn.tries >= MAX_TRIES) {
      await store.closeSignIn();
      throw new Refusal("Too many wrong codes. Please ask for a new one.", 410);
    }
    if (!vault.same(vault.fingerprint("code", String(body.code ?? "").replace(/\s/g, "")), signIn.codeMark)) {
      await store.wrongCode();
      throw new Refusal("That code is not right. Please try again.");
    }
    await store.confirmSignIn({ patient: signIn.patient, expires: now + SESSION_LIFE });
    await store.log("signed in", signIn.patient);
    return ACTIONS["GET me"]({ store, now, known: signIn.patient });
  },

  /** One press opens a demo patient, with no code. It can never open anybody else. */
  async "POST demo"({ store, vault, body, now }) {
    const patient = await store.findPatient(vault.fingerprint("id", cleanId(body.id)));
    if (!patient?.demo) throw new Refusal("Only a demo patient opens without a code. Please sign in with the ID.", 403);
    await store.closeSignIn();
    await store.openSignIn({ patient, codeMark: vault.fingerprint("code", randomUUID()), expires: now + CODE_LIFE });
    await store.confirmSignIn({ patient, expires: now + SESSION_LIFE });
    await store.log("opened a demo patient", patient);
    return ACTIONS["GET me"]({ store, now, known: patient });
  },

  async "GET me"({ store, now, known }) {
    const patient = known ?? await store.signedIn(now, SESSION_LIFE);
    const keeps = store.name;
    const age = (born) => Number(today(now).slice(0, 4)) - born;
    // The ten demo patients, for the list that opens them. Their IDs are no secret.
    const demo = { demo_patients: DEMO.map(({ id, user, name, pin, born, at }) => ({ id, user, name, pin, age: age(born), at: at.name })) };
    if (!patient) return { signed_in: false, keeps, ...demo };
    const { name, born, sex, language, pin, blood_group, allergies, conditions } = patient.record;
    // From the list, because a database can still hold an older copy of the demo records.
    const { user = "", at = null } = (patient.demo && DEMO.find((item) => item.name === name)) || {};
    return {
      signed_in: true, keeps, today: today(now), ...(patient.demo && demo),
      patient: { user, name, age: age(born), sex, language, pin, blood_group, allergies, conditions, at },
      requests: await store.requests(patient),
    };
  },

  async "POST request"({ store, body, now }) {
    const patient = await store.signedIn(now, SESSION_LIFE);
    if (!patient) throw new Refusal("Your session has ended. Please sign in again.", 401);
    const wanted = readRequest(body, now);
    const open = (await store.requests(patient)).filter((item) => ["waiting", "booked"].includes(item.status));
    if (open.some((item) => item.hospital.id === wanted.hospital.id && item.day === wanted.day)) throw new Refusal("You already asked this hospital for that day.", 409);
    if (open.length >= MAX_REQUESTS) throw new Refusal("You have six open requests. Please withdraw one first.", 409);
    const made = { id: randomUUID(), status: "waiting", asked_at: now, ...wanted };
    await store.addRequest(patient, made);
    await store.log("asked for a visit", patient);
    return { request: made, requests: await store.requests(patient) };
  },

  async "POST withdraw"({ store, body, now }) {
    const patient = await store.signedIn(now, SESSION_LIFE);
    if (!patient) throw new Refusal("Your session has ended. Please sign in again.", 401);
    const mine = (await store.requests(patient)).find((item) => item.id === body.id);
    if (!mine || !["waiting", "booked"].includes(mine.status)) throw new Refusal("There is nothing to withdraw.", 409);
    await store.answer(mine, { status: "withdrawn" });
    await store.log("withdrew a request", patient);
    return { requests: await store.requests(patient) };
  },

  async "POST signout"({ store }) {
    await store.closeSignIn();
    return { signed_in: false };
  },
};

/**
 * The hospital desk: it reads and answers the requests that were made in this same browser.
 * Only care/panels.js calls this, after it checked that headquarters is signed in.
 */
const DESK = {
  async desk({ store }) {
    await store.log("opened the hospital desk");
    return { requests: await store.deskRequests() };
  },

  async answer({ store, body }) {
    const item = (await store.deskRequests()).find((one) => one.id === body.id);
    if (!item || item.status !== "waiting") throw new Refusal("This request is not waiting any more.", 409);
    if (body.answer === "declined") await store.answer(item, { status: "declined" });
    else if (body.answer === "booked" && /^([01]\d|2[0-3]):[0-5]\d$/.test(body.time)) await store.answer(item, { status: "booked", time: body.time });
    else throw new Refusal("Please choose a time for the visit.");
    await store.log(`the desk answered: ${body.answer}`);
    return { requests: await store.deskRequests() };
  },
};

/** The visitor gets plain words. Our own log gets the name of the missing setting. */
const NOT_SET_UP = "This website is not fully switched on yet, so sign-in and booking don't work. We are sorry. In an emergency, dial 112.";
export function notSetUp() {
  console.error("PATIENT_DATA_KEY is missing for this environment. Add it, and deploy again.");
  return new Refusal(NOT_SET_UP, 503);
}

let shared = null; // One database pool for each running copy of the function.
function connect(env) {
  const address = databaseUrl(env);
  if (!address) return { vault: new Vault(env.PATIENT_DATA_KEY) };
  if (!env.PATIENT_DATA_KEY) throw notSetUp();
  shared ??= DatabaseStore.open(address, new Vault(env.PATIENT_DATA_KEY), DEMO);
  // A database that could not be reached once is asked again by the next request.
  return shared.catch((error) => { shared = null; throw error; });
}

/** The cookies that hold the sign-in and, without a database, the requests. */
async function openStore(request, env) {
  const { vault, pool } = await connect(env);
  const secure = (request.headers.get("x-forwarded-proto") ?? new URL(request.url).protocol).startsWith("https");
  const Store = pool ? DatabaseStore : CookieStore;
  return new Store({ vault, pool, demo: DEMO, cookies: request.headers.get("cookie") ?? "", secure, life: BROWSER_LIFE, newToken: () => randomBytes(32).toString("base64url") });
}

/** Returns { ok, requests, cookies }, or { ok: false, reason, cookies }. */
export async function desk(request, env, action, body) {
  const store = await openStore(request, env);
  try {
    const { requests } = await DESK[action]({ store, body });
    return { ok: true, requests, cookies: store.setCookies() };
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return { ok: false, reason: error.message, cookies: store.setCookies() };
  }
}

export async function patients(request, env = process.env, now = Date.now()) {
  const url = new URL(request.url);
  const run = ACTIONS[`${request.method} ${url.searchParams.get("do")}`];
  if (!run) return plain("Not found", 404);
  if (request.method === "POST" && !fromThisSite(request)) return plain("Only this website can use this address.", 403);
  let store = null;
  /** A refusal also sends its cookies: that is where wrong codes are counted without a database. */
  const send = (response) => {
    for (const cookie of store?.setCookies() ?? []) response.headers.append("Set-Cookie", cookie);
    return response;
  };
  try {
    store = await openStore(request, env);
    const { vault } = store;
    let body = {};
    if (request.method === "POST") {
      const sent = await request.text();
      if (sent.length > 4000) throw new Refusal("That is too long.", 413);
      try { body = JSON.parse(sent) ?? {}; } catch { throw new Refusal("This request is not in the expected format."); }
    }
    // Vercel sets x-real-ip itself, so a visitor cannot invent it there.
    const place = vault.fingerprint("place", request.headers.get("x-real-ip") ?? "unknown");
    const answer = await run({ store, vault, body, now, place });
    return send(Response.json(answer, { headers: { "Cache-Control": "no-store" } }));
  } catch (error) {
    if (error instanceof Refusal) return send(plain(error.message, error.status));
    console.error("The patient service failed:", error.code ?? error.name); // Never the details: they may hold a record.
    return plain("Sign-in is not working right now. Please try again in a moment.", 503);
  }
}
