import Anthropic from "@anthropic-ai/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { localRunner, triageWithTools, type ToolRunner } from "./agent.js";
import { mcpRunner } from "./mcp-runner.js";
import { failedTests, loadRun } from "./runs.js";
import { FixtureStore } from "./tools/store.js";
import { allTools } from "./tools/toolbox.js";

// npm run triage:tools -- [run.json] [--mcp] [--only t-004]
const args = process.argv.slice(2);
const useMcp = args.includes("--mcp");
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : undefined;
const path = args.find((a) => a.endsWith(".json")) ?? "fixtures/runs/run-1042.json";

if (!process.env.ANTHROPIC_API_KEY) {
  console.error("ANTHROPIC_API_KEY is not set. Copy .env.example to .env and add your key.");
  process.exit(1);
}

const run = await loadRun(path);
const failures = failedTests(run).filter((f) => !only || f.id === only);

let runner: ToolRunner;
let mcp: Client | undefined;
if (useMcp) {
  mcp = new Client({ name: "testpilot", version: "1.0.0" });
  await mcp.connect(new StdioClientTransport({ command: process.execPath, args: ["--import", "tsx", "mcp/server.ts"] }));
  runner = mcpRunner(mcp);
} else {
  runner = localRunner(allTools, { store: new FixtureStore(), proposals: [], calls: new Set(), findings: new Map() });
}

console.log(`Run ${run.id}: ${failures.length} failed · tools ${useMcp ? "via MCP (testpilot-mcp)" : "in-process"}\n`);
const client = new Anthropic();
for (const failure of failures) {
  const result = await triageWithTools(client, run, failure, runner, { model: process.env.TESTPILOT_MODEL || undefined });
  console.log(failure.name);
  const calls = result.toolCalls.map((c) => c.name + (c.isError ? " (error)" : "")).join(" → ") || "no tools";
  console.log(`  tools: ${calls}`);
  if (result.status === "triaged") {
    console.log(`  ${result.verdict.category} (confidence ${result.verdict.confidence.toFixed(2)})`);
    console.log(`  ${result.verdict.summary}\n`);
  } else {
    console.log(`  not triaged: ${result.reason}\n`);
  }
}
const proposals = runner.proposals();
if (proposals.length) {
  console.log("Issue proposals for a human to review:");
  for (const p of proposals) console.log(`  [${p.testId}] ${p.title}`);
}
await mcp?.close();
