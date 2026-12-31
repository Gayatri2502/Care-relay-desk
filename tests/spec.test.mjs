// The rules of the agentic web spec (MVP Profile 0.3) that our own files must keep. The browser
// tests for section 6 are in e2e/test_spec.py. docs/spec-check.md lists every rule.
import assert from "node:assert/strict";
import test from "node:test";
import { ActionRegistry, checkSchema, validateData } from "../vendor/agentify-website/runtime/actions.js";
import { keepSpecRules, networkProblems } from "../web/shared/spec-rules.js";
import { TEXT, YES, list, object, shaped, withResult } from "../web/shared/results.js";
import { stepText } from "../web/shared/steps.js";
import { json, read, runAction, sitePage } from "./helpers.mjs";

const SITES = { care: "care20", clinic: "clinic_slots", scans: "scan_times", "care/rescue": "rescue_desk" };
const manifestOf = (site) => json(`web/${site}/agent-manifest.json`);
const networkOf = (site) => json(`web/${site}/${SITES[site]}.network.json`);

test("2.2, 3.3: each site publishes a manifest, a link map and a resolved network that is only data", () => {
  for (const [site, name] of Object.entries(SITES)) {
    const manifest = manifestOf(site);
    const [entry] = manifest.networks;
    assert.deepEqual([entry.name, entry.hocon], [name, `./${name}.network.json`]);
    assert.ok(manifest.llm_router.base_url && manifest.peer_policy.mode === "closed" && Array.isArray(manifest.allowed_peers));
    assert.deepEqual(json(`web/${site}/links.json`), { version: 1, networks: { [name]: {} } });
    const text = read(`web/${site}/${name}.network.json`);
    assert.doesNotMatch(text, /\$\{|\binclude\s+"/, "no substitution or include is left");
    assert.equal(networkOf(site).tools.some((item) => item.class && !item.toolbox), false, "no code");
    assert.deepEqual(networkProblems(networkOf(site), manifest, entry.front_man), []);
  }
});

test("6: every site publishes a network of two or more agents, and the front agent calls another one", () => {
  for (const site of Object.keys(SITES)) {
    const agents = networkOf(site).tools.filter((item) => item.instructions);
    assert.ok(agents.length >= 2, site);
    assert.ok(agents.slice(1).some(({ name }) => agents[0].tools.includes(name)), site);
  }
});

test("2.1: every agent has a description, an input schema and instructions, and private data has no open door", () => {
  for (const site of Object.keys(SITES)) {
    for (const agent of networkOf(site).tools.filter((item) => item.instructions)) {
      assert.ok(agent.function.description.length > 20 && agent.instructions.length > 100, agent.name);
      checkSchema({ ...agent.function.parameters, additionalProperties: false });
    }
    // Only a centre's sealed offer may pass between the sites. Everything else private stays where it is.
    const passed = networkOf(site).tools.flatMap(({ allow = {} }) => Object.values(allow).flatMap((rule) => rule.sly_data));
    assert.ok(passed.every((key) => /^group_offer_/.test(key)), site);
    if (["care", "clinic"].includes(site)) assert.equal(passed.length, 0, site);
  }
});

test("2.1, 3.1: every action has an effect, an input schema and an output schema that the runtime accepts", async () => {
  globalThis.document ??= { baseURI: "http://127.0.0.1:4173/" };
  const { careActions } = await import("../web/care/site-actions.js");
  const { slotAction } = await import("../web/clinic/js/slot-list.js");
  const { page } = await sitePage({ patient: null });
  const { stepsAction } = await import("../web/clinic/js/booking-steps.js");
  const { offerAction, rulesAction, timesAction } = await import("../web/scans/js/times.js");
  const { RescueDesk, rescueActions } = await import("../web/care/js/rescue-desk.js");
  const actions = [...careActions(page), slotAction(async () => ({})), stepsAction(), timesAction(), rulesAction(), offerAction(), ...rescueActions(new RescueDesk())];
  assert.equal(actions.length, 21);
  assert.equal(runAction(stepsAction()).hold_seconds, 90);
  const registry = new ActionRegistry();
  for (const { raw, ...action } of actions) {
    assert.equal(typeof raw, "function");
    registry.register({ base: "https://care.example", network: "care20" }, action, action.execute);
    assert.ok(["read", "write", "irreversible"].includes(action.effect) && Object.keys(action.outputSchema.properties).length > 1, action.name);
  }
  assert.deepEqual(manifestOf("care").actions.agentTools, careActions(page).map((action) => action.name), "the manifest names each one");
  assert.deepEqual(manifestOf("clinic").actions.agentTools, ["list_open_slots", "get_booking_steps"]);
  assert.deepEqual(manifestOf("scans").actions.agentTools, ["list_free_times", "get_centre_rules", "get_group_offer"]);
  assert.deepEqual(manifestOf("care/rescue").actions.agentTools, ["get_rescue_need", "compare_offers"]);
});

test("a result holds only the fields that its format names", async () => {
  const format = object({ ok: YES, names: list(object({ name: TEXT })) }, ["ok"]);
  const action = withResult({ name: "x", outputSchema: format, execute: async () => ({ ok: true, names: [{ name: "a", phone: "1" }], secret: "s", note: null }) });
  const result = await action.execute();
  assert.deepEqual(result, { ok: true, names: [{ name: "a" }] });
  validateData(format, result);
  assert.equal(shaped(format, undefined), undefined);
});

test("3.1: two agents with one name, a missing front agent and undeclared code are refused", () => {
  const good = networkOf("care");
  const twice = { ...good, tools: [...good.tools, { ...good.tools[1] }] };
  assert.match(networkProblems(twice, {}, "care_guide")[0], /2 agents are called "doctor_finder"/);
  assert.match(networkProblems(good, {}, "nobody")[0], /front agent "nobody" is not in the network/);
  assert.match(networkProblems({ tools: [{ name: "run", class: "tool.Run" }] }, {}, "run")[0], /code that the site does not declare/);
  assert.deepEqual(networkProblems({ tools: [{ name: "run", class: "tool.Run" }] }, { coded_tools: { bundle: "./tools.js" } }, "run"), []);
});

/** An engine with only the parts that the rules touch. */
function newEngine({ tools = networkOf("care").tools, peer = networkOf("clinic"), yes = true } = {}) {
  const log = [];
  const manifest = { ...manifestOf("care"), allowed_peers: ["https://clinic.example"] };
  const actions = new ActionRegistry();
  const scope = { base: "https://care.example", network: "care20" };
  const input = { type: "object", properties: { place: TEXT }, additionalProperties: false };
  for (const effect of ["read", "write", "irreversible"]) actions.register(scope, { name: `${effect}_it`, description: "x", inputSchema: input, effect }, async () => { log.push(`ran ${effect}`); return { ok: true }; });
  const engine = {
    log, actions, top: { base: scope.base, network: { name: "care20", config: { tools } }, manifest },
    _compile: async () => ({ network: { name: "clinic_slots", config: peer } }),
    _makeCtx: (options) => options,
    askVisitor: async (ask, turn) => { log.push(`asked in turn ${turn?.id}`); return ask(); },
    onActionConfirm: async ([item]) => { log.push(`${item.action} on ${item.origin} with ${JSON.stringify(item.arguments)}`); return yes; },
  };
  const host = { fetch: async (address, init) => { log.push(`fetch ${address} ${init?.redirect ?? "follow"}`); return { ok: true }; } };
  const call = (effect, confirm = async () => true) => actions.execute(actions.prepare({ kind: "action", action: `https://care.example/care20#${effect}_it`, arguments: { place: "Koregaon" } }), confirm, "id");
  return { engine, host, log, call };
}

test("3.1: a write shows where it goes and with what, and runs only after a yes", async () => {
  const { engine, host, log, call } = newEngine();
  keepSpecRules(engine, { host });
  engine._makeCtx({ isTop: true, composition: { id: 7 } });
  assert.equal((await call("write"))[0].status, "succeeded");
  assert.deepEqual(log, ["asked in turn 7", 'write_it on https://care.example with {"place":"Koregaon"}', "ran write"]);
  log.length = 0;
  await call("read");
  assert.deepEqual(log, ["ran read"], "reading asks nothing");
  log.length = 0;
  await call("irreversible", engine.onActionConfirm);
  assert.deepEqual(log, ['irreversible_it on https://care.example with {"place":"Koregaon"}', "ran irreversible"], "the runtime asks for these itself, once");
  const no = newEngine({ yes: false });
  keepSpecRules(no.engine, { host: no.host });
  assert.equal(await no.call("write"), null);
  assert.ok(!no.log.includes("ran write"));
});

test("5: a redirect away from a partner fails, and other addresses work as before", async () => {
  const { engine, host, log } = newEngine();
  keepSpecRules(engine, { host });
  await host.fetch("https://clinic.example/agent-manifest.json", { credentials: "omit" });
  await host.fetch("/api/chat/completions");
  await host.fetch("https://tiles.openfreemap.org/planet");
  assert.deepEqual(log, ["fetch https://clinic.example/agent-manifest.json error", "fetch /api/chat/completions follow", "fetch https://tiles.openfreemap.org/planet follow"]);
});

test("3.1, 5: a wrong network of a partner never runs, and a wrong network of our own stops the assistant", async () => {
  const clinic = networkOf("clinic");
  const bad = newEngine({ peer: { ...clinic, tools: [...clinic.tools, ...clinic.tools] } });
  keepSpecRules(bad.engine, { host: bad.host });
  const entry = { name: "clinic_slots", front_man: "slot_desk" };
  await assert.rejects(bad.engine._compile("https://clinic.example", {}, entry), /"clinic_slots" cannot run: 2 agents are called/);
  const own = newEngine({ tools: [{ name: "a" }, { name: "a" }] });
  assert.throws(() => keepSpecRules(own.engine, { host: own.host }), /cannot run/);
  const fine = newEngine();
  keepSpecRules(fine.engine, { host: fine.host });
  assert.equal((await fine.engine._compile("https://clinic.example", {}, entry)).network.name, "clinic_slots");
});

test("3.3, 3.4: every public file can be read from another site, and private addresses cannot", () => {
  const { headers } = json("vercel.json");
  const open = headers.find(({ headers: set }) => set.some(({ key, value }) => key === "Access-Control-Allow-Origin" && value === "*"));
  const matches = new RegExp(`^${open.source}$`);
  for (const path of ["/agent-manifest.json", "/care20.network.json", "/links.json", "/runtime/index.js"]) assert.match(path, matches);
  for (const path of ["/api/patient", "/api/care/hq", "/api/chat/completions"]) assert.doesNotMatch(path, matches);
  const policy = headers.flatMap((rule) => rule.headers).find(({ key }) => key === "Content-Security-Policy").value;
  assert.match(policy, /script-src 'self';/, "4, threat boundary: no script of another site");
});

test("4: the site pays for its default model, no file holds a key, and a partner cannot bring its own router", async () => {
  const { selectPeerRouter, selectTopRouter } = await import("../vendor/agentify-website/runtime/engine.js");
  const manifest = manifestOf("care");
  assert.equal(manifest.llm_router.publisher_funded, true);
  assert.deepEqual(selectTopRouter(manifest, "", "").baseUrl, "/api");
  assert.equal(selectPeerRouter({ baseUrl: "/api", publisherFunded: true }).baseUrl, "/api");
  for (const site of Object.keys(SITES)) for (const file of ["agent-manifest.json", "links.json", `${SITES[site]}.network.json`]) assert.doesNotMatch(read(`web/${site}/${file}`), /\b(?:gsk_|sk-|tk_|AIza)[\w-]{10,}/);
});

test("5: the list of steps names agents, sites and errors, and never an argument, an answer or a key", () => {
  assert.equal(stepText({ phase: "start", kind: "remote_fetch", peerOrigin: "clinic.example", url: "x" }), "Reads another site's network: clinic.example");
  assert.equal(stepText({ phase: "end", kind: "tool", tool: "clinic_slots", status: "error", error: "Too late" }), "Tool failed: clinic_slots, error, Too late");
  assert.equal(stepText({ phase: "end", kind: "tool", tool: "clinic_slots", status: "ok" }), "");
  assert.equal(stepText({ phase: "start", kind: "tool", tool: "book", args: { name: "Asha" }, input: "Asha", apiKey: "secret" }), "Tool: book");
});
