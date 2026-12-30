// Builds the published agent files of every site from their .hocon files.
//   npm run agents             writes them
//   npm run agents -- --check  only checks that they are correct and up to date
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const path = (name) => fileURLToPath(new URL(`../${name}`, import.meta.url));
const NETWORKS = { care: "care20", clinic: "clinic_slots", scans: "scan_times", "care/rescue": "rescue_desk" };

for (const [site, network] of Object.entries(NETWORKS)) {
  const run = spawnSync(process.execPath, [
    path("vendor/agentify-website/scripts/build_network.mjs"), path(`web/${site}/${network}.hocon`),
    "--manifest", path(`web/${site}/agent-manifest.json`),
    "--runtime", path("vendor/agentify-website/runtime"),
    ...process.argv.slice(2),
  ], { stdio: "inherit" });
  if (run.status) process.exit(run.status);
}
