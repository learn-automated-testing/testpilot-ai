import Anthropic from "@anthropic-ai/sdk";
import { localRunner } from "./agent.js";
import { loadRun } from "./runs.js";
import { runTeam } from "./team/coordinator.js";
import { formatReport } from "./team/report.js";
import { apiSpecialistRunner, sdkSpecialistRunner } from "./team/runners.js";
import { FixtureStore } from "./tools/store.js";
import { readTools } from "./tools/toolbox.js";

// npm run team -- [run.json] [--sdk]
const args = process.argv.slice(2);
const path = args.find((a) => a.endsWith(".json")) ?? "fixtures/runs/run-1099.json";
const useSdk = args.includes("--sdk");

if (!process.env.ANTHROPIC_API_KEY) {
  console.error("ANTHROPIC_API_KEY is not set. Copy .env.example to .env and add your key.");
  process.exit(1);
}

const run = await loadRun(path);
const model = process.env.TESTPILOT_MODEL || undefined;
const runner = useSdk
  ? sdkSpecialistRunner({ model })
  : apiSpecialistRunner(new Anthropic(), localRunner(readTools, { store: new FixtureStore(), proposals: [] }), { model });

console.log(`Triage team on ${run.id} · specialists via ${useSdk ? "Agent SDK + testpilot-mcp" : "Messages API"}\n`);
const started = Date.now();
const report = await runTeam(run, runner, { onProgress: (m) => console.log(`  ${m}`) });
console.log(`\n${formatReport(report)}`);
if (report.proposals.length) {
  console.log("\nBug proposals for a human to review:");
  for (const p of report.proposals) console.log(`  [${p.testId}] ${p.title}`);
}
console.log(`\nDone in ${Math.round((Date.now() - started) / 1000)}s`);
