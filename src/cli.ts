import Anthropic from "@anthropic-ai/sdk";
import { failedTests, loadRun } from "./runs.js";
import { triageFailure } from "./triage.js";

const path = process.argv[2] ?? "fixtures/runs/run-1042.json";

if (!process.env.ANTHROPIC_API_KEY) {
  console.error("ANTHROPIC_API_KEY is not set. Copy .env.example to .env and add your key.");
  process.exit(1);
}

const client = new Anthropic();
const run = await loadRun(path);
const failures = failedTests(run);

console.log(`Run ${run.id} on ${run.branch}: ${failures.length} failed of ${run.results.length} tests\n`);

for (const failure of failures) {
  const triage = await triageFailure(client, run, failure, { model: process.env.TESTPILOT_MODEL || undefined });
  console.log(`${failure.name}`);
  console.log(`  ${triage.category} (confidence ${triage.confidence.toFixed(2)}, severity ${triage.severity})`);
  console.log(`  ${triage.summary}`);
  console.log(`  next: ${triage.suggestedAction}\n`);
}
