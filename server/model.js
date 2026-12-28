// The assistant's AI model. It is free, open source and hosted by somebody else: by default the
// free plan of Groq (console.groq.com, no payment card), with three open models. The key stays on
// this server: the page only ever calls this site's own /api address, and never sees a key.
//
//   MODEL_KEY    a Groq key (required, secret)
//   GROQ_KEY     the same key under another name, used when MODEL_KEY is empty. Only Groq ever gets it.
//   MODEL_URL    optional: another OpenAI-compatible address
//   MODEL_NAME   optional: the models to use, with commas between them
//   SPARE_KEY    optional: a second key, used only while the first one is at its limit.
//   SPARE_URL    Default: hosted Otari, for the contest's credit
//   SPARE_NAME   Default: alibaba/qwen3.8-flash
//
// A free plan allows only so much in a minute and in a day, for each model. So when one model is
// at its limit, the next one answers, in the same request.
//
// /api is public, so this file limits every request. The counts are kept in memory for each
// running copy of the function, so they slow abuse down but are not a hard cap. On the free plan
// nothing can be charged. For a spare key that costs money, set a spending limit at its provider.
import { fromThisSite, plain } from "./http.js";

const MAX_BODY = 200_000;
const MAX_ANSWER = 1500; // A free plan counts this too, even when the answer is short.
const DAY = 86_400_000;
const LIMITS = { visitor: 150, everyone: 3000 }; // Model calls in a day. One question takes about eight.
// Everything else in a request is dropped, so nobody can ask for something costly.
const KEEP = ["messages", "tools", "tool_choice", "temperature"];
const BY_HAND = "You can still find and book a clinic with the buttons on this page.";

const GROQ = "https://api.groq.com/openai/v1";
const OPEN_MODELS = "openai/gpt-oss-120b, qwen/qwen3.8-27b, openai/gpt-oss-20b"; // All with open weights.
const TIME = 55_000; // For one answer, with every model that was tried.
const REST = 20_000; // For a model that is at its limit and does not say for how long.

/** Every model that may answer, in order. */
function choices(env) {
  const list = (key, url, names) => (key ? names.split(",").map((name) => ({ key, url: url.replace(/\/$/, ""), model: name.trim() })).filter(({ model }) => model) : []);
  const main = env.MODEL_KEY
    ? list(env.MODEL_KEY, env.MODEL_URL || GROQ, env.MODEL_NAME || OPEN_MODELS)
    : list(env.GROQ_KEY, GROQ, env.MODEL_NAME || OPEN_MODELS);
  return [
    ...main,
    ...list(env.SPARE_KEY, env.SPARE_URL || "https://api.otari.ai/api/v1", env.SPARE_NAME || "alibaba/qwen3.8-flash"),
  ];
}

/** Less thinking before each answer: it is quicker, and it saves the free plan's tokens. */
function thinking({ url, model }) {
  if (new URL(url).host !== "api.groq.com") return {};
  if (model.startsWith("openai/gpt-oss")) return { reasoning_effort: "low", include_reasoning: false };
  return model.startsWith("qwen/") ? { reasoning_effort: "none" } : {};
}

const resting = new Map(); // "address model" -> when it may be asked again.
const nameOf = ({ url, model }) => `${url} ${model}`;

/** How long a provider asks us to wait: seconds, or a date. */
function waitFor(headers, now) {
  const said = headers.get("retry-after");
  const wait = Number(said) * 1000 || Date.parse(said) - now;
  return wait > 0 ? Math.min(wait, DAY) : REST;
}

const counts = new Map();
function overLimit(who, most, now) {
  const seen = counts.get(who);
  if (!seen || now - seen.since > DAY) {
    if (counts.size > 20_000) counts.clear();
    counts.set(who, { since: now, calls: 1 });
    return false;
  }
  seen.calls += 1;
  return seen.calls > most;
}

/** GET /api/models: says whether the assistant can answer. The page asks this first. */
export function models(_request, env = process.env) {
  const all = choices(env);
  if (!all.length) return plain("The assistant is not switched on.", 503);
  return Response.json({ object: "list", data: all.map(({ model }) => ({ id: model, object: "model" })) }, { headers: { "Cache-Control": "no-store" } });
}

/** Asks one model. Gives its answer, or null when the next model should try. */
async function askOne(choice, body, signal, now) {
  const { key, url, model } = choice;
  let answer;
  try {
    answer = await fetch(`${url}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ ...body, ...thinking(choice), model }),
      signal,
    });
  } catch {
    console.error(`${model} did not answer`);
    return null;
  }
  if (answer.ok) return answer;
  // For our own log. The provider's words may describe the account, so the page never gets them.
  console.error(`${model} answered ${answer.status}`, (await answer.text()).slice(0, 300));
  if (answer.status === 429) resting.set(nameOf(choice), now + waitFor(answer.headers, now));
  return null;
}

/** POST /api/chat/completions: passes one model request on with the site's key. */
export async function chat(request, env = process.env, now = Date.now()) {
  const all = choices(env);
  if (!all.length) return plain(`The assistant is not switched on. ${BY_HAND}`, 503);
  if (!fromThisSite(request)) return plain("Only this website can use this address.", 403);
  const text = await request.text();
  if (text.length > MAX_BODY) return plain("This chat has become too long. Please start a new one.", 413);
  let asked;
  try { asked = JSON.parse(text); } catch { /* checked below */ }
  const tools = asked?.tools ?? [];
  if (!Array.isArray(asked?.messages) || !Array.isArray(tools) || tools.some((tool) => tool?.type !== "function")) {
    return plain("This request is not in the expected format.", 400);
  }
  // Vercel sets x-real-ip itself, so a visitor cannot invent it there.
  const visitor = request.headers.get("x-real-ip") ?? "unknown";
  if (overLimit(`visitor ${visitor}`, LIMITS.visitor, now) || overLimit("everyone", LIMITS.everyone, now)) {
    return plain(`The assistant has answered a lot of questions today and needs a rest. ${BY_HAND}`, 429);
  }
  const body = Object.fromEntries(KEEP.filter((name) => name in asked).map((name) => [name, asked[name]]));
  body.stream = true;
  body.max_tokens = MAX_ANSWER;
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(TIME)]);
  const started = Date.now();
  const free = (choice) => (resting.get(nameOf(choice)) ?? 0) <= now + Date.now() - started;
  let answer = null;
  for (const choice of all) if (!answer && free(choice)) answer = await askOne(choice, body, signal, now);
  if (!answer) {
    // Every model is at its limit for this minute. If one is free again soon, wait for it once.
    const soonest = all.filter((choice) => resting.has(nameOf(choice))).sort((a, b) => resting.get(nameOf(a)) - resting.get(nameOf(b)))[0];
    const wait = soonest ? resting.get(nameOf(soonest)) - now - (Date.now() - started) : Infinity;
    if (wait < 25_000 && !signal.aborted) {
      await new Promise((resolve) => setTimeout(resolve, Math.max(wait, 0)));
      answer = await askOne(soonest, body, signal, now);
    }
    if (!answer) {
      return soonest ? plain(`The assistant is busy right now. Please try again in a minute. ${BY_HAND}`, 429)
        : plain(`The assistant cannot answer right now. ${BY_HAND}`, 502);
    }
  }
  return new Response(answer.body, {
    headers: { "Content-Type": answer.headers.get("content-type") ?? "text/event-stream", "Cache-Control": "no-store" },
  });
}
