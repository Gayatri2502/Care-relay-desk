/**
 * Less thinking before each answer, for the models that can switch it down. The agents only choose
 * a function or say a result in other words, so this is quicker, costs less, and keeps a free
 * plan's tokens. The site's server and the visitor's own key both use it.
 */
export function thinking(address, model) {
  const { host } = new URL(address);
  if (host === "api.groq.com") {
    if (model.startsWith("openai/gpt-oss")) return { reasoning_effort: "low", include_reasoning: false };
    return model.startsWith("qwen/") ? { reasoning_effort: "none" } : {};
  }
  // These think at "medium" when nothing is said, and the newest refuse tools unless it is "none".
  if (host === "api.openai.com" && /^gpt-5\.[56](?!-pro)/.test(model)) return { reasoning_effort: "none" };
  return {};
}
