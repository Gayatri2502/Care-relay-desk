/**
 * The three panels' addresses: /api/care/patient, /api/care/partner and /api/care/hq.
 *
 * Each has its own sign-in and its own cookie, which the browser sends to that address only.
 * Who is asking always comes from the cookie, never from the request. All three work on the same
 * records, and each gets only the part that it may see. store.js knows where the records are kept.
 */
import { fromThisSite, plain } from "../http.js";
import { desk } from "../patients.js";
import { Vault } from "../vault.js";
import { SESSION_LIFE, accountProblem, addAccount, changePassword, demoSignIns, endSession, resetAccount, signIn, startSession, whoIs } from "./accounts.js";
import { Network } from "./network.js";
import { ScanCentres } from "./centres.js";
import * as rescue from "./rescue.js";
import { openDemo } from "./store.js";

const MOST = 400_000; // Characters in one request. A demo that is used a lot stays far below.
const TURNS = 6; // How often a change is tried again when somebody else changed the records first.
const refuse = (reason, field = "") => ({ ok: false, reason, field });
const text = (value) => (typeof value === "string" ? value.slice(0, 500) : "");
const list = (value) => (Array.isArray(value) ? value : [value]).map(text).filter(Boolean).slice(0, 30);
const signInOf = (body) => ({ user: text(body.user).trim().toLowerCase(), password: typeof body.password === "string" ? body.password.slice(0, 200) : "" });
const pick = (item, names) => Object.fromEntries(names.map((name) => [name, item[name]]));
const done = (answer) => (answer.ok ? { ok: true } : answer);

const PROFILE = ["kind", "name", "area", "about", "fee", "opens", "closes", "slotMin", "noticeMin", "instant", "stepFree"];
const profileOf = (body) => ({ ...Object.fromEntries(PROFILE.map((name) => [name, text(body[name])])), services: list(body.services) });
const doctorFrom = (body) => ({ id: text(body.id), name: text(body.name), opens: text(body.opens), closes: text(body.closes), services: list(body.services), days: list(body.days) });
/** Sealed offers by the centre's address. Only the centre can read them, so here they only have to be small. */
export const offersOf = (value) => Object.fromEntries(Object.entries(value && typeof value === "object" ? value : {}).filter(([, code]) => typeof code === "string" && code && code.length < 4000).slice(0, 10));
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
        const answer = await network.request({ patientId: me.who, providerId: text(body.providerId), doctorId: text(body.doctorId), service: text(body.service), slotStart: Number(body.slotStart), travelMin, tried: list(body.tried ?? []) });
        return answer.ok ? { ok: true, id: answer.booking.id, status: answer.booking.status } : answer;
      },
      async reschedule({ network, me, body }) {
        const answer = await network.reschedule(text(body.id), me.who, Number(body.slotStart), text(body.doctorId));
        return answer.ok ? { ok: true, id: answer.booking.id, status: answer.booking.status } : answer;
      },
      cancel: ({ network, me, body, centres }) => rescue.cancel(network, text(body.id), me.who, {}, centres).then(done),
      /** Yes or no to a new time after something broke at the hospital. */
      answerOffer: ({ network, me, body, centres }) => rescue.reply(network, me.who, { id: text(body.id), yes: body.yes === true }, centres),
      askCallback: ({ network, me }) => network.askCallback(me.who),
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
      toggleTime: ({ network, me, body }) => network.toggleTime(me.who, Number(body.slotStart), text(body.doctorId)),
      saveDoctor: ({ network, me, body }) => network.saveDoctor(me.who, doctorFrom(body)),
      setDoctor: ({ network, me, body }) => network.setDoctor(me.who, text(body.id), body.active === true),
      removeDoctor: ({ network, me, body }) => network.removeDoctor(me.who, text(body.id)),
      answer: ({ network, me, body }) => network.answer(text(body.id), me.who, text(body.answer), { reason: text(body.reason), late: text(body.late) }).then(done),
      addNote: ({ network, me, body }) => network.addNote({ providerId: me.who, patientId: text(body.patientId), text: text(body.text) }),
      addTask: ({ network, me, body }) => network.addTask({ providerId: me.who, patientId: text(body.patientId), text: text(body.text), days: text(body.days) }),
      setTask: ({ network, me, body }) => network.setTask(text(body.id), me.who, body.done === true),
      /** Something broke: see rescue.js for the steps. */
      reportBroken: ({ network, me, body, centres }) => rescue.report(network, me.who, { id: text(body.id), until: text(body.until) }, centres),
      approvePlan: ({ network, me, body, centres }) => rescue.approve(network, me.who, { id: text(body.id), call: list(body.call ?? []) }, centres),
      /** What the plan would be with the group offers that the centres' agents gave. Changes nothing. */
      compareOffers: ({ network, me, body, centres }) => rescue.compare(network, me.who, { id: text(body.id), offers: offersOf(body.offers) }, centres),
      useOffers: ({ network, me, body, centres }) => rescue.improve(network, me.who, { id: text(body.id), offers: offersOf(body.offers) }, centres),
      /** For the demo: a centre that took patients breaks down too. */
      centreBreaks: ({ network, me, body, centres }) => rescue.again(network, me.who, { id: text(body.id) }, centres),
      settleCall: ({ network, me, body }) => rescue.settle(network, me.who, { id: text(body.id), bookingId: text(body.bookingId) }),
      worksAgain: ({ network, me, body, centres }) => rescue.finish(network, me.who, { id: text(body.id) }, centres),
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
      /** Corrects a patient's details. The patient keeps the account. */
      savePatient: ({ network, body }) => (text(body.id) ? network.savePatient({ ...personOf(body), id: text(body.id) }, { by: "HQ" }).then(done) : refuse("Please choose a patient.")),
      cancelVisit: ({ network, body, centres }) => rescue.cancel(network, text(body.id), "", { byHQ: true, reason: text(body.reason) }, centres).then(done),
      answerCallback: ({ network, body }) => network.answerCallback(text(body.id)),
      /** Requests to listed hospitals that are not in the network. HQ passes the hospital's answer on. */
      answerRequest: ({ askDesk, body }) => askDesk("answer", { id: text(body.id), answer: text(body.answer), time: text(body.time) }),
      /** All records and accounts start again, and every session ends. */
      reset: ({ network }) => network.reset(),
    },
  },
};

/* ---- What a panel may see ---- */
const PUBLIC = ["id", "kind", "name", "area", "about", "east", "north", "services", "doctors", "instant", "stepFree", "fee", "opens", "closes", "slotMin", "noticeMin", "delays", "accepted", "refused", "available", "closed", "stage"];
const busy = ({ providerId, doctorId, slotStart, status }, i) => ({ id: `busy-${i}`, providerId, doctorId, slotStart, status });
const VISIT = ["id", "patientId", "providerId", "providerName", "doctorId", "doctorName", "service", "slotStart", "status", "askedAt", "answerBy", "reason", "changes", "contrast", "stepFree", "before", "urgent", "reference"];
const PERSON = ["id", "name", "age", "language", "phone", "since"];
export const VIEWS = {
  /** Live providers, which of their times are taken, and only this patient's own visits. */
  patient(state, who) {
    const mine = state.bookings.filter((item) => who && item.patientId === who);
    const known = new Set(mine.map((item) => item.providerId));
    return {
      providers: state.providers.filter((item) => item.stage === "live" || known.has(item.id)).map((item) => pick(item, PUBLIC)),
      patients: state.patients.filter((item) => item.id === who),
      callbacks: state.callbacks.filter((item) => who && item.patientId === who),
      offers: who ? rescue.offersFor(state, who) : [],
      bookings: [...mine.map(({ keptId: _, urgent: __, ...item }) => item), ...state.bookings.filter((item) => !mine.includes(item) && ["requested", "accepted", "arrived"].includes(item.status)).map(busy)],
    };
  },
  /** Its own profile, its own visits, and the patients who asked it for one. */
  partner(state, who, now) {
    if (!who) return {};
    const bookings = state.bookings.filter((item) => item.providerId === who);
    const asked = new Set(bookings.map((item) => item.patientId));
    const own = (items) => items.filter((item) => item.providerId === who);
    return {
      providers: state.providers.filter((item) => item.id === who),
      // Not how far the patient lives, and not which other providers they asked.
      bookings: bookings.map((item) => pick(item, VISIT)),
      patients: state.patients.filter((item) => asked.has(item.id)).map((item) => pick(item, PERSON)),
      notes: own(state.notes), tasks: own(state.tasks), rescues: rescue.rescuesOf(state, who), help: rescue.helpOf(state, now),
    };
  },
  /** Everything that headquarters manages. Never the text of a provider's notes and follow-ups. */
  hq(state, who, now) {
    if (!who) return {};
    return {
      providers: state.providers.map((item) => ({ ...item, account: pick(state.accounts.find((one) => one.role === "partner" && one.who === item.id) ?? {}, ["user", "temporary", "demo"]) })),
      bookings: state.bookings.map((item) => pick(item, VISIT)),
      patients: state.patients.map((item) => ({ ...pick(item, [...PERSON, "prefer"]), user: state.accounts.find((one) => one.role === "patient" && one.who === item.id)?.user ?? "" })),
      tasks: state.tasks.map((item) => pick(item, ["id", "providerId", "due", "done"])),
      callbacks: state.callbacks,
      log: state.log, help: rescue.helpOf(state, now),
    };
  },
};

const nameOf = (state, me) => (me.role === "hq" ? "Headquarters" : (me.role === "patient" ? state.patients : state.providers).find((item) => item.id === me.who)?.name ?? me.user);

/**
 * Runs one request on the records. It may run again when somebody else changed them first, so it
 * changes nothing outside of "state".
 */
async function turn({ role, name, body, cookie, now, askDesk, centres }, state) {
  const network = new Network({ state, clock: () => now });
  const before = network.isNew ? "" : JSON.stringify(network.state);
  await network.tick();

  let session = null; // A session that this request starts.
  const enter = (who) => { session = startSession(network.state, role, who, now); network.state.touched = true; return { ok: true }; };
  const me = whoIs(network.state, role, cookie, now);
  const { open, signed } = ACTIONS[role];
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
  } else if (Object.hasOwn(open, name)) {
    answer = me && name !== "move" ? refuse("Please sign out first.") : await open[name]({ network, me, body, enter });
  } else if (!["look", "openDemo"].includes(name)) {
    if (!me) answer = refuse("Your session has ended. Please sign in again.");
    else if (name === "changePassword") answer = await changePassword(network.state, me, cookie.session, { old: text(body.old), password: signInOf(body).password });
    else if (me.temporary) answer = refuse("Please choose your own password first.");
    else answer = await signed[name]({ network, me, body, askDesk, centres });
  }

  // Who is signed in after this request. A reset or a new password can end the session.
  const kept = session ? { role, records: network.state.id, session: session.id } : cookie;
  const until = name === "look" && !session ? cookie?.until : now + SESSION_LIFE; // Looking by itself does not keep a session alive.
  const after = leaving || !kept ? null : whoIs(network.state, role, { ...kept, until }, now);
  return { state: network.state, changed: JSON.stringify(network.state) !== before, answer, after, kept: { ...kept, until } };
}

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
    const name = text(body.do);
    if (!["look", "signIn", "signOut", "changePassword", "openDemo"].includes(name) && !Object.hasOwn(ACTIONS[role].open, name) && !Object.hasOwn(ACTIONS[role].signed, name)) return plain("Not found", 404);

    const vault = new Vault(env.PATIENT_DATA_KEY);
    const secure = (request.headers.get("x-forwarded-proto") ?? new URL(request.url).protocol).startsWith("https");
    const cookieName = `${secure ? "__Secure-" : ""}care_${role}`;
    const cookies = Object.fromEntries((request.headers.get("cookie") ?? "").split(/;\s*/).map((pair) => [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)]));
    const cookie = vault.unlock(Buffer.from(cookies[cookieName] ?? "", "base64url"), `care session ${role}`);
    const store = await openDemo({ env, vault, cookies, secure, records: body.records });
    const joined = name !== "openDemo" || await store.join(text(body.code));

    /** The older hospital requests are kept elsewhere, so each question is asked once only. */
    const extra = [];
    const asked = new Map();
    const askDesk = (action, details) => {
      if (!asked.has(action)) {
        asked.set(action, desk(request, env, action, details).then(({ cookies: set, ...answer }) => {
          extra.push(...set);
          return answer;
        }));
      }
      return asked.get(action);
    };

    const centres = new ScanCentres({ env, now });
    let done;
    for (let i = 0; ; i += 1) {
      const { state, version } = await store.read();
      done = await turn({ role, name, body, cookie, now, askDesk, centres }, state);
      if (!done.changed || await store.write(done.state, version)) break;
      if (i === TURNS) throw new Error("The records changed too often");
    }
    const { state, after, kept } = done;
    const answer = joined ? done.answer : refuse("We don't know this demo code. Please check it.", "code");
    const see = after && !after.temporary ? after.who : null;
    const waiting = role !== "hq" || !see ? null : answer.requests ?? (await askDesk("desk")).requests;

    const headers = new Headers({ "Cache-Control": "no-store" });
    if (after || cookies[cookieName]) {
      const value = after ? vault.lock(kept, `care session ${role}`).toString("base64url") : "";
      headers.append("Set-Cookie", `${cookieName}=${value}; Path=/api/care/${role}; HttpOnly; SameSite=Strict; Max-Age=${after ? Math.round((kept.until - now) / 1000) : 0}${secure ? "; Secure" : ""}`);
    }
    for (const one of [...store.cookies(), ...extra]) headers.append("Set-Cookie", one);
    const { session: _, requests: __, ...said } = answer;
    return Response.json({
      answer: said, now,
      session: after && { who: after.who, user: after.user, name: nameOf(state, after), temporary: after.temporary, until: kept.until },
      // A demo patient can switch to another one, so their list stays.
      demo: after && !(role === "patient" && after.demo) ? [] : demoSignIns(state, role),
      view: { centre: state.centre, ...VIEWS[role](state, see, now), ...(waiting && { desk: waiting }) },
      ...store.reply(),
    }, { headers });
  } catch (error) {
    console.error("The care service failed:", error.code ?? error.name); // Never the details: they may hold a record.
    return plain("This is not working right now. Please try again in a moment.", 503);
  }
};
