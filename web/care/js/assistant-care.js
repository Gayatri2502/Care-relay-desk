// What the assistant can do on the Book and My visits tabs: find who can see the visitor, list
// free times, book and move a visit.
//
// Each function takes the visitor's wish in plain words ("the nearest", "tomorrow", "16:30") and
// does the whole job by the page's own rules. So a model has to choose one function once, and
// never has to copy an id or a version from one answer into the next call. Every answer has
// "say_this": the complete sentences for the visitor, made from the page's own facts.
import { departmentName, isDepartment } from "../../shared/departments.js";
import { STOPPED } from "../../shared/agent-hand.js";
import { minutesText } from "../../shared/time.js";
import { drive, handOf, safe, show } from "./on-page.js";
import { BOOK_DAYS, byDay, dayNumber, minuteOfDay } from "./network/matching.js";
import { KINDS } from "./network/records.js";

const SIGN_IN = "Please press \"Sign in\" at the top right of the page. One press there opens a demo patient.";

export const VISIT = {
  requested: "waiting for the provider's answer, not booked yet", accepted: "booked and confirmed", declined: "the provider said no", expired: "the provider did not answer in time",
  cancelled: "cancelled", arrived: "the patient is there", completed: "finished", missed: "missed", moved: "moved to another place",
};

/** A refusal in words that the visitor can read as they are. */
const no = (words) => ({ ok: false, reason: words, say_this: words });
const rowOf = (id) => `[data-provider="${safe(id)}"]`;
const cardOf = (id) => `[data-care-visit="${safe(id)}"]`;
const listed = (items) => new Intl.ListFormat("en").format(items);
/** "at 16:30", "tomorrow at 09:00" or "Fri 8 Jan at 09:00". */
const spoken = (care, ms) => { const [day, time] = care.when(ms).split(", "); return time ? `${day} at ${time}` : `today at ${day}`; };

/* ---- What the visitor means ---- */
const PARTS = { morning: [0, 12 * 60], afternoon: [12 * 60, 17 * 60], evening: [17 * 60, 24 * 60] };
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/** The day as a number, null for any day, or undefined when it can't be read. */
export function dayMeant(text, today) {
  const word = String(text).trim().toLowerCase();
  if (!word) return null;
  if (word === "today") return today;
  if (word === "tomorrow") return today + 1;
  if (/^(?:the )?day after tomorrow$/.test(word)) return today + 2;
  if (WEEKDAYS.includes(word)) return today + ((WEEKDAYS.indexOf(word) - ((today + 4) % 7) + 7) % 7); // 1 January 1970 was a Thursday.
  return /^\d{4}-\d{2}-\d{2}$/.test(word) && !Number.isNaN(Date.parse(word)) ? Date.parse(word) / 86_400_000 : undefined;
}

/** Minutes since midnight for "16:30", "4.30 pm" or "4 pm", null for no time, or undefined when it can't be read. */
export function clockMeant(text) {
  const word = String(text).trim().toLowerCase();
  if (!word) return null;
  const [, hour, minute = "00", half] = /^(\d{1,2})(?:[:.](\d{2}))?\s*([ap])?\.?(?:m\.?)?$/.exec(word) ?? [];
  if (!hour || Number(minute) > 59 || Number(hour) > (half ? 12 : 23) || (half && hour === "0")) return undefined;
  return ((half ? Number(hour) % 12 + (half === "p" ? 12 : 0) : Number(hour)) * 60) + Number(minute);
}

/** The times that fit the visitor's day, part of the day and time: { fits, near } or { reason }. "near" is for when none fits. */
function choose(care, times, { day = "", part = "", time = "" }) {
  const wanted = dayMeant(day, dayNumber(care.now, care.zone));
  if (wanted === undefined) return { reason: "day must be today, tomorrow, day after tomorrow, a weekday such as friday, or a date as YYYY-MM-DD." };
  const clock = clockMeant(time);
  if (clock === undefined) return { reason: "time must be as 16:30." };
  const [from, to] = PARTS[part] ?? [0, 24 * 60];
  const onDay = times.filter(({ at }) => wanted === null || dayNumber(at, care.zone) === wanted);
  const minute = ({ at }) => minuteOfDay(at, care.zone);
  const fits = onDay.filter((item) => (clock === null ? minute(item) >= from && minute(item) < to : minute(item) === clock));
  const middle = clock ?? from;
  const near = onDay.length
    ? [...onDay].sort((a, b) => Math.abs(minute(a) - middle) - Math.abs(minute(b) - middle)).slice(0, 3).sort((a, b) => a.at - b.at)
    : times.filter(({ at }) => dayNumber(at, care.zone) > wanted).slice(0, 3);
  return { fits, near: near.length ? near : times.slice(0, 3) };
}

/** A child sees a children's doctor, unless the visitor needs a special one. */
const rightFor = (care, department) => (department === "general" && care.patient && care.patient.age < 16 ? "child" : department);

/** The provider that the visitor named in their own last message. Their words count more than what a model says about them. */
function namedByVisitor(page) {
  const said = (page.lastMessage ?? "").toLowerCase();
  if (/\b(?:not|except|instead of|other than|but)\b/.test(said)) return null; // They may name the one that they don't want.
  const named = page.care.network.providers.filter((item) => said.includes(item.name.toLowerCase()));
  return named.length === 1 ? named[0] : null;
}

/** "nearest" or "soonest" when the visitor's own last message has that word. A model sometimes leaves it out. */
const wishOf = (page) => {
  const [near, soon] = [/\b(?:nearest|closest)\b/i, /\b(?:soonest|earliest)\b/i].map((word) => word.test(page.lastMessage ?? ""));
  return near === soon ? "" : near ? "nearest" : "soonest";
};

const nearestOf = (matches) => matches.reduce((a, b) => (b.km < a.km ? b : a), matches[0]);

/**
 * The provider and the type of doctor for a new visit: { provider, service } or a refusal.
 * "provider" is a name, "soonest" or "nearest". Without one it is the last suggestion.
 */
function providerMeant(page, { provider: name = "", department = "" }) {
  const { care } = page;
  const last = care.offered;
  const wanted = name.trim().toLowerCase() || wishOf(page);
  const byName = namedByVisitor(page)
    ?? (wanted.length > 3 && !["soonest", "nearest"].includes(wanted) ? care.network.providers.find((item) => item.name.toLowerCase().includes(wanted) || wanted.includes(item.name.toLowerCase())) : null);
  if (!byName && wanted && !["soonest", "nearest"].includes(wanted)) return no(`I can't find "${name.trim()}" on this website. Nothing was booked. Shall I look for who can see you soonest?`);
  const given = department || last?.service || (byName?.services.length === 1 ? byName.services[0] : "");
  if (!given) return no("What is wrong, or which type of doctor do you need? Then I can look for a time.");
  const service = rightFor(care, given);
  if (byName) {
    if (byName.services.includes(service)) return { provider: byName, service };
    const [first] = care.search(service).matches;
    return no(`${byName.name} does not offer this type of care: ${departmentName(service)}. ${first ? `${first.provider.name} can see you ${spoken(care, first.slotStart)}.` : ""} Nothing was booked.`);
  }
  if (!wanted && last?.id && last.service === service) return { provider: care.network.provider(last.id), service };
  const { matches } = care.search(service);
  if (!matches.length) return no(nobody(care));
  return { provider: (wanted === "nearest" ? nearestOf(matches) : matches[0]).provider, service };
}

const nobody = (care) => `Nobody ${care.stepFree ? "with a step-free entrance " : ""}within ${care.radiusKm} km has a time for this in the next 36 hours that you can reach.`;

/** The open visit that the visitor wants to move: { visit } or a refusal. */
function visitMeant(care, name) {
  const wanted = name.trim().toLowerCase();
  const open = care.upcoming;
  const time = wanted.match(/\b\d{1,2}:\d{2}\b/)?.[0].padStart(5, "0") ?? "";
  const provider = wanted.replace(/\b\d{1,2}:\d{2}\b|\b(?:today|tomorrow|at|on)\b|,/g, " ").replace(/\s+/g, " ").trim();
  const found = wanted === "next" ? open.slice(0, 1) : !wanted ? open : open.filter((item) => {
    const theirs = care.network.providerName(item).toLowerCase();
    return (provider || time) && (theirs.includes(provider) || provider.includes(theirs)) && care.when(item.slotStart).includes(time);
  });
  if (found.length === 1) return { visit: found[0] };
  return no(open.length ? `Which visit do you mean? You have ${listed(open.map((item) => `${care.network.providerName(item)} ${spoken(care, item.slotStart)}`))}.` : "You have no open visit to change.");
}

/** Free times, without those at which the patient is already somewhere else. */
const freeTimes = (care, wanted) => care.timesFor(wanted).filter(({ at }) => !care.upcoming.some((item) => item.slotStart === at));

/* ---- Finding ---- */
/** Opens Book ("find") or My visits ("visits") as a press on its button does. */
async function openTab(page, hand, step) {
  if (page.step === "care" && page.care.step === step) return;
  await hand.press(step === "find" ? "#tab-book" : "#tab-visits", step === "find" ? "Book" : "My visits");
  if (step === "find") page.showCare(); else page.showVisits();
}

/** The Book tab with the list for one type of doctor. */
async function openList(page, hand, service) {
  const { care } = page;
  await openTab(page, hand, "find");
  if (care.service !== service) {
    await hand.press("#f-service", `Type of care: ${departmentName(service)}`);
    care.chooseService(service);
  }
}

/**
 * Who can see the visitor soonest or nearest, by the same rules as the Book tab (matching.js).
 * The model gets drive times only: never where the visitor is, and never a name.
 */
export async function findCare(page, { department, by = wishOf(page) || "soonest" }) {
  const { care } = page;
  if (!care.network.centre.moved) await page.readRoads(); // Without the roads, the times are estimates from the distance.
  if (!care.network.ready) return no("The list of providers did not load. Please press \"Try again\" on the Book tab. Nothing was booked.");
  if (care.farAway) return no("The demo's providers are far from the place on the page. The Book tab offers to move them to your area.");
  const service = rightFor(care, department);
  page.clinicSuggested = ""; // "Book that one" is about this answer now.
  const shown = await drive(page, async (hand) => {
    await openList(page, hand, service);
    if (!care.sheet) care.find();
    return { ok: true };
  });
  if (!shown.ok) return shown;
  const { matches } = care.search(service);
  const [soonest] = matches;
  if (!soonest) {
    care.offered = null;
    return { ok: true, type_of_doctor: departmentName(service), say_this: nobody(care), providers: [] };
  }
  const nearest = nearestOf(matches);
  const best = by === "nearest" ? nearest : soonest;
  const other = best === soonest ? nearest : soonest;
  const { name } = best.provider;
  care.offered = { kind: "visit", service, id: best.provider.id, at: best.slotStart, others: other === best ? [] : [{ id: other.provider.id, at: other.slotStart }], fresh: true };
  await show(page, (hand) => hand.point(rowOf(best.provider.id), by === "nearest" ? "This one is nearest" : "This one is soonest"));
  const drives = `The drive takes about ${minutesText(best.travelMin)}, so leave by ${care.when(care.leaveBy(best))}.`;
  const special = care.patient && care.patient.age < 16 && service !== "child" ? " For a child, a children's doctor is often the right first choice." : "";
  return {
    ok: true,
    type_of_doctor: departmentName(service),
    ...(care.stepFree && { only_step_free: "The visitor asked the page for places with a step-free entrance only, so this list has no others." }),
    say_this: `${best === soonest
      ? `${name} can see you soonest: ${spoken(care, best.slotStart)}. ${drives} ${care.whyFirst(matches)}`
      : `${name} is the nearest: it can see you ${spoken(care, best.slotStart)}. ${drives} ${soonest.provider.name} is further away, but can see you sooner: ${spoken(care, soonest.slotStart)}.`}${special} Shall I book ${name} for you?`,
    providers: matches.slice(0, 4).map((item) => ({
      name: item.provider.name, type: KINDS[item.provider.kind], visit_time: care.when(item.slotStart), seen_at_about: care.when(item.seenAt), about_drive_minutes: item.travelMin, fee_inr: item.provider.fee,
      ...(item.penalty.minutes && { placed_lower_because: `It ${item.penalty.why}.` }),
    })),
    demo: "These providers are invented. Say so only if the visitor asks or seems to rely on it for care.",
  };
}

/** Free times to choose from: for a new visit, or for a visit that the patient already has. Changes nothing. */
export async function findTimes(page, args) {
  const { care } = page;
  const moves = Boolean(args.move_visit);
  if (moves && !care.patient) return no(`You are not signed in, so I can't see your visits. ${SIGN_IN}`);
  const meant = moves ? visitMeant(care, args.move_visit) : providerMeant(page, args);
  if (meant.ok === false) return meant;
  const { visit = null, provider = null } = meant;
  const service = visit?.service ?? meant.service;
  const name = visit ? care.network.providerName(visit) : provider.name;
  const all = freeTimes(care, { id: provider?.id, service, move: visit?.id });
  if (!all.length) return no(`${name} has no free time in the next ${BOOK_DAYS} days.`);
  const { fits, near, reason } = choose(care, all, args);
  if (reason) return { ok: false, reason };
  const perDay = new Map(); // Without a day, two times of each day say more than six of the first one.
  const some = (fits.length ? fits : near).filter(({ at }) => {
    const day = dayNumber(at, care.zone);
    perDay.set(day, (perDay.get(day) ?? 0) + 1);
    return args.day || perDay.get(day) <= 2;
  }).slice(0, 6).map(({ at }) => at);
  care.offered = { kind: "times", service, id: visit?.providerId ?? provider.id, move: visit?.id ?? "", times: some, fresh: true };
  await show(page, async (hand) => {
    if (visit) await openTab(page, hand, "visits"); else await openList(page, hand, service);
    await hand.point(visit ? cardOf(visit.id) : rowOf(provider.id), "Free times here");
  });
  const days = [...byDay(some.map((at) => ({ at })), care.zone).values()].map((items) => items.map(({ at }) => at));
  const spokenTimes = listed(days.map((items) => `${spoken(care, items[0])}${items.slice(1).map((at, i) => `${i === items.length - 2 ? " and" : ","} ${care.clock(at)}`).join("")}`));
  return {
    ok: true, provider: name, today: new Date(dayNumber(care.now, care.zone) * 86_400_000).toISOString().slice(0, 10), ...(visit && { visit_now: care.when(visit.slotStart) }),
    times: some.map((at) => care.when(at)),
    say_this: `${fits.length ? `${name} is free ${spokenTimes}.` : `${name} has no free time then. The closest free times are ${spokenTimes}.`} ${visit ? `Your visit is now ${spoken(care, visit.slotStart)}. Which time do you want instead?` : "Which time shall I book?"}`,
  };
}

/* ---- Booking and moving. The visitor confirms exactly the time that these two work out. ---- */
/** What to book: { ok, provider, service, slotStart, travelMin, km } or a refusal. Nothing happens yet. */
export function planCare(page, args) {
  const { care } = page;
  if (!care.patient) return no(`Nothing was booked, because you are not signed in. ${SIGN_IN} Then ask me again.`);
  const meant = providerMeant(page, args);
  if (meant.ok === false) return meant;
  const { provider, service } = meant;
  const times = freeTimes(care, { id: provider.id, service });
  if (!times.length) return no(`${provider.name} has no free time in the next ${BOOK_DAYS} days. Nothing was booked.`);
  const last = care.offered;
  const suggested = last?.kind === "visit" && last.service === service ? [last, ...last.others].find((item) => item.id === provider.id)?.at : null;
  const anyTime = !args.day && !args.part && !args.time;
  const { fits, near, reason } = choose(care, times, args);
  if (reason) return { ok: false, reason: `Nothing was booked. ${reason}` };
  if (!fits.length) {
    care.offered = { kind: "times", service, id: provider.id, move: "", times: near.map(({ at }) => at), fresh: true };
    const busy = care.upcoming.find((item) => clockMeant(args.time ?? "") === minuteOfDay(item.slotStart, care.zone) && [null, dayNumber(item.slotStart, care.zone)].includes(dayMeant(args.day ?? "", dayNumber(care.now, care.zone))));
    return no(`${busy ? `You already have a visit ${spoken(care, busy.slotStart)}` : `${provider.name} has no free time then`}, so nothing was booked. The closest free times are ${listed(near.map(({ at }) => spoken(care, at)))}. Which one shall I book?`);
  }
  const chosen = (anyTime && times.find(({ at }) => at === suggested)) || fits[0];
  return { ok: true, provider, service, slotStart: chosen.at, ...care.reach(provider.id) };
}

/** Which visit moves to which time: { ok, visit, slotStart } or a refusal. */
export function planMove(page, args) {
  const { care } = page;
  if (!care.patient) return no(`Nothing was changed, because you are not signed in. ${SIGN_IN}`);
  const last = care.offered;
  const asked = !args.visit && last?.move && care.upcoming.find(({ id }) => id === last.move);
  const { visit, ...refused } = asked ? { visit: asked } : visitMeant(care, args.visit ?? "");
  if (!visit) return refused;
  if (!isDepartment(visit.service)) return no("Only the hospital can move a scan. Nothing was changed. You can cancel it under My visits.");
  const times = freeTimes(care, { move: visit.id });
  const { fits, near, reason } = choose(care, times, args);
  if (reason) return { ok: false, reason: `Nothing was changed. ${reason}` };
  const name = care.network.providerName(visit);
  const open = !args.day && !args.part && !args.time;
  if (open || !fits.length) {
    if (!near.length) return no(`${name} has no other free time in the next ${BOOK_DAYS} days. Nothing was changed.`);
    care.offered = { kind: "times", service: visit.service, id: visit.providerId, move: visit.id, times: near.map(({ at }) => at), fresh: true };
    return no(`${open ? "Which time do you want instead?" : `${name} has no free time then, so nothing was changed.`} The ${open ? "next" : "closest"} free times are ${listed(near.map(({ at }) => spoken(care, at)))}.`);
  }
  return { ok: true, visit, slotStart: fits[0].at };
}

const PLANS = { book_care: planCare, move_care: planMove };
const keyOf = (args) => JSON.stringify(args);

/** Works the visit out before the question to the visitor, and keeps it: what they confirm is what happens. */
export function prepare(page, action, args) {
  const plan = PLANS[action](page, args);
  page.care.plan = plan.ok ? { key: keyOf(args), plan } : null;
  return plan;
}
function planned(page, action, args) {
  const kept = page.care.plan;
  page.care.plan = null;
  return kept?.key === keyOf(args) ? kept.plan : PLANS[action](page, args);
}

/** The last button of the open pop-up can be pressed: this visit and this time are chosen in it. */
const isChosen = ({ sheet }, { provider, visit, slotStart }) => sheet?.name === "book" && sheet.at === slotStart && (visit ? sheet.move === visit.id : sheet.id === provider.id && !sheet.move);

/** Opens the free times and presses the day and the time, as the visitor would. Books nothing. */
async function chooseTime(page, hand, plan) {
  const { care } = page;
  if (isChosen(care, plan)) return { ok: true };
  const { provider, visit, service, slotStart: at } = plan;
  if (care.sheet) care.closeSheet();
  if (visit) await openTab(page, hand, "visits"); else await openList(page, hand, service);
  await hand.press(visit ? `${cardOf(visit.id)} [data-do="care.askMove"]` : `${rowOf(provider.id)} [data-do="care.chooseProvider"]`, visit ? "Change time" : "Book");
  const opened = visit ? care.askMove(visit.id) : care.chooseProvider(provider.id);
  if (!opened.ok) return opened;
  const day = dayNumber(at, care.zone);
  if (care.sheet.day !== day) {
    await hand.press(`[data-do="care.chooseDay"][data-value="${day}"]`, "This day");
    care.chooseDay(day);
  }
  await hand.press(`[data-do="care.chooseSlot"][data-value="${at}"]`, "This time");
  if (care.sheet?.name === "book") care.chooseSlot(at);
  return isChosen(care, plan) ? { ok: true } : no("Somebody else took that time just now, so nothing was changed. Shall I look for the free times again?");
}

/** Before the question: the pointer goes to the free times and chooses one, so the visitor sees what they say yes to. */
export async function showChoice(page, plan) {
  const shown = await drive(page, (hand) => chooseTime(page, hand, plan));
  if (!shown.ok && shown.reason !== STOPPED) page.care.closeSheet();
  return shown;
}

/** After the visitor's yes: the last button, and then the visit's card on the page. */
async function confirm(page, plan, last) {
  const { care } = page;
  const sent = await drive(page, async (hand) => {
    const ready = await chooseTime(page, hand, plan);
    if (!ready.ok) return ready;
    await hand.press('[data-do="care.confirmBooking"]', last);
    hand.check();
    return care.confirmBooking();
  });
  if (!sent.ok) {
    // After a stop the visitor may want to go on in this pop-up. After a refusal it only covers the chat.
    if (sent.reason !== STOPPED) care.closeSheet();
    return { sent: sent.reason === STOPPED ? sent : no(sent.reason) };
  }
  const visit = care.network.booking(care.sheet.id);
  care.offered = null;
  await show(page, async (hand) => {
    await hand.press('[data-do="care.closeSheet"].primary', "Done");
    care.closeSheet();
    await hand.point(cardOf(visit.id), "Here is your visit");
  });
  if (!handOf(page).stopped) care.closeSheet();
  return { sent, visit };
}

/** Books the visit, or asks the provider for it, after the visitor's yes. */
export async function bookCare(page, args) {
  const plan = planned(page, "book_care", args);
  if (!plan.ok) return plan;
  const { care } = page;
  const { provider } = plan;
  const { sent, visit } = await confirm(page, plan, provider.instant ? "Confirm booking" : "Send the request");
  if (!sent.ok) return sent;
  const waits = visit.status === "requested";
  const leave = care.when(care.leaveBy(visit));
  return {
    ok: true, status: VISIT[visit.status], provider: provider.name, visit_time: care.when(visit.slotStart), leave_home_by: leave, ...(waits && { answer_by: care.when(visit.answerBy) }),
    say_this: waits
      ? `I sent your request to ${provider.name} for ${spoken(care, visit.slotStart)}. It is not booked until they accept. They answer by ${care.when(visit.answerBy)}, and you can see it under My visits.`
      : `Your visit at ${provider.name} is booked and confirmed for ${spoken(care, visit.slotStart)}. Leave by ${leave}. You can see it under My visits.`,
  };
}

/** Moves the visit to the new time, after the visitor's yes. The old time stays until the server saved the new one. */
export async function moveCare(page, args) {
  const plan = planned(page, "move_care", args);
  if (!plan.ok) return plan;
  const { care } = page;
  const before = care.when(plan.visit.slotStart);
  const { sent, visit } = await confirm(page, plan, "Save the new time");
  if (!sent.ok) return sent;
  const name = care.network.providerName(visit);
  const leave = care.when(care.leaveBy(visit));
  return {
    ok: true, status: VISIT[visit.status], provider: name, old_time: before, visit_time: care.when(visit.slotStart), leave_home_by: leave,
    say_this: visit.status === "requested"
      ? `I sent the new time, ${spoken(care, visit.slotStart)}, to ${name}. It is not booked until they accept. You can see it under My visits.`
      : `Your visit at ${name} is moved to ${spoken(care, visit.slotStart)}. Leave by ${leave}. You can see it under My visits.`,
  };
}

/* ---- Answers that need no model ---- */
/** The day and the time of one free slot, as a call to an action names them. */
const slotArgs = (care, at) => ({ day: new Date(dayNumber(at, care.zone) * 86_400_000).toISOString().slice(0, 10), time: care.clock(at) });
const bookCall = (care, { id, at, service }) => ({ name: "website_book_care", args: { provider: care.network.provider(id).name, department: service, ...slotArgs(care, at) } });
const timeCall = (care, { move, id, service }, at) => {
  if (!move) return bookCall(care, { id, at, service });
  const visit = care.network.booking(move);
  return { name: "website_move_care", args: { visit: `${care.network.providerName(visit)} ${care.when(visit.slotStart)}`, ...slotArgs(care, at) } };
};
const timesCall = (care, { id, service }) => ({ name: "website_find_times", args: { provider: care.network.provider(id).name, department: service, only_this: true } });

/** The buttons under the last answer, once: [{ title, subtitle, value }]. A press books only after the usual question. */
export function choices(care) {
  const last = care.offered;
  if (!last?.fresh) return [];
  last.fresh = false;
  const value = (call) => JSON.stringify(call);
  if (last.kind === "times") return last.times.map((at) => ({ title: care.when(at), value: value(timeCall(care, last, at)) }));
  return [
    ...[last, ...last.others].map((item, i) => ({ title: `${i ? "Or book" : "Book"} ${care.network.provider(item.id).name}`, subtitle: care.when(item.at), value: value(bookCall(care, { ...item, service: last.service })) })),
    { title: "Show other times", subtitle: care.network.provider(last.id).name, value: value(timesCall(care, last)) },
  ];
}

// Words that say "go on" and nothing else. One other word, and a model reads the message.
const YES = "yes|yeah|yep|yup|ok|okay|sure|confirm|proceed|book|reserve|go|haan|हाँ|हां|हा|हो|होय|जी|बुक|ठीक";
const FILL = "please|it|that|this|one|the|a|my|for|me|us|at|on|and|now|do|so|ahead|with|visit|appointment|slot|time|thanks|thank|you|then|just|i|want|would|like|to|take|ll|can|kar|do|karo|करो|करा|कर|दो|दीजिए|द्या|है|आहे|कृपया|प्लीज|मेरे|माझ्या|लिए|साठी";
const SOONEST = "soonest|earliest|first";
const NEAREST = "nearest|closest";
const only = (words, ...lists) => { const known = new Set(lists.join("|").split("|")); return words.every((word) => known.has(word)); };
/** Only the visitor can cancel, with the button. A model once said that it had done it. */
const CANCEL = /^(?:please |kindly |can you |could you |i (?:want|need|would like) to |i['’]d like to )*cancel (?:my|the|this|that|our) (?:\w+[ -]){0,3}(?:booking|appointment|visit|slot)\b/i;
const NO = /^(?:no|nope|not now|no thanks?|no thank you|cancel that|never ?mind|नहीं|नको|नाही)$/;

/**
 * The next step for a plain answer to the last suggestion, such as "yes", "book it", "the nearest
 * one", "16:30" or a provider's name: { name, args } or { say }. null when a model has to read it.
 */
export function plainAnswer(page, text) {
  const { care } = page;
  if (CANCEL.test(text)) return { say: "I cannot cancel a visit from this chat, so nothing has changed. Open My visits and press Cancel beside the visit. If you want another time instead, tell me which day suits you." };
  const last = care.offered;
  if (!last || last.old) return null;
  last.old = true; // "Yes" two questions later is an answer to something else.
  const said = text.toLowerCase().replace(/[’']/g, " ").replace(/\s+/g, " ").trim();
  const bare = said.replace(/[.,!?।]+(?=\s|$)/g, "").trim();
  if (NO.test(bare)) {
    care.offered = null;
    return { say: `All right, nothing was ${last.move ? "changed" : "booked"}. Tell me if you want another day, time or place.` };
  }
  if (/\bthank/.test(bare) && !/\b(?:yes|book|confirm)\b/.test(bare)) return null; // "OK, thanks" may be a goodbye.
  const has = (words, list) => words.some((word) => list.split("|").includes(word));
  if (last.kind === "times") {
    const [clock, ...more] = bare.match(/\b\d{1,2}[:.]\d{2}(?:\s*[ap]\.?m\b\.?)?|\b\d{1,2}\s*[ap]\.?m\b\.?/g) ?? [];
    const words = bare.replace(clock ?? "", " ").split(" ").filter(Boolean);
    if (more.length || !only(words, YES, FILL, SOONEST, "today|tomorrow|move|change")) return null;
    const day = words.includes("today") ? 0 : words.includes("tomorrow") ? 1 : null;
    const minute = clock ? clockMeant(clock.replace(/\s+/g, "")) : null;
    const fits = last.times.filter((at) => (day === null || dayNumber(at, care.zone) === dayNumber(care.now, care.zone) + day) && (minute === null || minuteOfDay(at, care.zone) === minute));
    if (clock ? fits.length === 1 : has(words, SOONEST) && fits.length) return timeCall(care, last, fits[0]);
    return null;
  }
  const nameOf = ({ id }) => (care.network.provider(id)?.name ?? "?").toLowerCase().replaceAll(".", "");
  const named = [last, ...last.others].find((item) => bare.includes(nameOf(item)));
  const words = (named ? bare.replace(nameOf(named), " ") : bare).split(" ").filter(Boolean);
  if (!only(words, YES, FILL, SOONEST, NEAREST) || !(named || has(words, YES) || has(words, SOONEST) || has(words, NEAREST))) return null;
  if (named) return bookCall(care, { ...named, service: last.service });
  if (has(words, NEAREST) || has(words, SOONEST)) {
    const { matches } = care.search(last.service);
    const item = has(words, NEAREST) ? nearestOf(matches) : matches[0];
    return item ? bookCall(care, { id: item.provider.id, at: item.slotStart, service: last.service }) : null;
  }
  return bookCall(care, { ...last });
}
