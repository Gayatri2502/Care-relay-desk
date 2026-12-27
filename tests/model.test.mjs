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
    if (text.includes("break")) return response.writeHead(401).end(`bad key ${KEY}`);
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
  assert.deepEqual(seen.at(-1), { key: `Bearer ${KEY}`, body: { messages, model: "our/model", stream: true, max_tokens: 4000 } });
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
  for (let i = 0; i < 250; i++) assert.equal((await ask({ messages }, from, { now })).status, 200);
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
    if (/\.(js|json|html|hocon)$/.test(name)) assert.ok(!read(`web/${name.replaceAll("\\", "/")}`).includes("MODEL_KEY"), name);
  }
});
