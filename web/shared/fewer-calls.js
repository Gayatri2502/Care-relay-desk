/**
 * Asks the AI model only when something has to be understood or put in other words.
 *
 * An agent usually asks its model again after each tool: once to choose the tool, once to choose
 * the next one, and once to repeat the result. Here the site's own code already knows the second
 * and the third answer, so it gives them in the model's place:
 *
 *   - a result that has "say_this" is the finished answer for the visitor, when the model said in its
 *     call that the visitor asked only this ("only_this")
 *   - a specialist's answer to the front agent is passed on as it is
 *   - a step that must come first, such as signing in, is taken, and then the step that was asked for
 *   - a plain "yes" or "the nearest one" after a suggestion is understood by the page
 *
 * After a "no" the model is asked again, so it knows that nothing happened. The page's own words are
 * shown in the end (see grounding.js).
 *
 * This runs around the official runtime: its agents, tools, limits and questions to the visitor
 * stay the same, and each step above goes through them like a step that a model chose. When the
 * visitor does not write in English, or asks for something more, the model writes the answer.
 *
 * Options, all optional:
 *   start      (text, interaction) => { name, args } | { say } | null, for a new message
 *   first      (name, args, offered) => { name, args } | null: what must happen before this call
 *   instead    (name, args) => { name, args } | null: the right function, when a model chose a similar one
 *   also       (name, args, offered) => [{ name, args }]: calls that go out together with this one
 *   finished   () => words when the visitor stopped the assistant
 *   refused    () => the words for the visitor after the site's own check said no
 *   goesOn     (agent, text) => true when the front agent must read this specialist's answer
 *   passOn     (name) => true when another specialist or site already gave a specialist its finished answer
 *   unfinished (name, offered, request) => true when the agent still has to act on this result, such as
 *              booking one of the times in it. "request" is what the agent was asked to do
 *   step       (text) => nothing: one line for developers
 */
const NOT_LATIN = /[^\p{Script=Latin}\P{L}]/u;
/** Hindi and Marathi in Latin letters. Two such words are enough. */
const HINGLISH = /\b(?:mujhe|mera|meri|mere|hai|hain|kya|kaun|kahan|kab|nahi|nahin|chahiye|dard|bukhar|bachcha|bacche|dikhana|karna|karo|kijiye|sakta|sakte|majha|majhi|mala|aahe|ahe|kuthe|kon|pahije|dukhat|dukhte|kadhi|sathi)\b/gi;
const inEnglish = (text) => !NOT_LATIN.test(text) && (text.match(HINGLISH) ?? []).length < 2;

/** The language, said by its name: small models mix up Hindi and Marathi, which share their letters. */
const languageOf = (text) => {
  if (!NOT_LATIN.test(text)) return "Hindi, in Latin letters";
  if (!/\p{Script=Devanagari}/u.test(text)) return "the language of the visitor's last message";
  return /ळ|आहे|मला|माझ|तुम्ह|नाही|होय|पाहिजे|हवं|हवा|हवी|कोण(?:\s|$)|करा(?:\s|$|[.!?।])/u.test(text) ? "Marathi" : "Hindi";
};

/** Words that belong between agents and never in front of a visitor. */
const INSIDE = /website_|\w_(?:finder|desk|slots|guide)\b|\bthe (?:visitor|guide)\b|^(?:Skipped|Error)\b/i;
const MOST = 6; // Steps that the site may take by itself for one message. The rest is the model's.

const parsed = (text) => { try { return JSON.parse(text); } catch { return null; } };

export function fewerCalls(engine, { start = () => null, first = () => null, instead = () => null, also = () => [], finished = () => "", refused = () => "", goesOn = () => false, passOn = () => false, unfinished = () => false, step = () => {} } = {}) {
  let asked = { text: "", interaction: null };
  const later = new Map(); // For each agent, by its instructions: the call that waits for another step.
  const agentOf = (messages) => messages[0].content;
  const taken = new Set(); // Steps that already came first in this message.
  let own = 0; // Steps for this message that needed no model,
  let calls = 0; // and those that did.

  const say = (content) => ({ content, toolCalls: [] });
  const take = ({ name, args }) => ({ content: "", toolCalls: [{ id: `site_${own}_${name}`.slice(0, 40), type: "function", function: { name, arguments: JSON.stringify(args) } }] });

  /** The call, or what must happen before it. */
  const withFirst = (call, offered, agent) => {
    const before = first(call.name, call.args, offered);
    // Once for each message: a step that did not help the first time will not help the second time.
    if (!before || !offered.includes(before.name) || taken.has(before.name)) return take(call);
    taken.add(before.name);
    later.set(agent, { ...call, before: before.name });
    return take(before);
  };

  /** The next step or the answer, when it is already clear. */
  const known = (messages, offered, isFront) => {
    const last = messages.at(-1);
    if (own >= MOST) return null;
    if (last.role === "user") {
      if (!isFront || messages.at(-2)?.role === "tool") return null; // Words that the visitor added while the agents work.
      const next = start(asked.text, asked.interaction);
      if (next?.say) return inEnglish(asked.text) ? say(next.say) : null;
      return next && offered.includes(next.name) ? withFirst(next, offered, agentOf(messages)) : null;
    }
    if (last.role !== "tool") return null;
    if (finished()) return say(finished());
    const { tool_calls: made = [] } = messages.findLast((item) => item.role === "assistant" && item.tool_calls) ?? {};
    if (made.length !== 1) return null; // Several results at once are for the model to put together.
    const { name } = made[0].function;
    const result = parsed(last.content);
    const next = later.get(agentOf(messages));
    if (next?.before === name) {
      later.delete(agentOf(messages));
      const failed = /^Error from tool/.test(last.content) || (result?.status !== undefined && !(result.status === "succeeded" && result.result?.ok));
      if (!failed) return withFirst(next, offered, agentOf(messages));
    }
    if (!inEnglish(asked.text)) return null;
    if (result?.cruse === 1) return (isFront || passOn(name)) && result.text && !result.presentation && !INSIDE.test(result.text) && !goesOn(name, asked.text) ? say(result.text) : null;
    if (result?.status === "succeeded") {
      const args = parsed(made[0].function.arguments) ?? {};
      const { say_this: words, also_possible: more } = result.result ?? {};
      return words && args.only_this !== false && !unfinished(name, offered, messages.findLast((item) => item.role === "user")?.content ?? "") ? say([words, more].filter(Boolean).join(" ")) : null;
    }
    const words = /^Error from tool/.test(last.content) ? refused() : "";
    return words ? say(words) : null;
  };

  const watch = (client, isTop) => {
    const chat = client.chat.bind(client);
    client.chat = async (request) => {
      const { messages, tools = [], onContentDelta } = request;
      const offered = tools.map((tool) => tool.function.name);
      const ready = known(messages, offered, isTop && Boolean(onContentDelta));
      if (ready) {
        own += 1;
        step(ready.content ? "Answered from the site's own result, with no AI call" : `Next step without an AI call: ${ready.toolCalls[0].function.name}`);
        if (ready.content) onContentDelta?.(ready.content);
        return { ...ready, finishReason: ready.content ? "stop" : "tool_calls", usage: null, model: null };
      }
      calls += 1;
      const last = messages.at(-1);
      const foreign = isTop && last.role === "tool" && !inEnglish(asked.text);
      const answer = await chat(foreign ? { ...request, messages: [...messages.slice(0, -1), { ...last, content: `${last.content}\n\nReply to the visitor in ${languageOf(asked.text)}.` }] } : request);
      if (answer.toolCalls.length !== 1) return answer;
      const [{ id, function: { name, arguments: given } }] = answer.toolCalls;
      const args = parsed(given || "{}");
      const agent = agentOf(messages);
      if (!args) return answer;
      const other = instead(name, args);
      const next = withFirst(other && offered.includes(other.name) ? other : { name, args }, offered, agent);
      const more = later.has(agent) || other ? [] : also(name, args, offered).filter((call) => offered.includes(call.name));
      if (more.length) return { ...answer, toolCalls: [...answer.toolCalls, ...more.map((call, i) => ({ ...take(call).toolCalls[0], id: `${id}_${i + 2}` }))] };
      if (!later.has(agent) && !other) return answer;
      return { ...answer, toolCalls: [{ ...next.toolCalls[0], id }] };
    };
  };
  watch(engine.top.llm, true);
  const compile = engine._compile.bind(engine);
  engine._compile = async (...given) => {
    const compiled = await compile(...given);
    if (compiled.llm) watch(compiled.llm, false);
    return compiled;
  };

  const runTurn = engine.runTurn.bind(engine);
  engine.runTurn = async (text, options = {}) => {
    asked = { text, interaction: options.interaction ?? null };
    later.clear();
    taken.clear();
    own = 0;
    calls = 0;
    // Old messages are sent again with every call. Five questions and answers are enough to follow a chat.
    if (engine.history.length > 10) engine.history = engine.history.slice(-10);
    try {
      return await runTurn(text, options);
    } finally {
      step(`AI calls for this message: ${calls}`);
    }
  };
}
