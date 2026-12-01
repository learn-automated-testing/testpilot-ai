import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { TraceEvent } from "./trace.js";

// npm run trace -- [traces/<id>.jsonl] [--test t-031]
// Answers lesson 60's question from the trace alone: which tools ran for a test, how long they took,
// and what the final verdict relied on. Without a file, it reads the newest trace.
const args = process.argv.slice(2);
const testArg = args.includes("--test") ? args[args.indexOf("--test") + 1] : undefined;
const file =
  args.find((a) => a.endsWith(".jsonl")) ??
  (() => {
    const files = readdirSync("traces").filter((f) => f.endsWith(".jsonl")).sort();
    if (!files.length) throw new Error("No traces yet. Run npm run team first.");
    return join("traces", files.at(-1)!);
  })();

const events = readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line) as TraceEvent);
const start = events.find((e) => e.event === "run_start");
const groups = (start?.groups ?? []) as { id: string; testIds: string[] }[];
const ms = (e: TraceEvent) => (typeof e.ms === "number" ? `${e.ms} ms` : "");

console.log(`trace ${events[0]?.traceId} · ${start?.runId} on ${start?.branch} (${start?.commit}) · ${events.length} events\n`);

const wanted = testArg ? groups.filter((g) => g.testIds.includes(testArg)) : groups;
if (testArg && !wanted.length) throw new Error(`${testArg} is not in this run`);

for (const group of wanted) {
  const of = events.filter((e) => e.groupId === group.id);
  const rep = of.find((e) => e.testId)?.testId;
  console.log(`${group.id} · ${group.testIds.length} failure(s)${testArg && rep !== testArg ? ` · ${testArg} is represented by ${rep}` : ""}`);
  for (const e of of) {
    if (e.event === "handoff") console.log(`  → ${e.to} (attempt ${e.attempt}, brief ${e.briefVersion})`);
    else if (e.event === "tool_call") console.log(`      ${e.agent}: ${e.tool}${e.isError ? ` ✗ ${e.errorType ?? "error"}` : ""}  ${ms(e)}`);
    else if (e.event === "response" && e.stopReason) console.log(`      ${e.agent}: model ${e.stopReason}  ${ms(e)}`);
    else if (e.event === "finding") console.log(`    ${e.agent} finding: ${e.valid ? "valid" : `rejected (${e.reason})`}${(e.unsupportedQuotes as string[] | undefined)?.length ? `, unsupported quotes: ${(e.unsupportedQuotes as string[]).length}` : ""}`);
    else if (e.event === "gate") console.log(`    gate ${e.gate}: ${e.allowed ? "allowed" : `blocked (${(e.missing as string[]).join("; ")})`}`);
    else if (e.event === "verdict") {
      console.log(`    verdict: ${e.category ?? e.status}${e.confidence !== undefined ? ` (${e.confidence})` : ""}`);
      for (const ev of (e.evidence as string[]) ?? []) console.log(`      relied on ${ev.replace(/\n/g, " ⏎ ")}`);
    } else if (e.event === "escalation") console.log(`    escalated: ${e.reason} – ${e.decision}`);
  }
  console.log();
}
