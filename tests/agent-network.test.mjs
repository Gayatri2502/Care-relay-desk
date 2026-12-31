// The published agent files, and what the official runtime does when a network is wrong.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { AgentNetwork, validateNetwork } from "../vendor/agentify-website/runtime/kernel.js";
import { RemoteRegistry } from "../vendor/agentify-website/runtime/remote.js";
import { dispatchToolCall, runAgent } from "../vendor/agentify-website/runtime/runner.js";
import { TraceBus } from "../vendor/agentify-website/runtime/trace.js";
import { json } from "./helpers.mjs";

const care = () => json("web/care/care20.network.json");
const errors = (edit) => { const config = care(); edit(config); return validateNetwork(new AgentNetwork(config, "care20")).errors.join(" "); };
const agent = (config, name) => config.tools.find((tool) => tool.name === name);
const PARTNER = "https://clinic.example/clinic_slots";

/** A runner context with a stand-in for contact, and the runtime's real limits. */
function context({ decision = "allow", composition } = {}) {
  const log = [];
  const network = new AgentNetwork(care(), "care20");
  return {
    log,
    ctx: {
      network, frontMan: "care_guide", baseOrigin: "https://care.example", displayOrigin: "care.example",
      trace: new TraceBus(), slyData: { demo_secret: "x" }, isTop: true,
      composition: composition ?? { agentCalls: 0, maxAgentCalls: 24, remoteCalls: 0, maxRemoteCalls: 4, peerCalls: new Map(), maxCallsPerPeer: 1, deadline: Date.now() + 90_000 },
      requestConsent: async (info) => { log.push(["asked", info.peerOrigin]); return decision; },
      resolveRemote: async (url) => {
        log.push(["contacted", url]);
        return { invoke: async (request) => { log.push(["sent", request]); return { result: "Clinic B 10:35", slyData: {} }; } };
      },
    },
  };
}
const callPartner = (ctx) => dispatchToolCall(ctx, { kind: "remote", url: PARTNER, label: "Demo Clinic Network" }, { request: "Which urgent_exam slots are open?" }, null, []);

test("the published files are correct and up to date", () => {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/agents.mjs", import.meta.url)), "--check"], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stdout + run.stderr);
});

test("only booking_desk can book, and only access_finder can contact the clinics", () => {
  const config = care();
  const holders = (tool) => config.tools.filter((item) => item.tools?.includes(tool)).map((item) => item.name);
  assert.deepEqual(holders("website_book_slot"), ["booking_desk"]);
  assert.deepEqual(holders(PARTNER), ["access_finder"]);
  const manifest = json("web/care/agent-manifest.json");
  assert.equal(manifest.peer_policy.mode, "closed");
  assert.deepEqual(manifest.allowed_peers, ["https://clinic.example"]);
});

test("a missing agent or an empty network stops before any model is asked", () => {
  assert.equal(errors(() => {}), "");
  assert.match(errors((config) => agent(config, "care_guide").tools.push("nobody")), /missing tool 'nobody'/);
  assert.match(errors((config) => { config.tools = []; }), /must not be empty/);
});

// The runtime accepts two agents with one name, so we check our own files for it.
test("every agent and tool has its own name", () => {
  for (const file of ["web/care/care20.network.json", "web/clinic/clinic_slots.network.json", "web/scans/scan_times.network.json", "web/care/rescue/rescue_desk.network.json"]) {
    const names = json(file).tools.map((tool) => tool.name);
    assert.equal(new Set(names).size, names.length, file);
  }
});

test("no contact before the visitor agrees, and none after no", async () => {
  const no = context({ decision: "decline" });
  assert.match(await callPartner(no.ctx), /The user declined to contact clinic\.example/);
  assert.deepEqual(no.log, [["asked", "clinic.example"]]);
  const yes = context();
  assert.equal(await callPartner(yes.ctx), "Clinic B 10:35");
  assert.deepEqual(yes.log.map(([what]) => what), ["asked", "contacted", "sent"]);
  assert.deepEqual(yes.log[2][1].sly_data, {}, "no private context goes to the clinics");
});

test("a second call to the same partner in one message is skipped, with no card", async () => {
  const { ctx, log } = context();
  await callPartner(ctx);
  assert.match(await callPartner(ctx), /^Skipped Demo Clinic Network/);
  assert.equal(log.filter(([what]) => what === "asked").length, 1);
});

test("too many agent calls stop with a plain reason, before any model is asked", async () => {
  const { ctx } = context({ composition: { agentCalls: 24, maxAgentCalls: 24, deadline: Date.now() + 90_000 } });
  assert.match((await runAgent(ctx, "care_guide", "Hi", null, [])).text, /^Skipped care_guide/);
});

test("sites that call each other in a circle, or too deep, are stopped", async () => {
  const registry = new RemoteRegistry();
  const care = RemoteRegistry.keyOf("https://care.example", "care20");
  assert.throws(() => registry.checkCycle([care, RemoteRegistry.keyOf("https://clinic.example", "clinic_slots")], "https://care.example", "care20"), /cycle detected/);
  assert.throws(() => registry.checkCycle(["a", "b", "c", "d", "e"], "https://clinic.example", "clinic_slots"), /depth limit/);
  const { ctx } = context();
  ctx.resolveRemote = async () => { throw Object.assign(new Error("cycle"), { code: "COMPOSITION_CYCLE" }); };
  assert.match(await callPartner(ctx), /^Skipped Demo Clinic Network: that network is already in this request's call chain/);
});
