import { failedTests } from "../runs.js";
import type { TestResult, TestRun } from "../types.js";

export interface FailureGroup {
  id: string;
  signature: string;
  failureIds: string[];
  /** The failure that gets investigated on behalf of the whole group. */
  representative: TestResult;
}

/** Errors that differ only in numbers (ports, amounts, timings) share a signature. No model needed (lesson 36). */
export function signature(result: TestResult): string {
  const message = (result.error?.message ?? "(no error message)").split("\n")[0]!;
  return message.replace(/\d+(\.\d+)?/g, "N").slice(0, 120);
}

export function groupFailures(run: TestRun): FailureGroup[] {
  const bySignature = new Map<string, TestResult[]>();
  for (const failure of failedTests(run)) {
    const key = signature(failure);
    bySignature.set(key, [...(bySignature.get(key) ?? []), failure]);
  }
  return [...bySignature.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([sig, failures], i) => ({
      id: `g${i + 1}`,
      signature: sig,
      failureIds: failures.map((f) => f.id),
      representative: failures[0]!,
    }));
}
