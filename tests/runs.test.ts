import { describe, expect, it } from "vitest";
import { failedTests, failureRate, loadRun } from "../src/runs.js";
import type { TestResult } from "../src/types.js";

const FIXTURE = "fixtures/runs/run-1042.json";

function result(history: TestResult["history"]): TestResult {
  return { id: "t", file: "f", name: "n", status: "failed", durationMs: 1, retries: 0, history };
}

describe("loadRun", () => {
  it("loads the example run", async () => {
    const run = await loadRun(FIXTURE);
    expect(run.id).toBe("run-1042");
    expect(run.results).toHaveLength(7);
  });

  it("rejects a file that is not a test run", async () => {
    await expect(loadRun("package.json")).rejects.toThrow(/not a test run export/);
  });
});

describe("failedTests", () => {
  it("returns only failed results, not passed or skipped", async () => {
    const run = await loadRun(FIXTURE);
    expect(failedTests(run).map((r) => r.id)).toEqual(["t-002", "t-003", "t-004", "t-005", "t-006"]);
  });
});

describe("failureRate", () => {
  it("is 0 for an empty history", () => {
    expect(failureRate(result([]))).toBe(0);
  });

  it("counts failures as a share of the history", () => {
    expect(failureRate(result(["passed", "failed", "passed", "failed"]))).toBe(0.5);
  });

  it("does not count skipped as failed", () => {
    expect(failureRate(result(["skipped", "skipped"]))).toBe(0);
  });
});

describe("run-1099", () => {
  it("has 40 failures out of 48 tests, for the team modules", async () => {
    const run = await loadRun("fixtures/runs/run-1099.json");
    expect(run.results).toHaveLength(48);
    expect(failedTests(run)).toHaveLength(40);
  });
});
