// Checks a scan centre's website from the outside, as the network will use it. It works for any
// site that keeps to kit/README.md, whatever it is written in.
//   npm run check-centre -- https://your-centre.example
// It keeps one free time for a moment and lets it go again. It books nothing.
import { checked } from "../server/care/centres.js";
import { DAY } from "../web/care/js/network/matching.js";
import { MINUTE } from "../web/shared/time.js";

const written = (at) => new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(at);

/** Gives [{ name, ok, why }]. "send" is fetch, or a stand-in for tests. */
export async function checkCentre(address, { send = globalThis.fetch, now = Date.now } = {}) {
  const { origin } = new URL(address);
  const results = [];
  const step = async (name, work) => {
    try {
      const why = await work();
      results.push({ name, ok: !why, why: why || "" });
    } catch (error) { results.push({ name, ok: false, why: error.message }); }
    return results.at(-1).ok;
  };
  const get = (path) => send(new URL(path, origin), { signal: AbortSignal.timeout(10_000) });
  const post = (body) => send(new URL("/api/scans", origin), { method: "POST", headers: { "Content-Type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body), signal: AbortSignal.timeout(6000) });
  const say = async (body) => {
    const response = await post(body);
    if (!response.ok) throw new Error(`answered ${response.status} to "${body.do}"`);
    return response.json();
  };
  let centre;
  let first;
  let kept;

  const alive = await step("Anyone can read the centre, its rules and its free times", async () => {
    const response = await get("/api/scans");
    if (!response.ok) return `GET /api/scans answered ${response.status}`;
    if (response.headers.get("access-control-allow-origin") !== "*") return "other sites cannot read it: the header Access-Control-Allow-Origin: * is missing";
    const body = await response.json();
    if (!checked(origin, body, now())) return "a fact is missing or impossible. It needs version, centre { id, name, area, lat, lon, fee, contrast, stepFree }, free and left";
    centre = body.centre;
    return body.free.length ? "" : "there is no free time in the list, so the rest cannot be checked";
  });
  if (!alive) return results;

  await step("A look keeps nothing, and gives a record", async () => {
    first = await say({ do: "look" });
    if (!checked(origin, first, now())) return "the answer to a look needs the same facts";
    return typeof first.record === "string" && first.record ? "" : "the record is missing";
  });
  const at = first?.free?.at(-1);
  await step("A kept time is gone from the list", async () => {
    const answer = await say({ do: "keep", record: first.record, times: [{ at, contrast: false, step_free: false }] });
    [kept] = answer.answer?.times ?? [];
    kept = { ...kept, record: answer.record };
    if (kept.ok !== true || typeof kept.id !== "string") return `a free time was refused: ${kept.reason ?? "no reason"}`;
    if (!(kept.until > now() && kept.until < at)) return "until must be in the future, and before the scan";
    return answer.free.includes(at) || answer.left >= first.left ? "the time is still free, or left did not go down" : "";
  });
  await step("The same time cannot be kept twice", async () => {
    const { answer } = await say({ do: "keep", record: kept.record, times: [{ at, contrast: false, step_free: false }] });
    return answer.times[0].ok ? "it was kept twice" : "";
  });
  await step("A time that was let go is free again, and cannot be booked", async () => {
    const free = await say({ do: "release", record: kept.record, ids: [kept.id] });
    if (!free.free.includes(at)) return "it did not come back";
    const { answer } = await say({ do: "confirm", record: free.record, id: kept.id });
    return answer.ok ? "it was booked after it was let go" : "";
  });
  await step("What the centre cannot do is refused, not promised", async () => {
    const wish = { at, contrast: !centre.contrast, step_free: !centre.stepFree };
    if (centre.contrast && centre.stepFree) return "";
    const { answer } = await say({ do: "keep", record: first.record, times: [{ ...wish, contrast: wish.contrast === true, step_free: wish.step_free === true }] });
    return answer.times[0].ok ? "it kept a time for a scan that it cannot do" : "";
  });
  await step("Wrong requests and other centres' records are refused", async () => {
    for (const body of ["{", { do: "keep" }, { do: "look", record: "bm90IG91cnM=" }]) {
      const { status } = await post(body);
      if (status < 400 || status >= 500) return `${JSON.stringify(body)} was answered with ${status}, and not with a 4xx`;
    }
    return "";
  });
  await step("Nobody gets extra times with a pass that the help ledger did not sign", async () => {
    const plain = await say({ do: "look" });
    const { free, left, priority } = await say({ do: "look", pass: "made.up" });
    return priority || free.length > plain.free.length || left > plain.left ? "a made-up pass opened extra times" : "";
  });
  await step("A group gets an offer or a clear no", async () => {
    const response = await get(`/api/scans?${new URLSearchParams({ patients: 10, from: written(now() + 30 * MINUTE), to: written(now() + 2 * DAY) })}`);
    if (!response.ok) return `answered ${response.status}`;
    const { answer } = await response.json();
    if (answer?.ok === false) return answer.reason ? "" : "a no needs a reason";
    if (typeof answer?.code !== "string" || !(answer.until > now()) || !Array.isArray(answer.times)) return "an offer needs code, until, fee, most and times";
    return (await post({ do: "look", offer: answer.code })).ok ? "" : "the centre did not know its own offer again";
  });
  await step("Its agent can be found", async () => {
    const response = await get(`/scan_times_${centre.id}.network.json`);
    if (!response.ok) return `/scan_times_${centre.id}.network.json answered ${response.status}`;
    if (response.headers.get("access-control-allow-origin") !== "*") return "other sites cannot read the agent file";
    const { tools } = await response.json();
    return JSON.stringify(tools ?? "").includes(`group_offer_${centre.id}`) ? "" : `the agent does not hand on group_offer_${centre.id}`;
  });
  return results;
}

if (process.argv[1] === import.meta.filename) {
  if (!URL.canParse(process.argv[2] ?? "")) {
    console.error("Usage: npm run check-centre -- https://your-centre.example");
    process.exit(2);
  }
  const results = await checkCentre(process.argv[2]);
  for (const { name, ok, why } of results) console.log(`${ok ? "PASS" : "FAIL"}  ${name}${why ? `: ${why}` : ""}`);
  const bad = results.filter((item) => !item.ok).length;
  console.log(bad ? `\n${bad} of ${results.length} checks failed.` : `\nAll ${results.length} checks passed. This centre can join.`);
  process.exit(bad ? 1 : 0);
}
