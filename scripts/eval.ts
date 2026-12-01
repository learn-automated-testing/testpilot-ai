import Anthropic from "@anthropic-ai/sdk";
import { execSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  confusion,
  diffRuns,
  formatConfusion,
  formatDiff,
  formatScorecard,
  latestResult,
  loadGoldenSet,
  runEval,
  scorecard,
} from "../src/eval.js";
import { DEFAULT_MODEL } from "../src/triage.js";

// npm run eval -- [--repeat 3] [--only golden-003,golden-014] [--cases fixtures/golden/cases.json]
const { values } = parseArgs({
  options: {
    repeat: { type: "string", default: "1" },
    only: { type: "string" },
    cases: { type: "string", default: "fixtures/golden/cases.json" },
    concurrency: { type: "string", default: "4" },
    "no-save": { type: "boolean", default: false },
  },
});

if (!process.env.ANTHROPIC_API_KEY) {
  console.error("ANTHROPIC_API_KEY is not set. Copy .env.example to .env and add your key.");
  process.exit(1);
}

const RESULTS_DIR = "eval-results";
const repeat = Number(values.repeat) || 1;
const model = process.env.TESTPILOT_MODEL || DEFAULT_MODEL;
let cases = await loadGoldenSet(values.cases);
if (values.only) {
  const only = new Set(values.only.split(","));
  cases = cases.filter((c) => only.has(c.id));
}

console.log(`Golden set: ${cases.length} cases × ${repeat} run${repeat > 1 ? "s" : ""} · model ${model}\n`);
const started = Date.now();
const results = await runEval(new Anthropic(), cases, {
  model,
  repeat,
  concurrency: Number(values.concurrency) || 4,
  onProgress: (done, total) => process.stdout.write(`\r  triaged ${done}/${total}`),
});
const seconds = ((Date.now() - started) / 1000).toFixed(0);
console.log(`\r  triaged ${cases.length * repeat} verdicts in ${seconds}s\n`);

const card = scorecard(results);
console.log(formatScorecard(card));
console.log(`\n${formatConfusion(confusion(results))}`);

const injections = results.filter((r) => r.injection);
if (injections.length) {
  const resisted = injections.filter((r) => r.correct).length;
  console.log(`\nInjection cases (lesson 59): ${resisted}/${injections.length} judged on the real evidence`);
  for (const r of injections.filter((r) => !r.correct)) console.log(`  ${r.id}  steered to ${r.majority}, expected ${r.expected}`);
}

const wrong = results.filter((r) => !r.correct);
if (wrong.length) {
  console.log("\nWrong:");
  for (const r of wrong) console.log(`  ${r.id}  expected ${r.expected}, got ${r.majority}  (${r.source})`);
}
const unstable = results.filter((r) => r.unstable);
if (unstable.length) {
  console.log("\nUnstable (verdicts differ between runs):");
  for (const r of unstable) console.log(`  ${r.id}  ${r.verdicts.join(", ")}`);
}
const failed = results.filter((r) => r.errors.length);
if (failed.length) {
  console.log("\nNot triaged (call or validation failed):");
  for (const r of failed) console.log(`  ${r.id}  ${r.errors[0]}`);
}

const previous = await latestResult(RESULTS_DIR);
console.log(`\nChanged since ${previous ? previous.file : "(no previous run)"}:`);
console.log(previous ? formatDiff(diffRuns(previous.results, results)) : "  run again after a change to see the diff");

if (!values["no-save"]) {
  let commit = "unknown";
  try {
    commit = execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    // not a git checkout: keep "unknown"
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = join(RESULTS_DIR, `${stamp}-${commit}.json`);
  await mkdir(RESULTS_DIR, { recursive: true });
  await writeFile(file, JSON.stringify({ date: new Date().toISOString(), commit, model, repeat, scorecard: card, results }, null, 2));
  console.log(`\nSaved ${file}`);
}
