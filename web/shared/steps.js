/**
 * For developers and judges (?inspect=1): every step of the agents as one short line. The spec asks
 * for it in 5, "Observable execution": the router, the contacted sites, the agent and tool calls,
 * the visitor's answers, the errors and the receipts. It names no key, no argument and no answer.
 */
const NAMES = {
  run: "Message", compile: "Reads this site's network", agent: "Agent", model_call: "Model call", tool: "Tool", tool_call: "Tool", remote_fetch: "Reads another site's network", remote_call: "Runs another site's network here",
  consent: "Visitor's answer", composition_limit: "Stopped at a limit", composition_skip: "Skipped", mcp_call: "MCP call", rest_call: "Web call", link: "Link",
};
const FIELDS = ["agent", "tool", "name", "network", "model", "router", "baseUrl", "peerOrigin", "decision", "reason", "action", "destination", "effect", "status", "requestId", "error"];

/** One line for one event of the runtime, or "" for an event that says nothing new. */
export function stepText(event) {
  const failed = event.phase === "end" && event.status === "error";
  if (!NAMES[event.kind] || !(event.phase === "start" || event.phase === "note" || failed)) return "";
  const facts = FIELDS.filter((name) => !(name === "status" && !failed)).map((name) => event[name]).filter((value) => typeof value === "string" && value);
  return `${NAMES[event.kind]}${failed ? " failed" : ""}: ${[...new Set(facts)].join(", ").slice(0, 300) || "started"}`;
}

/** Shows the list under the chat. Returns say(text), for steps that only the page knows. */
export function showSteps(engine, app) {
  const box = document.createElement("details");
  box.className = "assistant-steps";
  box.innerHTML = '<summary>Every step</summary><ol class="small num"></ol>';
  app.append(box);
  const say = (text) => {
    if (!text) return;
    const line = document.createElement("li");
    line.textContent = text;
    box.lastElementChild.append(line);
  };
  say(`Model router: ${engine.top?.llm?.baseUrl || "none"}${engine.publisherFundedLLM ? ", paid for by this site" : ", with your own key"}`);
  engine.trace.addEventListener("event", ({ detail }) => say(stepText(detail)));
  return say;
}
