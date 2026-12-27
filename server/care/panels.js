/**
 * The three panels' addresses: /api/care/patient, /api/care/partner and /api/care/hq.
 *
 * Each has its own sign-in and its own cookie, which the browser sends to that address only.
 * Who is asking always comes from the cookie, never from the request. Each panel gets only the
 * records that it may see.
 *
 * There is no shared database in the demo. The records travel with each request, encrypted with
 * PATIENT_DATA_KEY, and the browser keeps them. It can neither read nor change them, and every
 * visitor has a private copy.
 */
import { gunzipSync, gzipSync } from "node:zlib";
import { fromThisSite, plain } from "../http.js";
import { desk } from "../patients.js";
import { Vault } from "../vault.js";
import { DESK, SESSION_LIFE, accountProblem, addAccount, changePassword, demoSignIns, endSession, freeName, resetAccount, signIn, startSession, whoIs } from "./accounts.js";
import { Network } from "./network.js";

const MOST = 400_000; // Characters in one request. A demo that is used a lot stays far below.
const refuse = (reason, field = "") => ({ ok: false, reason, field });
const text = (value) => (typeof value === "string" ? value.slice(0, 500) : "");
const list = (value) => (Array.isArray(value) ? value : [value]).map(text).filter(Boolean).slice(0, 30);
const signInOf = (body) => ({ user: text(body.user).trim().toLowerCase(), password: typeof body.password === "string" ? body.password.slice(0, 200) : "" });
const pick = (item, names) => Object.fromEntries(names.map((name) => [name, item[name]]));
const done = (answer) => (answer.ok ? { ok: true } : answer);

const PROFILE = ["kind", "name", "area", "about", "fee", "opens", "closes", "slotMin", "noticeMin"];
const profileOf = (body) => ({ ...Object.fromEntries(PROFILE.map((name) => [name, text(body[name])])), services: list(body.services) });
const personOf = (body) => Object.fromEntries(["name", "age", "language", "phone", "prefer"].map((name) => [name, text(body[name])]));

/* ---- What a panel may do. "open" works without a sign-in. ---- */
const ACTIONS = {
  patient: {
    open: {
      async register({ network, body, enter }) {
        const wanted = signInOf(body);
        const problem = accountProblem(network.state, "patient", wanted);
        const answer = problem ?? await network.savePatient(personOf(body));
        if (!answer.ok) return answer;
        await addAccount(network.state, { role: "patient", who: answer.patient.id, ...wanted });
        return enter(answer.patient.id);
      },
      /** Moves the invented network near the visitor. About one kilometre is exact enough for that. */
      move: ({ network, me, body }) => network.moveTo({ lat: Number(Number(body.lat).toFixed(2)), lon: Number(Number(body.lon).toFixed(2)), label: text(body.label), zone: text(body.zone) }, me?.who).then(done),
    },
    signed: {
      saveProfile: ({ network, me, body }) => network.savePatient({ ...personOf(body), id: me.who }).then(done),
      async request({ network, me, body }) {
        const travelMin = Math.round(Number(body.travelMin));
        if (!(travelMin >= 0 && travelMin <= 600)) return refuse("The drive time is not right. Nothing was booked.");
        const answer = await network.request({ patientId: me.who, providerId: text(body.providerId), service: text(body.service), slotStart: Number(body.slotStart), travelMin, tried: list(body.tried ?? []) });
        return answer.ok ? { ok: true, id: answer.booking.id } : answer;
      },
      reschedule: ({ network, me, body }) => network.reschedule(text(body.id), me.who, Number(body.slotStart)).then(done),
      cancel: ({ network, me, body }) => network.cancel(text(body.id), me.who).then(done),
    },
  },

  partner: {
    open: {
      /** A provider asks to join. Patients see it only after HQ checked it. */
      async join({ network, body, enter }) {
        const wanted = signInOf(body);
        const problem = accountProblem(network.state, "partner", wanted);
        const answer = problem ?? await network.saveProvider(profileOf(body), { by: "provider" });
        if (!answer.ok) return answer;
        await addAccount(network.state, { role: "partner", who: answer.provider.id, ...wanted });
        return enter(answer.provider.id);
      },
    },
    signed: {
      saveProfile: ({ network, me, body }) => network.saveProvider({ ...profileOf(body), about: network.provider(me.who)?.about, id: me.who }, { by: "provider" }).then(done),
      setAvailable: ({ network, me, body }) => network.setAvailable(me.who, body.available === true),
      toggleTime: ({ network, me, body }) => network.toggleTime(me.who, Number(body.slotStart)),
      answer: ({ network, me, body }) => network.answer(text(body.id), me.who, text(body.answer), { reason: text(body.reason), late: text(body.late) }).then(done),
      addNote: ({ network, me, body }) => network.addNote({ providerId: me.who, patientId: text(body.patientId), text: text(body.text) }),
      addTask: ({ network, me, body }) => network.addTask({ providerId: me.who, patientId: text(body.patientId), text: text(body.text), days: text(body.days) }),
      setTask: ({ network, me, body }) => network.setTask(text(body.id), me.who, body.done === true),
    },
    desk: {
      answerRequest: ({ askDesk, body }) => askDesk("answer", { id: text(body.id), answer: text(body.answer), time: text(body.time) }),
    },
  },

  hq: {
    open: {},
    signed: {
      /** A new provider also gets an account. HQ sees its first password once, in this answer. */
      async saveProvider({ network, body }) {
        const id = text(body.id) || undefined;
        const answer = await network.saveProvider({ ...profileOf(body), about: network.provider(id)?.about, id, km: text(body.km), side: text(body.side) }, { by: "HQ" });
        if (!answer.ok) return answer;
        const { provider } = answer;
        return { ok: true, id: provider.id, ...(!id && { secret: await resetAccount(network.state, "partner", provider.id, provider.name) }) };
      },
      async newPassword({ network, body }) {
        const provider = network.provider(text(body.id));
        return provider ? { ok: true, secret: await resetAccount(network.state, "partner", provider.id, provider.name) } : refuse("This profile does not exist any more.");
      },
      setStage: ({ network, body }) => network.setStage(text(body.id), text(body.stage), list(body.checks ?? [])),
      removeProvider: ({ network, body }) => network.removeProvider(text(body.id)),
      /** All records and accounts start again, and every session ends. */
      reset: ({ network }) => network.reset(),
    },
  },
};

/* ---- What a panel may see ---- */
const PUBLIC = ["id", "kind", "name", "area", "about", "east", "north", "services", "fee", "opens", "closes", "slotMin", "noticeMin", "delays", "accepted", "refused", "available", "closed", "stage"];
const busy = ({ providerId, slotStart, status }, i) => ({ id: `busy-${i}`, providerId, slotStart, status });
const VIEWS = {
  /** Live providers, which of their times are taken, and only this patient's own visits. */
  patient(state, who) {
    const mine = state.bookings.filter((item) => who && item.patientId === who);
    const known = new Set(mine.map((item) => item.providerId));
    return {
      providers: state.providers.filter((item) => item.stage === "live" || known.has(item.id)).map((item) => pick(item, PUBLIC)),
      patients: state.patients.filter((item) => item.id === who),
      bookings: [...mine, ...state.bookings.filter((item) => !mine.includes(item) && ["requested", "accepted", "arrived"].includes(item.status)).map(busy)],
    };
  },
  /** Its own profile, its own visits, and the patients who asked it for one. */
  partner(state, who) {
    if (!who || who === DESK) return {};
    const bookings = state.bookings.filter((item) => item.providerId === who);
    const asked = new Set(bookings.map((item) => item.patientId));
    const own = (items) => items.filter((item) => item.providerId === who);
    return {
      providers: state.providers.filter((item) => item.id === who),
      // Not how far the patient lives, and not which other providers they asked.
      bookings: bookings.map((item) => pick(item, ["id", "patientId", "providerId", "service", "slotStart", "status", "askedAt", "answerBy", "reason"])),
      patients: state.patients.filter((item) => asked.has(item.id)).map((item) => pick(item, ["id", "name", "age", "language", "phone"])),
      notes: own(state.notes), tasks: own(state.tasks),
    };
  },
  /** All providers and visits, but no patient's name and no text of a note or a follow-up. */
  hq(state, who) {
    if (!who) return {};
    return {
      providers: state.providers.map((item) => ({ ...item, account: pick(state.accounts.find((one) => one.role === "partner" && one.who === item.id) ?? {}, ["user", "temporary"]) })),
      bookings: state.bookings.map((item) => pick(item, ["id", "patientId", "providerId", "providerName", "service", "slotStart", "status", "askedAt", "answerBy"])),
      patients: state.patients.map(({ id }) => ({ id, name: `Patient ${id.replace("u-", "").slice(0, 4).toUpperCase()}` })),
      tasks: state.tasks.map((item) => pick(item, ["id", "providerId", "due", "done"])),
      log: state.log,
    };
  },
};

const nameOf = (state, me) => (me.role === "hq" ? "Headquarters" : me.who === DESK ? "Hospital desk" : (me.role === "patient" ? state.patients : state.providers).find((item) => item.id === me.who)?.name ?? me.user);

/* ---- The address ---- */
export const panel = (role) => async function care(request, env = process.env, now = Date.now()) {
  if (request.method !== "POST") return plain("Not found", 404);
  if (!fromThisSite(request)) return plain("Only this website can use this address.", 403);
  if (!env.PATIENT_DATA_KEY) return plain("Sign-in is not set up yet: PATIENT_DATA_KEY is missing.", 503);
  try {
    const sent = await request.text();
    if (sent.length > MOST) return plain("This demo is full. Please start it again at headquarters.", 413);
    let body;
    try { body = JSON.parse(sent); } catch { body = null; }
    if (!body || typeof body !== "object" || Array.isArray(body)) return plain("This request is not in the expected format.", 400);

    const vault = new Vault(env.PATIENT_DATA_KEY);
    const secure = (request.headers.get("x-forwarded-proto") ?? new URL(request.url).protocol).startsWith("https");
    const cookieName = `${secure ? "__Secure-" : ""}care_${role}`;
    const cookies = Object.fromEntries((request.headers.get("cookie") ?? "").split(/;\s*/).map((pair) => [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)]));
    const cookie = vault.unlock(Buffer.from(cookies[cookieName] ?? "", "base64url"), `care session ${role}`);

    const packed = vault.unlock(Buffer.from(typeof body.records === "string" ? body.records : "", "base64"), "care records");
    const network = new Network({ state: packed && JSON.parse(gunzipSync(Buffer.from(packed, "base64"))), clock: () => now });
    const before = network.isNew ? "" : JSON.stringify(network.state);
    await network.tick();

    const extra = []; // Cookies of the hospital desk.
    let session = null; // A session that this request starts.
    const enter = (who) => { session = startSession(network.state, role, who, now); network.state.touched = true; return { ok: true }; };
    const me = whoIs(network.state, role, cookie, now);
    const askDesk = async (action, details) => {
      const { cookies: set, ...answer } = await desk(request, env, action, details);
      extra.push(...set);
      return answer;
    };

    const name = text(body.do);
    const { open, signed, desk: deskOnly = {} } = ACTIONS[role];
    const has = (actions) => Object.hasOwn(actions, name);
    let answer = { ok: true };
    let leaving = false;
    if (name === "signIn") {
      answer = await signIn(network.state, role, signInOf(body), now);
      if (answer.ok) {
        if (me) endSession(network.state, cookie.session);
        ({ session } = answer);
      }
    } else if (name === "signOut") {
      if (me) endSession(network.state, cookie.session);
      leaving = true;
    } else if (has(open)) {
      answer = me && name !== "move" ? refuse("Please sign out first.") : await open[name]({ network, me, body, enter });
    } else if (name === "changePassword" || has(signed) || has(deskOnly)) {
      if (!me) answer = refuse("Your session has ended. Please sign in again.");
      else if (name === "changePassword") answer = await changePassword(network.state, me, cookie.session, { old: text(body.old), password: signInOf(body).password });
      else if (me.temporary) answer = refuse("Please choose your own password first.");
      else if (has(me.who === DESK ? deskOnly : signed)) answer = await (me.who === DESK ? deskOnly : signed)[name]({ network, me, body, askDesk });
      else answer = refuse("This account cannot do that.");
    } else if (name !== "look") {
      return plain("Not found", 404);
    }

    // Who is signed in after this request. A reset or a new password can end the session.
    const kept = session ? { role, records: network.state.id, session: session.id } : cookie;
    const until = name === "look" && !session ? cookie?.until : now + SESSION_LIFE; // Looking by itself does not keep a session alive.
    const after = leaving || !kept ? null : whoIs(network.state, role, { ...kept, until }, now);
    const waiting = after?.who !== DESK || after.temporary ? null : answer.requests ? answer : await askDesk("desk");
    const see = after && !after.temporary ? after.who : null;

    const changed = JSON.stringify(network.state) !== before;
    const headers = new Headers({ "Cache-Control": "no-store" });
    const life = after ? Math.round((until - now) / 1000) : 0;
    if (after || cookies[cookieName]) {
      const value = after ? vault.lock({ ...kept, until }, `care session ${role}`).toString("base64url") : "";
      headers.append("Set-Cookie", `${cookieName}=${value}; Path=/api/care/${role}; HttpOnly; SameSite=Strict; Max-Age=${life}${secure ? "; Secure" : ""}`);
    }
    for (const one of extra) headers.append("Set-Cookie", one);
    const { session: _, requests: __, ...said } = answer;
    return Response.json({
      answer: said, now,
      session: after && { who: after.who, user: after.user, name: nameOf(network.state, after), temporary: after.temporary, until },
      demo: after ? [] : demoSignIns(network.state, role),
      view: { centre: network.state.centre, ...VIEWS[role](network.state, see), ...(waiting && { desk: waiting.requests }) },
      ...(changed && { records: vault.lock(gzipSync(JSON.stringify(network.state)).toString("base64"), "care records").toString("base64") }),
    }, { headers });
  } catch (error) {
    console.error("The care service failed:", error.code ?? error.name); // Never the details: they may hold a record.
    return plain("This is not working right now. Please try again in a moment.", 503);
  }
};
