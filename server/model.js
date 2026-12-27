// The assistant's AI model, paid for by the website. The key stays on this server: the
// page only ever calls this site's own /api address, and never sees a key.
//
//   MODEL_KEY    the key (required, secret). Today it is ours. Later, put the clinic's here.
//   MODEL_URL    an OpenAI-compatible address (default: hosted Otari)
//   MODEL_NAME   the model to use (default: alibaba/qwen3.8-flash)
//
// /api is public, so this file limits every request. The counts are kept in memory for each
// running copy of the function, so they slow abuse down but are not a hard cap. The hard cap
// is the spending limit on the key, which you set at the AI provider.
const MAX_BODY = 200_000;
const MAX_ANSWER = 4000; // Some models think first, and that counts too.
const DAY = 86_400_000;
const LIMITS = { visitor: 250, everyone: 3000 }; // Model calls in a day. One question takes about eight.
// Everything else in a request is dropped, so nobody can ask for something costly.
const KEEP = ["messages", "tools", "tool_choice", "temperature"];
const BY_HAND = "You can still find and book a clinic with the buttons on this page.";

const plain = (text, status) => new Response(text, {
  status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
});
const setup = (env) => ({
  key: env.MODEL_KEY,
  url: (env.MODEL_URL || "https://api.otari.ai/api/v1").replace(/\/$/, ""),
  model: env.MODEL_NAME || "alibaba/qwen3.8-flash",
});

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

/** Only this site's own pages may use the key. */
function fromThisSite(request) {
  try {
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    return new URL(request.headers.get("origin")).host === host;
  } catch {
    return false;
  }
}

/** GET /api/models: says whether the assistant can answer. The page asks this first. */
export function models(_request, env = process.env) {
  const { key, model } = setup(env);
  if (!key) return plain("The assistant is not switched on.", 503);
  return Response.json({ object: "list", data: [{ id: model, object: "model" }] }, { headers: { "Cache-Control": "no-store" } });
}

/** POST /api/chat/completions: passes one model request on with the site's key. */
export async function chat(request, env = process.env, now = Date.now()) {
  const { key, url, model } = setup(env);
  if (!key) return plain(`The assistant is not switched on. ${BY_HAND}`, 503);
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
  body.model = model;
  body.stream = true;
  body[new URL(url).host === "api.openai.com" ? "max_completion_tokens" : "max_tokens"] = MAX_ANSWER;
  let answer;
  try {
    answer = await fetch(`${url}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(60_000)]),
    });
  } catch {
    return plain(`The assistant did not answer. Please try again in a moment. ${BY_HAND}`, 502);
  }
  if (!answer.ok) {
    // For our own log. The provider's words may describe the account, so the page never gets them.
    console.error(`The AI provider answered ${answer.status}`, (await answer.text()).slice(0, 500));
    return plain(`The assistant cannot answer right now. ${BY_HAND}`, 502);
  }
  return new Response(answer.body, {
    headers: { "Content-Type": answer.headers.get("content-type") ?? "text/event-stream", "Cache-Control": "no-store" },
  });
}
