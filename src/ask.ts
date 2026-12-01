import Anthropic from "@anthropic-ai/sdk";
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { TriageConversation } from "./conversation.js";
import { failedTests, loadRun } from "./runs.js";

// npm run ask -- [run.json] [testId]
const path = process.argv[2] ?? "fixtures/runs/run-1042.json";
const testId = process.argv[3] ?? "t-004";

if (!process.env.ANTHROPIC_API_KEY) {
  console.error("ANTHROPIC_API_KEY is not set. Copy .env.example to .env and add your key.");
  process.exit(1);
}

const run = await loadRun(path);
const failure = failedTests(run).find((result) => result.id === testId);
if (!failure) {
  const ids = failedTests(run).map((result) => result.id).join(", ");
  console.error(`${testId} is not a failed test in ${run.id}. Failed tests: ${ids}`);
  process.exit(1);
}

const conversation = new TriageConversation(new Anthropic(), run, failure, {
  model: process.env.TESTPILOT_MODEL || undefined,
  // A free-text answer, plus any thinking, needs more room than a JSON verdict.
  maxTokens: Number(process.env.TESTPILOT_MAX_TOKENS) || 4096,
});
const rl = createInterface({ input, output });

console.log(`${failure.name} (${failure.id})\n`);
let turn = await conversation.next();
for (;;) {
  console.log(`${turn.text}\n`);
  if (turn.stopReason === "max_tokens") {
    console.log("[cut off: the answer hit max_tokens; set TESTPILOT_MAX_TOKENS higher]");
  }
  console.log(`[stop_reason: ${turn.stopReason} · input tokens: ${turn.inputTokens} · output tokens: ${turn.outputTokens}]`);
  const question = (await rl.question("\nAsk a follow-up (empty line to stop): ")).trim();
  if (!question) break;
  console.log();
  turn = await conversation.ask(question);
}
rl.close();
