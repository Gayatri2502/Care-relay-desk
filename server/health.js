/**
 * GET /api/health: which parts of this website are ready. For the team, not for visitors:
 * "npm run check-live" reads it and says what to do. It never says what a setting holds, and
 * never gives the reason of a failure, because that may describe the database.
 */
import { ask, databaseUrl, poolOf } from "./database.js";
import { models } from "./model.js";
import { Vault } from "./vault.js";

const KEEP = 20_000; // One question to the database in this time, however many people ask.
const WAIT = 9000; // A database that sleeps needs a moment.
let last = null;

function signIn(env) {
  if (!env.PATIENT_DATA_KEY) return "missing";
  try {
    const vault = new Vault(env.PATIENT_DATA_KEY);
    return vault.unlock(vault.lock({ ok: true }, "health"), "health")?.ok ? "ready" : "wrong";
  } catch { return "wrong"; }
}

async function records(env) {
  const address = databaseUrl(env);
  if (!address) return "browser";
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("late")), WAIT); });
  try {
    await Promise.race([poolOf(address).then((pool) => ask(pool, "SELECT 1")), late]);
    return "database";
  } catch (error) {
    console.error("The database did not answer:", error.code ?? error.name);
    return "unreachable";
  } finally { clearTimeout(timer); }
}

export async function health(_request, env = process.env, now = Date.now()) {
  if (!last || last.env !== env || now - last.at > KEEP) last = { env, at: now, records: records(env) };
  const parts = { signIn: signIn(env), records: await last.records, assistant: models(null, env).ok ? "set" : "missing" };
  const ok = parts.signIn === "ready" && parts.records !== "unreachable" && parts.assistant === "set";
  return Response.json({ ok, parts }, { headers: { "Cache-Control": "no-store" } });
}
