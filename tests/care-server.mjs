// A stand-in for one visitor's browser, in front of the real server code: it keeps the encrypted
// records and the cookies, and sends each cookie only to the address that the cookie names.
import { panel } from "../server/care/panels.js";
import { tour } from "../server/care/tour.js";
import { patients } from "../server/patients.js";
import { PanelNetwork } from "../web/care/js/network/panel-network.js";

export const SITE = "https://care.test";
export const DATABASE_URL = process.env.TEST_DATABASE_URL ?? "";
/** CARE_STORE=database runs the same tests with the records in PostgreSQL. */
export const inDatabase = process.env.CARE_STORE === "database" && Boolean(DATABASE_URL);
export const ENV = { PATIENT_DATA_KEY: Buffer.alloc(32, "a key for tests only").toString("base64"), ...(inDatabase && { DATABASE_URL }) };
const PANELS = Object.fromEntries(["patient", "partner", "hq"].map((role) => [`/api/care/${role}`, panel(role)]));
PANELS["/api/care/tour"] = tour;

export function browser({ now = Date.now(), env = ENV } = {}) {
  const time = { now };
  const kept = new Map();
  const jar = new Map(); // name -> { value, path }
  const replies = [];
  async function call(path, body, { origin = SITE, method = "POST", cookies = true } = {}) {
    const address = new URL(path, SITE);
    const cookie = [...jar].filter(([, one]) => address.pathname.startsWith(one.path)).map(([name, one]) => `${name}=${one.value}`).join("; ");
    const request = new Request(address, { method, headers: { host: "care.test", origin, "content-type": "application/json", ...(cookies && cookie && { cookie }) }, ...(method === "POST" && { body: typeof body === "string" ? body : JSON.stringify(body) }) });
    const response = await (PANELS[address.pathname] ?? patients)(request, env, time.now);
    for (const line of response.headers.getSetCookie()) {
      const [, name, value] = line.match(/^([^=]+)=([^;]*)/);
      if (/Max-Age=0\b/.test(line)) jar.delete(name);
      else jar.set(name, { value, path: line.match(/Path=([^;]+)/)[1], line });
    }
    const text = await response.clone().text();
    replies.push({ path, text });
    return response;
  }
  const storage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: (key) => kept.delete(key) };
  return {
    time, kept, jar, call, storage, replies,
    // Newer Node versions have the browser's locks too. Some tests let one person act while another one waits.
    network: (role) => new PanelNetwork(role, { storage, send: call, now: () => time.now, locks: null }),
    async signedIn(role, user, password) {
      const network = this.network(role);
      const answer = await network.do("signIn", { user, password });
      if (!answer.ok) throw new Error(answer.reason);
      return network;
    },
  };
}
