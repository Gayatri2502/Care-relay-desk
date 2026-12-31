/**
 * Holds back an answer that a model made up. An agent must look facts up with the site's actions, but
 * a weak model sometimes skips that and invents a hospital with a phone number. No instruction can
 * rule that out, so this check runs on every answer before the visitor sees it.
 *
 *   - a phone number must be in a result, on the page or in the visitor's own words
 *   - when nothing was looked up for this message, the same goes for each time, distance, price and
 *     name of a hospital or clinic
 *   - "I have passed it on" needs an action for this message
 *   - "it has been booked", "I have cancelled it" and the like need a result that says so
 */
const plain = (text) => String(text).replace(/[०-९]/g, (digit) => digit.charCodeAt(0) - 0x966).replaceAll(",", "");
const DATE = /\b(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/. ]\d{1,2}[-/. ]\d{4})\b/g;
const PHONE = /\+?\d[\d ()-]{5,}\d/g;
const TIME = /\b(\d{1,2}):(\d{2})(?!\d)(?:\s*([ap])\.?m\b)?/gi;
const NUMBER = [/(\d+(?:\.\d+)?)\s*(?:km\b|kilomet|miles?\b|किमी|कि\.मी|किलोमीटर)/gi, /(?:₹|\bRs\.?|\bINR)\s*(\d+)/gi];
const NAME = /^[\s*•\d.)-]*((?:[A-Z][\w.'’]*\s+)+(?:Hospital|Clinic|Cent(?:re|er)))\b/gm;

const DONE = /\b(?:(?:has|have) (?:now |just |already )?been|(?:is|are) now|I(?:['’]ve| have| just)?(?: now| just| already)?|successfully) (booked|cancell?ed|moved|rescheduled|changed|confirmed)\b/gi;
const PASSED_ON = /\b(?:I(?:['’]ve| have)(?: now| just| already)?|(?:has|have) (?:now |just |already )?been) (?:passed|sent|forwarded|requested|arranged|asked|informed|notified|told)\b/i;
const CANCELLED = /रद्द (?:कर|हो|के|झाल)\S* ?(?:दी|दिया|दिए|गई|गया|ली|ला|ले)?/u;
const SAME = { rescheduled: "moved|rescheduled|changed", moved: "moved|rescheduled|changed", changed: "moved|rescheduled|changed", confirmed: "confirmed|booked", booked: "confirmed|booked" };

/** The first fact in the answer that nothing supports, or "". */
export function madeUp(answer, known, lookedUp) {
  const text = plain(answer).replace(DATE, " ");
  const facts = plain(known);
  const digits = facts.replace(/\D/g, "");
  for (const [phone] of text.matchAll(PHONE)) {
    const number = phone.replace(/\D/g, "");
    // Seven digits in a row are enough: a distance or a list number may stand right beside a phone number.
    const parts = Array.from({ length: Math.max(0, number.length - 6) }, (_, i) => number.slice(i, i + 7));
    if (parts.length && !parts.some((part) => digits.includes(part))) return phone.trim();
  }
  const says = (words) => new RegExp(`\\b(?:${words})\\b`, "i").test(facts);
  for (const [claim, verb] of text.matchAll(DONE)) if (!says(SAME[verb.toLowerCase()] ?? "cancell?ed")) return claim;
  if (CANCELLED.test(text) && !says("cancell?ed") && !facts.includes("रद्द")) return CANCELLED.exec(text)[0];
  if (lookedUp) return "";
  if (PASSED_ON.test(text)) return PASSED_ON.exec(text)[0]; // Nothing ran, so nobody was told anything.
  const hasNumber = (value) => new RegExp(`(?<![\\d.])${value.replace(".", "\\.")}(?![\\d]|\\.\\d)`).test(facts);
  for (const [all, hour, minute, half] of text.matchAll(TIME)) {
    const hours = [Number(hour), ...(half ? [(Number(hour) % 12) + (half.toLowerCase() === "p" ? 12 : 0)] : [])];
    if (!hours.some((h) => facts.includes(`${h}:${minute}`) || facts.includes(`${String(h).padStart(2, "0")}:${minute}`))) return all;
  }
  for (const pattern of NUMBER) for (const [all, value] of text.matchAll(pattern)) if (!hasNumber(value)) return all;
  for (const [, name] of String(answer).matchAll(NAME)) if (!String(known).includes(name)) return name;
  return "";
}

/**
 * Checks each answer of a running engine. `instead` gives the words for the visitor, and `held` is
 * told what was made up. `refused` gives the page's own words when the visitor just said no to a
 * booking or a request, because a model may still claim that it was sent.
 */
export function keepToFacts(engine, { instead, onPage = () => "", held = () => {}, refused = () => "" }) {
  let known = "";
  let lookedUp = false;
  const { actions } = engine;
  const execute = actions.execute.bind(actions);
  actions.execute = async (...call) => {
    const receipts = await execute(...call);
    lookedUp = true;
    known += `\n${JSON.stringify(receipts ?? "")}`;
    return receipts;
  };
  const runTurn = engine.runTurn.bind(engine);
  engine.runTurn = async (message, ...more) => {
    lookedUp = false;
    refused(); // An earlier message may have failed before its answer.
    known += `\n${message}`;
    const result = await runTurn(message, ...more);
    const answer = `${result.text}\n${result.presentation ? JSON.stringify(result.presentation) : ""}`;
    const fact = madeUp(answer, `${known}\n${onPage()}`, lookedUp);
    const no = refused();
    if (!fact && !no) return result;
    if (fact) held(fact);
    result.text = no || instead();
    delete result.presentation;
    // The next answer must not build on it either.
    const last = engine.history.at(-1);
    if (last?.role === "assistant") last.content = result.text;
    return result;
  };
}
