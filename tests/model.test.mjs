// The key that the site pays with: it never reaches the page, and it cannot be misused.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { createServer } from "node:http";
import test, { after, before } from "node:test";
import { chat, models } from "../server/model.js";
import { json, read } from "./helpers.mjs";

const KEY = "site-secret-key";
const seen = [];
let provider;
let env;
before(async () => {
  provider = createServer(async (request, response) => {
    let text = "";
    for await (const part of request) text += part;
    seen.push({ key: request.headers.authorization, body: JSON.parse(text) });
    const { model } = JSON.parse(text);
    if (text.includes("break")) return response.writeHead(401).end(`bad key ${KEY}`);
    if (model.startsWith("full")) return response.writeHead(429, { "Retry-After": model.split("-")[1] }).end("limit");
    if (model === "odd") return response.writeHead(400).end("tool_use_failed");
    response.writeHead(200, { "Content-Type": "text/event-stream" }).end('data: {"choices":[{"delta":{"content":"Hello"}}]}\n\ndata: [DONE]\n\n');
  });
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  env = { MODEL_KEY: KEY, MODEL_URL: `http://127.0.0.1:${provider.address().port}/v1`, MODEL_NAME: "our/model" };
});
after(() => provider.close());

const messages = [{ role: "user", content: "Hi" }];
const ask = (body, headers = {}, more = {}) => chat(new Request("https://care.test/api/chat/completions", {
  method: "POST", headers: { host: "care.test", origin: "https://care.test", ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
}), more.env ?? env, more.now);

test("it adds the key and our model, and drops everything else", async () => {
  const answer = await ask({ model: "costly/model", messages, n: 9, plugins: ["web"], max_tokens: 99999 }, { authorization: "Bearer other" });
  assert.match(await answer.text(), /Hello/);
  assert.deepEqual(seen.at(-1), { key: `Bearer ${KEY}`, body: { messages, model: "our/model", stream: true, max_tokens: 1000 } });
});

test("other websites, wrong input and long input never reach the provider", async () => {
  const calls = seen.length;
  assert.equal((await ask({ messages }, { origin: "https://other.test" })).status, 403);
  assert.equal((await ask("[1]")).status, 400);
  assert.equal((await ask({ messages, tools: [{ type: "web_search" }] })).status, 400);
  assert.equal((await ask("x".repeat(200_001))).status, 413);
  assert.equal(seen.length, calls);
});

test("one visitor cannot use up the day", async () => {
  const from = { "x-real-ip": "203.0.113.7" };
  const now = Date.now();
  for (let i = 0; i < 150; i++) assert.equal((await ask({ messages }, from, { now })).status, 200);
  const stopped = await ask({ messages }, from, { now });
  assert.equal(stopped.status, 429);
  assert.match(await stopped.text(), /find and book a clinic with the buttons/);
  assert.equal((await ask({ messages }, { "x-real-ip": "203.0.113.8" }, { now })).status, 200);
  assert.equal((await ask({ messages }, from, { now: now + 90_000_000 })).status, 200, "a new day");
});

test("with no key, or a key that fails, the page gets a kind message and no secret", async (t) => {
  t.mock.method(console, "error", () => {});
  assert.equal(models(null, {}).status, 503);
  assert.equal(models(null, env).status, 200);
  assert.equal((await ask({ messages }, {}, { env: {} })).status, 503);
  const refused = await ask({ messages: [{ role: "user", content: "break" }] });
  assert.equal(refused.status, 502);
  assert.ok(!(await refused.text()).includes(KEY));
});

test("both sites pay for the model, and no published file names a key", () => {
  for (const site of ["care", "clinic"]) {
    const router = json(`web/${site}/agent-manifest.json`).llm_router;
    assert.equal(router.base_url, "/api");
    assert.equal(router.publisher_funded, true);
  }
  for (const name of readdirSync(new URL("../web/", import.meta.url), { recursive: true })) {
    if (/\.(js|json|html|hocon)$/.test(name)) assert.ok(!read(`web/${name.replaceAll("\\", "/")}`).match(/MODEL_KEY|GROQ_KEY/), name);
  }
});

const last = (count) => seen.slice(-count).map(({ body }) => body.model);

test("when one free model is at its limit, the next one answers in the same request", async (t) => {
  t.mock.method(console, "error", () => {});
  const more = { env: { ...env, MODEL_NAME: "full-60, odd, our/model" } };
  assert.match(await (await ask({ messages }, {}, more)).text(), /Hello/);
  assert.deepEqual(last(3), ["full-60", "odd", "our/model"]);
  const calls = seen.length;
  await ask({ messages }, {}, more);
  assert.deepEqual(last(seen.length - calls), ["odd", "our/model"], "a model at its limit is left alone until its time is up");
  await ask({ messages }, {}, { ...more, now: Date.now() + 61_000 });
  assert.equal(last(3)[0], "full-60");
});

test("a limit per minute in the middle of a booking: the next model gets the same conversation, with the results so far", async (t) => {
  t.mock.method(console, "error", () => {});
  const call = { id: "c1", type: "function", function: { name: "website_find_slots", arguments: "{}" } };
  const talk = [{ role: "system", content: "x" }, { role: "user", content: "Book it" }, { role: "assistant", content: "", tool_calls: [call] }, { role: "tool", tool_call_id: "c1", content: "{\"status\":\"succeeded\"}" }];
  const tools = [{ type: "function", function: { name: "website_book_slot", parameters: { type: "object" } } }];
  const answer = await ask({ messages: talk, tools }, {}, { env: { ...env, MODEL_NAME: "full-7.66, our/model" } });
  assert.equal(answer.status, 200);
  assert.deepEqual(last(2), ["full-7.66", "our/model"]);
  assert.deepEqual([seen.at(-1).body.messages, seen.at(-1).body.tools], [talk, tools]);
});

test("the spare key is used only when the first one cannot answer", async (t) => {
  t.mock.method(console, "error", () => {});
  const spare = { SPARE_KEY: "spare-key", SPARE_URL: env.MODEL_URL, SPARE_NAME: "spare/model" };
  await ask({ messages }, {}, { env: { ...env, ...spare } });
  assert.equal(seen.at(-1).key, `Bearer ${KEY}`);
  await ask({ messages }, {}, { env: { ...env, ...spare, MODEL_NAME: "full-90" } });
  assert.deepEqual([seen.at(-1).key, seen.at(-1).body.model], ["Bearer spare-key", "spare/model"]);
  assert.equal(models(null, spare).status, 200, "a spare key alone is enough");
});

test("when every model is at its limit, it waits once for a short time, and then says so", async (t) => {
  t.mock.method(console, "error", () => {});
  const started = Date.now();
  const short = await ask({ messages }, {}, { env: { ...env, MODEL_NAME: "full-1" } });
  assert.equal(short.status, 429);
  assert.match(await short.text(), /busy right now.*buttons on this page/);
  assert.ok(Date.now() - started >= 900 && last(2).join() === "full-1,full-1", "it tried again after one second");
  const day = await ask({ messages }, {}, { env: { ...env, MODEL_NAME: "full-9999" } });
  assert.equal(day.status, 429, "it does not wait for hours");
});

test("without any setting, only open models on a free plan are asked", async () => {
  const { data } = await models(null, { MODEL_KEY: "x" }).json();
  assert.deepEqual(data.map(({ id }) => id), ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"]);
});

test("the key may be saved as GROQ_KEY, and then only Groq gets it", async (t) => {
  const sent = [];
  t.mock.method(globalThis, "fetch", async (url, { headers }) => { sent.push([new URL(url).host, headers.Authorization]); return new Response(""); });
  const from = { "x-real-ip": "198.51.100.5" };
  await ask({ messages }, from, { env: { GROQ_KEY: "g", MODEL_URL: "https://other.test/v1" } });
  await ask({ messages }, from, { env: { GROQ_KEY: "g", MODEL_KEY: "m", MODEL_URL: "https://other.test/v1" } });
  assert.deepEqual(sent, [["api.groq.com", "Bearer g"], ["other.test", "Bearer m"]]);
});

test("on Groq the open models think less, and no other provider gets that setting", async (t) => {
  const sent = [];
  t.mock.method(globalThis, "fetch", async (url, { body }) => { sent.push([String(url), JSON.parse(body)]); return new Response("", { status: sent.length < 4 ? 500 : 200 }); });
  t.mock.method(console, "error", () => {});
  await ask({ messages }, { "x-real-ip": "198.51.100.4" }, { env: { MODEL_KEY: "a", SPARE_KEY: "b" } });
  assert.deepEqual(sent.map(([url, { model, reasoning_effort: effort, include_reasoning: shown }]) => [new URL(url).host, model, effort, shown]), [
    ["api.groq.com", "openai/gpt-oss-120b", "low", false], ["api.groq.com", "qwen/qwen3.8-27b", "none", undefined],
    ["api.groq.com", "openai/gpt-oss-20b", "low", false], ["api.otari.ai", "alibaba/qwen3.8-flash", undefined, undefined],
  ]);
});
