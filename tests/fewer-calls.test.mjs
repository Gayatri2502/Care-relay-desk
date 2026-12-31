// The site's own code answers in the model's place when the next step is already clear.
import assert from "node:assert/strict";
import test from "node:test";
import { fewerCalls } from "../web/shared/fewer-calls.js";
import { thinking } from "../web/shared/thinking.js";

const tool = (name) => ({ type: "function", function: { name } });
const call = (name, args = {}) => ({ id: `c_${name}`, type: "function", function: { name, arguments: JSON.stringify(args) } });
const good = (result) => JSON.stringify({ status: "succeeded", result: { ok: true, ...result } });

/** A small runtime loop: one agent, a model that plays its script, and tools that give their results. */
function setUp({ model = [], tools = {}, history = [], ...options }) {
  const asked = [];
  const ran = [];
  const script = [...model];
  const client = { chat: async ({ messages }) => {
    asked.push(messages);
    const step = script.shift();
    if (step === undefined) throw new Error("the model was asked once too often");
    return typeof step === "string" ? { content: step, toolCalls: [] } : { content: "", toolCalls: [].concat(step) };
  } };
  const engine = {
    history, top: { llm: client }, _compile: async () => ({}),
    runTurn: async (text) => {
      const messages = [{ role: "system", content: "x" }, ...engine.history, { role: "user", content: text }];
      for (let i = 0; i < 12; i++) {
        const { content, toolCalls } = await client.chat({ messages, tools: Object.keys(tools).map(tool), onContentDelta: () => {} });
        if (!toolCalls.length) return { text: content };
        messages.push({ role: "assistant", content, tool_calls: toolCalls });
        for (const { id, function: { name, arguments: given } } of toolCalls) {
          ran.push([name, JSON.parse(given)]);
          const answer = tools[name];
          messages.push({ role: "tool", tool_call_id: id, content: typeof answer === "function" ? answer(JSON.parse(given)) : answer });
        }
      }
      throw new Error("no answer after 12 steps");
    },
  };
  fewerCalls(engine, options);
  return { engine, asked, ran };
}

test("a finished sentence from the site is the answer: one call for one question", async () => {
  const { engine, asked } = setUp({ model: [call("find", {})], tools: { find: good({ say_this: "Blue Kite can see you at 10:00." }) } });
  assert.equal((await engine.runTurn("who can see me?")).text, "Blue Kite can see you at 10:00.");
  assert.equal(asked.length, 1);
});

test("the model writes the answer for another language, for a second wish, and for several results", async () => {
  const tools = { find: good({ say_this: "Blue Kite can see you at 10:00." }), other: good({ say_this: "Two." }) };
  for (const [text, step] of [["मला ताप आहे", call("find")], ["हाँ, बुक करो", call("find")], ["mujhe bukhar hai, kaun dekh sakta hai", call("find")], ["who, and what does it cost?", call("find", { only_this: false })], ["both", [call("find"), call("other")]]]) {
    const { engine, asked } = setUp({ model: [step, "from the model"], tools });
    assert.equal((await engine.runTurn(text)).text, "from the model", text);
    assert.equal(asked.length, 2, text);
    const { content } = asked[1].at(-1);
    assert.equal(content.match(/Reply to the visitor in (.+)\./)?.[1], { "मला ताप आहे": "Marathi", "mujhe bukhar hai, kaun dekh sakta hai": "Hindi, in Latin letters", "हाँ, बुक करो": "Hindi" }[text], text);
  }
});

test("a result that is only the first half of a booking goes back to the model", async () => {
  const { engine, asked, ran } = setUp({
    model: [call("list"), call("book")], tools: { list: good({ say_this: "10:00 is free." }), book: good({ say_this: "Booked." }) },
    unfinished: (name, offered, request) => name === "list" && offered.includes("book") && /book/.test(request),
  });
  assert.equal((await engine.runTurn("book one")).text, "Booked.");
  assert.deepEqual([ran.length, asked.length], [2, 2]);
});

test("a similar function that a model chose is put right", async () => {
  const { engine, ran } = setUp({ model: [call("book", { provider: "Clinic B" }), "Done."], tools: { book: good({}), desk: "Booked." }, instead: (name, { provider }) => (name === "book" && provider === "Clinic B" ? { name: "desk", args: { request: "Book Clinic B." } } : null) });
  await engine.runTurn("book that one");
  assert.deepEqual(ran, [["desk", { request: "Book Clinic B." }]]);
});

test("a step that must come first is taken, and then the step that was asked for", async () => {
  let signedIn = false;
  const { engine, asked, ran } = setUp({
    model: [call("book", { provider: "nearest" })],
    tools: { sign: () => { signedIn = true; return good({}); }, book: () => good({ say_this: signedIn ? "Booked." : "Not signed in." }) },
    first: (name) => (name === "book" && !signedIn ? { name: "sign", args: {} } : null),
  });
  assert.equal((await engine.runTurn("book the nearest")).text, "Booked.");
  assert.deepEqual(ran, [["sign", {}], ["book", { provider: "nearest" }]]);
  assert.equal(asked.length, 1);
});

test("after a no to the first step nothing else runs, and the model hears of it", async () => {
  const { engine, asked, ran } = setUp({
    model: [call("book"), "All right."], tools: { sign: JSON.stringify({ status: "cancelled" }), book: good({ say_this: "Booked." }) },
    first: (name) => (name === "book" ? { name: "sign", args: {} } : null),
  });
  assert.equal((await engine.runTurn("book it")).text, "All right.");
  assert.deepEqual([ran.length, asked.length], [1, 2]);
});

test("a plain yes needs no model, and a first step that never helps cannot go round for ever", async () => {
  const yes = setUp({ tools: { book: good({ say_this: "Booked." }) }, start: () => ({ name: "book", args: {} }) });
  assert.equal((await yes.engine.runTurn("yes")).text, "Booked.");
  assert.equal(yes.asked.length, 0);
  const round = setUp({ model: [call("book"), "I could not do that."], tools: { sign: good({}), book: good({}) }, first: (name) => (name === "book" ? { name: "sign", args: {} } : null) });
  await round.engine.runTurn("book it").catch(() => {});
  assert.deepEqual(round.ran.map(([name]) => name), ["sign", "book"]);
});

test("the site's own refusal is said as it is, and an unknown failure goes to the model", async () => {
  const tools = { book: "Error from tool: Nothing was booked." };
  const known = setUp({ model: [call("book")], tools, refused: () => "Blue Kite has no free time then." });
  assert.equal((await known.engine.runTurn("book it")).text, "Blue Kite has no free time then.");
  const other = setUp({ model: [call("book"), "It did not work."], tools });
  assert.equal((await other.engine.runTurn("book it")).text, "It did not work.");
});

test("only the last five questions and answers are sent again", async () => {
  const history = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: String(i) }));
  const { engine, asked } = setUp({ model: ["Hi"], history });
  await engine.runTurn("hello");
  assert.equal(asked[0].length, 12);
  assert.equal(asked[0][1].content, "20");
});

test("less thinking, only for the models that have the switch", () => {
  assert.deepEqual(thinking("https://api.groq.com/openai/v1", "openai/gpt-oss-120b"), { reasoning_effort: "low", include_reasoning: false });
  assert.deepEqual(thinking("https://api.openai.com/v1", "gpt-5.5"), { reasoning_effort: "none" });
  for (const model of ["gpt-5.5-pro", "gpt-4.1", "o3"]) assert.deepEqual(thinking("https://api.openai.com/v1", model), {}, model);
  assert.deepEqual(thinking("https://openrouter.ai/api/v1", "openai/gpt-5.5"), {});
});

test("one question that the model wrote can go to several partners at once", async () => {
  const ask = { request: "What can you do for 8 patients?" };
  const { engine, ran, asked } = setUp({
    model: [call("centre_a", ask), "compared"], tools: { centre_a: "A", centre_b: "B" },
    also: (name, args, offered) => (name === "centre_a" ? offered.concat("not_there").filter((one) => one !== name).map((one) => ({ name: one, args })) : []),
  });
  assert.equal((await engine.runTurn("ask everyone")).text, "compared");
  assert.deepEqual(ran, [["centre_a", ask], ["centre_b", ask]]);
  const ids = asked[1].filter((item) => item.role === "tool").map((item) => item.tool_call_id);
  assert.equal(new Set(ids).size, 2);
});
