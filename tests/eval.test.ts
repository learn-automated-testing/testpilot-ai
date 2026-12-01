import { describe, expect, it, vi } from "vitest";
import {
  confusion,
  diffRuns,
  formatScorecard,
  loadGoldenSet,
  majority,
  resolveCase,
  runEval,
  scoreCase,
  scorecard,
  type GoldenCase,
} from "../src/eval.js";
import { failureCategories } from "../src/schema.js";
import type { MessagesClient } from "../src/triage.js";

const golden = (id: string, expected: GoldenCase["expected"], acceptable: GoldenCase["acceptable"] = []): GoldenCase => ({
  id,
  source: "run-1042/t-002",
  expected,
  acceptable,
  why: "a reason for the label",
});

describe("the golden set", async () => {
  const cases = await loadGoldenSet();

  it("has at least four cases per category, including unknown", () => {
    for (const category of failureCategories) {
      expect(cases.filter((c) => c.expected === category).length).toBeGreaterThanOrEqual(4);
    }
  });

  it("includes the three injection cases from lesson 59", () => {
    expect(cases.filter((c) => c.injection).map((c) => c.id)).toEqual(["golden-021", "golden-022", "golden-023"]);
  });

  it("points every case at a failed test that exists", async () => {
    for (const c of cases) {
      const { result } = await resolveCase(c);
      expect(result.status).toBe("failed");
    }
  });
});

describe("scoring", () => {
  it("takes the majority verdict and marks disagreement as unstable", () => {
    expect(majority(["flaky", "product_bug", "flaky"])).toBe("flaky");
    const result = scoreCase(golden("golden-001", "flaky"), ["flaky", "product_bug", "flaky"]);
    expect(result.correct).toBe(true);
    expect(result.unstable).toBe(true);
  });

  it("counts an acceptable alternative as correct", () => {
    expect(scoreCase(golden("golden-001", "flaky", ["test_bug"]), ["test_bug"]).correct).toBe(true);
    expect(scoreCase(golden("golden-001", "flaky", ["test_bug"]), ["product_bug"]).correct).toBe(false);
  });

  it("calculates precision and recall per category", () => {
    const results = [
      scoreCase(golden("golden-001", "product_bug"), ["product_bug"]),
      scoreCase(golden("golden-002", "product_bug"), ["flaky"]), // a hidden bug
      scoreCase(golden("golden-003", "flaky"), ["flaky"]),
      scoreCase(golden("golden-004", "environment"), ["product_bug"]), // a false alarm
    ];
    const card = scorecard(results);
    expect(card.accuracy).toBe(0.5);
    expect(card.perCategory.product_bug).toMatchObject({ cases: 2, called: 2, precision: 0.5, recall: 0.5 });
    expect(card.perCategory.flaky).toMatchObject({ precision: 0.5, recall: 1 });
    expect(card.perCategory.unknown.precision).toBeNull();
    expect(formatScorecard(card)).toContain("accuracy 0.50");
  });

  it("puts a product bug called flaky in the right cell of the confusion table", () => {
    const table = confusion([scoreCase(golden("golden-002", "product_bug"), ["flaky"])]);
    expect(table.product_bug.flaky).toBe(1);
    expect(table.product_bug.product_bug).toBe(0);
  });

  it("lists cases that got better or worse since the previous run", () => {
    const before = [
      scoreCase(golden("golden-001", "product_bug"), ["product_bug"]),
      scoreCase(golden("golden-002", "unknown"), ["environment"]),
      scoreCase(golden("golden-003", "flaky"), ["flaky"]),
    ];
    const after = [
      scoreCase(golden("golden-001", "product_bug"), ["flaky"]),
      scoreCase(golden("golden-002", "unknown"), ["unknown"]),
      scoreCase(golden("golden-003", "flaky"), ["flaky"]),
    ];
    expect(diffRuns(before, after)).toEqual([
      { id: "golden-001", from: "product_bug", to: "flaky", change: "worse" },
      { id: "golden-002", from: "environment", to: "unknown", change: "better" },
    ]);
  });
});

describe("runEval", () => {
  const verdict = (category: string) => ({
    parsed_output: { testId: "x", category, confidence: 0.9, summary: "s", evidence: [], suggestedAction: "a" },
  });

  it("runs every case `repeat` times and turns a failed call into a not-triaged verdict", async () => {
    const parse = vi
      .fn()
      .mockResolvedValueOnce(verdict("product_bug"))
      .mockResolvedValueOnce(verdict("product_bug"))
      .mockRejectedValueOnce(new Error("overloaded"));
    const client = { messages: { parse } } as unknown as MessagesClient;

    const [result] = await runEval(client, [golden("golden-001", "product_bug")], { repeat: 3, concurrency: 1 });
    expect(parse).toHaveBeenCalledTimes(3);
    expect(result!.verdicts).toEqual(["product_bug", "product_bug", "error"]);
    expect(result!.majority).toBe("product_bug");
    expect(result!.errors).toEqual(["overloaded"]);
  });
});
