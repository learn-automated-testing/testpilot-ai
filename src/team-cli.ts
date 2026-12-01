import Anthropic from "@anthropic-ai/sdk";
import { localRunner } from "./agent.js";
import { loadRun } from "./runs.js";
import { runTeam } from "./team/coordinator.js";
import { Tracer } from "./trace.js";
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
const traceId = `${run.id}-${started}`;
const tracer = Tracer.toFile(traceId, `traces/${traceId}.jsonl`);
const report = await runTeam(run, runner, { tracer, onProgress: (m) => console.log(`  ${m}`) });
console.log(`\n${formatReport(report)}`);
if (report.proposals.length) {
  console.log("\nBug proposals for a human to review:");
  for (const p of report.proposals) console.log(`  [${p.testId}] ${p.title}`);
}
if (report.escalations.length) {
  console.log("\nEscalations (structured, for a human):");
  for (const e of report.escalations) console.log(`  ${e.groupId} [${e.testIds.slice(0, 3).join(", ")}${e.testIds.length > 3 ? ", …" : ""}] ${e.reason}: ${e.decision}`);
}
console.log(`\nTrace: traces/${traceId}.jsonl  (npm run trace -- --test t-031)`);
console.log(`Done in ${Math.round((Date.now() - started) / 1000)}s`);
