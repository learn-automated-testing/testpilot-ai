import { readFile } from "node:fs/promises";
import type { TestResult, TestRun } from "./types.js";

/** Reads a test run export from disk. Throws with a clear message when the file is not a test run. */
export async function loadRun(path: string): Promise<TestRun> {
  const raw = await readFile(path, "utf8");
  const data: unknown = JSON.parse(raw);
  if (!isTestRun(data)) {
    throw new Error(`${path} is not a test run export (expected id, pipeline and results[])`);
  }
  return data;
}

export function failedTests(run: TestRun): TestResult[] {
  return run.results.filter((result) => result.status === "failed");
}

/** Share of failures in the history, from 0 to 1. Returns 0 for an empty history. */
export function failureRate(result: TestResult): number {
  if (result.history.length === 0) return 0;
  const failures = result.history.filter((status) => status === "failed").length;
  return failures / result.history.length;
}

function isTestRun(value: unknown): value is TestRun {
  if (typeof value !== "object" || value === null) return false;
  const run = value as Partial<TestRun>;
  return typeof run.id === "string" && typeof run.pipeline === "string" && Array.isArray(run.results);
}
