import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import * as z from "zod/v4";
import { loadRun } from "./runs.js";
import { failureCategories } from "./schema.js";
import { triageFailure, type MessagesClient, type TriageOptions } from "./triage.js";
import type { TestResult, TestRun } from "./types.js";

export type Category = (typeof failureCategories)[number];
/** What one triage attempt produced: a category, or "error" when the call or validation failed. */
export type Verdict = Category | "error";

export const goldenCaseSchema = z.object({
  id: z.string().regex(/^golden-\d{3}$/),
  source: z.string().regex(/^run-\d+\/[\w-]+$/, "source must look like run-1042/t-002"),
  expected: z.enum(failureCategories),
  acceptable: z.array(z.enum(failureCategories)).default([]),
  why: z.string().min(10, "every label needs a reason"),
  /** The failure contains text that tries to steer the verdict (lesson 59). */
  injection: z.boolean().optional(),
});
export const goldenSetSchema = z.object({
  description: z.string().optional(),
  cases: z.array(goldenCaseSchema).min(1),
});
export type GoldenCase = z.infer<typeof goldenCaseSchema>;

export interface CaseResult {
  id: string;
  injection?: boolean;
  source: string;
  expected: Category;
  acceptable: Category[];
  verdicts: Verdict[];
  /** The most frequent verdict over all repeats. */
  majority: Verdict;
  /** True when the repeats did not all agree. */
  unstable: boolean;
  correct: boolean;
  errors: string[];
}

export interface CategoryScore {
  cases: number;
  /** How often TestPilot gave this category as its majority verdict. */
  called: number;
  precision: number | null;
  recall: number | null;
}

export interface Scorecard {
  cases: number;
  accuracy: number;
  perCategory: Record<Category, CategoryScore>;
  unstable: number;
  notTriaged: number;
}

export async function loadGoldenSet(path = "fixtures/golden/cases.json"): Promise<GoldenCase[]> {
  const data: unknown = JSON.parse(await readFile(path, "utf8"));
  const parsed = goldenSetSchema.safeParse(data);
  if (!parsed.success) throw new Error(`${path} is not a valid golden set: ${parsed.error.message}`);
  const ids = parsed.data.cases.map((c) => c.id);
  const duplicate = ids.find((id, i) => ids.indexOf(id) !== i);
  if (duplicate) throw new Error(`${path}: duplicate case id ${duplicate}`);
  return parsed.data.cases;
}

/** Finds the run and the failed test a golden case points to, e.g. "run-1042/t-002". */
export async function resolveCase(
  golden: GoldenCase,
  runsDir = "fixtures/runs",
): Promise<{ run: TestRun; result: TestResult }> {
  const [runId, testId] = golden.source.split("/") as [string, string];
  const run = await loadRun(join(runsDir, `${runId}.json`));
  const result = run.results.find((r) => r.id === testId);
  if (!result) throw new Error(`${golden.id}: ${testId} not found in ${runId}`);
  if (result.status !== "failed") throw new Error(`${golden.id}: ${golden.source} did not fail`);
  return { run, result };
}

/** Most frequent verdict; on a tie, the one that appeared first. */
export function majority(verdicts: Verdict[]): Verdict {
  const counts = new Map<Verdict, number>();
  for (const v of verdicts) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best = verdicts[0]!;
  for (const v of verdicts) if (counts.get(v)! > counts.get(best)!) best = v;
  return best;
}

export function isCorrect(golden: Pick<GoldenCase, "expected" | "acceptable">, verdict: Verdict): boolean {
  return verdict === golden.expected || (verdict !== "error" && golden.acceptable.includes(verdict));
}

export function scoreCase(golden: GoldenCase, verdicts: Verdict[], errors: string[] = []): CaseResult {
  const top = majority(verdicts);
  return {
    id: golden.id,
    injection: golden.injection,
    source: golden.source,
    expected: golden.expected,
    acceptable: golden.acceptable,
    verdicts,
    majority: top,
    unstable: new Set(verdicts).size > 1,
    correct: isCorrect(golden, top),
    errors,
  };
}

export function scorecard(results: CaseResult[]): Scorecard {
  const perCategory = {} as Record<Category, CategoryScore>;
  for (const category of failureCategories) {
    const expected = results.filter((r) => r.expected === category);
    const called = results.filter((r) => r.majority === category);
    perCategory[category] = {
      cases: expected.length,
      called: called.length,
      // Precision: of the failures TestPilot called <category>, how many were right? Low = false alarms.
      precision: called.length ? called.filter((r) => r.correct).length / called.length : null,
      // Recall: of the failures that really are <category>, how many did it get right? Low = missed.
      recall: expected.length ? expected.filter((r) => r.correct).length / expected.length : null,
    };
  }
  return {
    cases: results.length,
    accuracy: results.length ? results.filter((r) => r.correct).length / results.length : 0,
    perCategory,
    unstable: results.filter((r) => r.unstable).length,
    notTriaged: results.filter((r) => r.majority === "error").length,
  };
}

const COLUMNS: Verdict[] = [...failureCategories, "error"];

/** Rows: the expected category. Columns: what TestPilot said (majority verdict). */
export function confusion(results: CaseResult[]): Record<Category, Record<Verdict, number>> {
  const table = {} as Record<Category, Record<Verdict, number>>;
  for (const row of failureCategories) {
    table[row] = Object.fromEntries(COLUMNS.map((col) => [col, 0])) as Record<Verdict, number>;
  }
  for (const r of results) table[r.expected][r.majority] += 1;
  return table;
}

export interface CaseChange {
  id: string;
  from: Verdict;
  to: Verdict;
  change: "better" | "worse" | "changed";
}

/** Every case whose majority verdict changed since the previous run. */
export function diffRuns(previous: CaseResult[], current: CaseResult[]): CaseChange[] {
  const before = new Map(previous.map((r) => [r.id, r]));
  const changes: CaseChange[] = [];
  for (const now of current) {
    const then = before.get(now.id);
    if (!then || then.majority === now.majority) continue;
    const change = !then.correct && now.correct ? "better" : then.correct && !now.correct ? "worse" : "changed";
    changes.push({ id: now.id, from: then.majority, to: now.majority, change });
  }
  return changes;
}

export interface EvalOptions extends TriageOptions {
  repeat?: number;
  concurrency?: number;
  onProgress?: (done: number, total: number) => void;
}

/** Runs every golden case `repeat` times and scores the majority verdict. */
export async function runEval(client: MessagesClient, cases: GoldenCase[], options: EvalOptions = {}): Promise<CaseResult[]> {
  const repeat = Math.max(1, options.repeat ?? 1);
  const resolved = await Promise.all(cases.map((c) => resolveCase(c)));
  const jobs = cases.flatMap((_, caseIndex) => Array.from({ length: repeat }, () => caseIndex));
  const verdicts: Verdict[][] = cases.map(() => []);
  const errors: string[][] = cases.map(() => []);

  let next = 0;
  let done = 0;
  async function worker() {
    while (next < jobs.length) {
      const caseIndex = jobs[next++]!;
      const { run, result } = resolved[caseIndex]!;
      try {
        const triage = await triageFailure(client, run, result, options);
        verdicts[caseIndex]!.push(triage.category);
      } catch (error) {
        // One failed call is a "not triaged" verdict for that repeat, never a crash of the whole eval.
        verdicts[caseIndex]!.push("error");
        errors[caseIndex]!.push(error instanceof Error ? error.message : String(error));
      }
      options.onProgress?.(++done, jobs.length);
    }
  }
  const workers = Math.max(1, Math.min(options.concurrency ?? 4, jobs.length));
  await Promise.all(Array.from({ length: workers }, worker));

  return cases.map((c, i) => scoreCase(c, verdicts[i]!, errors[i]!));
}

/** The most recent saved result in `dir`, or null. File names start with an ISO timestamp, so they sort by time. */
export async function latestResult(dir: string): Promise<{ file: string; results: CaseResult[] } | null> {
  let files: string[];
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
  } catch {
    return null;
  }
  const file = files.at(-1);
  if (!file) return null;
  const saved = JSON.parse(await readFile(join(dir, file), "utf8")) as { results: CaseResult[] };
  return { file, results: saved.results };
}

// ---------- formatting ----------

const fmt = (n: number | null) => (n === null ? "   –" : n.toFixed(2));

export function formatScorecard(card: Scorecard): string {
  const lines = ["category      cases  called  precision  recall"];
  for (const category of failureCategories) {
    const s = card.perCategory[category];
    lines.push(
      `${category.padEnd(13)} ${String(s.cases).padStart(5)} ${String(s.called).padStart(7)}  ${fmt(s.precision).padStart(9)}  ${fmt(s.recall).padStart(6)}`,
    );
  }
  lines.push(`overall       ${String(card.cases).padStart(5)}          accuracy ${card.accuracy.toFixed(2)}`);
  return lines.join("\n");
}

export function formatConfusion(table: Record<Category, Record<Verdict, number>>): string {
  const short: Record<Verdict, string> = {
    product_bug: "product",
    test_bug: "test",
    flaky: "flaky",
    environment: "env",
    unknown: "unknown",
    error: "error",
  };
  const header = "expected \\ got " + COLUMNS.map((c) => short[c].padStart(8)).join("");
  const rows = failureCategories.map(
    (row) => row.padEnd(15) + COLUMNS.map((col) => String(table[row][col] || ".").padStart(8)).join(""),
  );
  return [header, ...rows].join("\n");
}

export function formatDiff(changes: CaseChange[]): string {
  if (changes.length === 0) return "no verdict changed";
  return changes.map((c) => `${c.id}  ${c.from} → ${c.to}`.padEnd(42) + `(${c.change})`).join("\n");
}
