// Tries the assistant's AI key before it goes into Vercel. It asks each model one small question
// that needs a function call, and says what the free plan has left.
//
//   npm run check-ai        asks for the key, and does not show or save it
import { createInterface } from "node:readline";
import { chat, models } from "../server/model.js";

async function askForKey() {
  const input = createInterface({ input: process.stdin, output: process.stdout });
  input._writeToOutput = (text) => { if (text.includes("Key:")) process.stdout.write("Key: "); }; // Typing stays hidden.
  const key = await new Promise((resolve) => input.question("Key:", resolve));
  input.close();
  console.log();
  return key.trim();
}

const env = { ...process.env };
if (!env.MODEL_KEY && !env.GROQ_KEY && !env.SPARE_KEY) env.MODEL_KEY = await askForKey();
if (models(null, env).status !== 200) {
  console.error("No key was given.");
  process.exit(1);
}
const main = (await models(null, { ...env, SPARE_KEY: "" }).json?.().catch(() => null))?.data ?? [];
const spare = env.SPARE_KEY ? (await models(null, { ...env, MODEL_KEY: "", GROQ_KEY: "" }).json()).data : [];
const tools = [{ type: "function", function: { name: "find_slots", description: "Finds open times.", parameters: { type: "object", properties: { service: { type: "string", enum: ["urgent_exam"] } }, required: ["service"] } } }];
let failed = 0;
for (const [list, only] of [[main, { SPARE_KEY: "" }], [spare, { MODEL_KEY: "", GROQ_KEY: "" }]]) {
  for (const { id } of list) {
    const request = new Request("https://check.test/api/chat/completions", {
      method: "POST", headers: { host: "check.test", origin: "https://check.test" },
      body: JSON.stringify({ messages: [{ role: "user", content: "Use the function to find open times for an urgent exam." }], tools }),
    });
    const answer = await chat(request, { ...env, ...only, [only.MODEL_KEY === "" ? "SPARE_NAME" : "MODEL_NAME"]: id });
    const good = answer.ok && (await answer.text()).includes("find_slots");
    failed += !good;
    console.log(`${good ? "Works" : "Does not work"}: ${id}`);
  }
}
console.log(failed ? "The line above each problem says what the provider answered." : "The key is ready. Paste it into Vercel as MODEL_KEY, in both projects.");
process.exit(failed ? 1 : 0);
