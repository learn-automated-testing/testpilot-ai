import { describe, expect, it, vi } from "vitest";
import { localRunner } from "../src/agent.js";
import { failedTests, loadRun } from "../src/runs.js";
import { PlanError, checkPlan, planAssignments, runTeam, type SpecialistRunner } from "../src/team/coordinator.js";
import { groupFailures } from "../src/team/grouping.js";
import { formatReport } from "../src/team/report.js";
import { apiSpecialistRunner, sdkOutputSchema } from "../src/team/runners.js";
import { SPECIALISTS, bugBrief, investigationBrief, type SpecialistName } from "../src/team/specialists.js";
import { FixtureStore } from "../src/tools/store.js";
import { readTools } from "../src/tools/toolbox.js";
import type { MessagesClient } from "../src/triage.js";

const run = await loadRun("fixtures/runs/run-1099.json");
const testIdOf = (brief: string) => /test (t-\d+)/.exec(brief)![1]!;
/** Only one failure per group is investigated: the group's representative. */
const rep = (testId: string) => groupFailures(run).find((g) => g.failureIds.includes(testId))!.representative.id;
const PRICING = rep("t-031");
const ev = [{ source: "log" as const, reference: "log", quote: "Out of scope" }];

/** Scripted specialists: every path of the team, in milliseconds, without an API key (lesson 40). */
function scripted(answer: (name: SpecialistName, testId: string, attempt: number) => unknown): SpecialistRunner & { calls: { name: string; brief: string }[] } {
  const calls: { name: string; brief: string }[] = [];
  return {
    calls,
    async run(specialist, brief) {
      const id = testIdOf(brief);
      const attempt = calls.filter((c) => c.name === specialist.name && testIdOf(c.brief) === id).length + 1;
      calls.push({ name: specialist.name, brief });
      const output = answer(specialist.name, id, attempt);
      // A well-behaved specialist: the bug writer searches for an existing ticket first (the gate checks it).
      const toolCalls = specialist.name === "bug-writer" ? [`search_issues:${id}`] : [];
      return output === "FAIL" ? { status: "failed", reason: "step limit reached after 8 tool calls" } : { status: "done", output, toolCalls };
    },
  };
}
const rootCause = (testId: string, verdict = "environment", confidence = 0.9) => ({ testId, verdict, confidence, summary: `${verdict} for ${testId}`, evidence: ev, openQuestions: [] });
const flaky = (testId: string, verdict = "not_flaky") => ({ testId, verdict, confidence: 0.8, evidence: ev, openQuestions: [] });
// The draft quotes the finding it was given ("Out of scope"), so the quote check passes.
const draft = (testId: string, duplicateOf: string | null = null) => ({ testId, duplicateOf, title: "Discount not applied to the total", body: "WELCOME10 accepted, total unchanged.", evidence: ["Out of scope"], labels: [] });
const happy = (name: SpecialistName, id: string) => (name === "root-cause-investigator" ? rootCause(id) : name === "flaky-analyst" ? flaky(id) : draft(id));

describe("grouping and the plan (lesson 36)", () => {
  it("groups 40 failures by error signature in code", () => {
    const groups = groupFailures(run);
    expect(groups.flatMap((g) => g.failureIds)).toHaveLength(40);
    expect(groups.find((g) => g.signature.includes("ECONNREFUSED"))!.failureIds).toHaveLength(12);
    expect(groups.length).toBeLessThan(10);
  });

  it("sends groups with failure history to the flaky analyst as well", () => {
    const groups = groupFailures(run);
    const plan = planAssignments(groups);
    const wishlist = groups.find((g) => g.failureIds.includes("t-039"))!;
    expect(plan.filter((a) => a.groupId === wishlist.id).map((a) => a.specialist).sort()).toEqual(["flaky-analyst", "root-cause-investigator"]);
  });

  it("rejects a plan with gaps or duplicates", () => {
    const groups = groupFailures(run);
    const plan = planAssignments(groups);
    expect(() => checkPlan(plan.slice(1), groups)).toThrow(PlanError);
    expect(() => checkPlan([...plan, plan[0]!], groups)).toThrow(/duplicate/);
  });
});

describe("briefs (lesson 37)", () => {
  it("contain the facts and the role's tools, nothing else", () => {
    const failure = failedTests(run)[0]!;
    const brief = investigationBrief(SPECIALISTS["flaky-analyst"], run, failure, 12);
    expect(brief).toContain(`Task: Decide whether test ${failure.id} fails intermittently.`);
    expect(brief).toContain("stands for 12 failures");
    expect(brief).toContain("You may use: get_test_history, read_log");
    expect(brief).toContain("Out of scope");
  });

  it("give the bug writer the validated finding, never the raw log", () => {
    const failure = failedTests(run).find((t) => t.id === "t-031")!;
    const brief = bugBrief(rootCause("t-031", "product_bug") as never, failure, 8);
    expect(brief).toContain('"verdict": "product_bug"');
    expect(brief).not.toContain("<log>");
  });
});

describe("runTeam (lessons 35-40)", () => {
  it("accounts for every failure exactly once", async () => {
    const report = await runTeam(run, scripted(happy));
    expect(report.accountedFor.size).toBe(40);
    expect(formatReport(report)).toContain("40 triaged · 0 disputed · 0 not triaged · 0 escalated to a human");
  });

  it("retries an invalid result once with the validation error as feedback", async () => {
    const runner = scripted((name, id, attempt) =>
      name === "root-cause-investigator" && id === PRICING && attempt === 1 ? { ...rootCause(id), evidence: [] } : happy(name, id),
    );
    const report = await runTeam(run, runner);
    const retries = runner.calls.filter((c) => c.name === "root-cause-investigator" && testIdOf(c.brief) === PRICING);
    expect(retries).toHaveLength(2);
    expect(retries[1]!.brief).toContain("Your previous result was rejected");
    expect(report.groups.every((g) => g.outcome.status === "triaged")).toBe(true);
  });

  it("marks a group not triaged after two invalid results; the rest of the run is unaffected", async () => {
    const runner = scripted((name, id) => (name === "root-cause-investigator" && id === PRICING ? { testId: id } : happy(name, id)));
    const report = await runTeam(run, runner);
    const group = report.groups.find((g) => g.group.failureIds.includes("t-031"))!;
    expect(group.outcome).toMatchObject({ status: "not_triaged" });
    expect((group.outcome as { reason: string }).reason).toContain("invalid result");
    expect(report.groups.filter((g) => g.outcome.status === "triaged").length).toBe(report.groups.length - 1);
    expect(report.accountedFor.size).toBe(40);
  });

  it("reports a specialist that never finishes as not triaged, never as unknown", async () => {
    const runner = scripted((name, id) => (name === "root-cause-investigator" && id === "t-040" ? "FAIL" : happy(name, id)));
    const report = await runTeam(run, runner);
    const group = report.groups.find((g) => g.group.failureIds.includes("t-040"))!;
    expect(group.outcome).toEqual({ status: "not_triaged", reason: "root-cause-investigator: step limit reached after 8 tool calls, twice" });
  });

  it("reports a disagreement as disputed and does not write a bug for it (lesson 39)", async () => {
    const runner = scripted((name, id) =>
      id === "t-039" && name === "flaky-analyst" ? flaky(id, "flaky") : id === "t-039" && name === "root-cause-investigator" ? rootCause(id, "product_bug") : happy(name, id),
    );
    const report = await runTeam(run, runner);
    const group = report.groups.find((g) => g.group.failureIds.includes("t-039"))!;
    expect(group.outcome).toMatchObject({ status: "disputed", needsHuman: true });
    expect(runner.calls.some((c) => c.name === "bug-writer")).toBe(false);
    expect(formatReport(report)).toContain("DISPUTED");
  });

  it("only starts the bug writer for a confident, undisputed product bug, and skips duplicates", async () => {
    const runner = scripted((name, id) => {
      if (name === "root-cause-investigator" && id === PRICING) return rootCause(id, "product_bug", 0.9);
      if (name === "root-cause-investigator" && id === rep("t-028")) return rootCause(id, "product_bug", 0.4); // too unsure
      if (name === "bug-writer") return draft(id);
      return happy(name, id);
    });
    const report = await runTeam(run, runner);
    const bugWriterRuns = runner.calls.filter((c) => c.name === "bug-writer").map((c) => testIdOf(c.brief));
    expect(bugWriterRuns).toEqual([PRICING]);
    expect(report.proposals).toHaveLength(1);

    const withDuplicate = await runTeam(
      run,
      scripted((name, id) => (name === "root-cause-investigator" && id === PRICING ? rootCause(id, "product_bug") : name === "bug-writer" ? draft(id, "SHOP-311") : happy(name, id))),
    );
    expect(withDuplicate.groups.find((g) => g.bugDraft)!.bugDraft!.duplicateOf).toBe("SHOP-311");
    expect(withDuplicate.proposals).toHaveLength(0);
  });
});

describe("apiSpecialistRunner", () => {
  it("offers a specialist only its own tools plus submit_finding", async () => {
    const create = vi.fn().mockResolvedValue({
      stop_reason: "tool_use",
      content: [{ type: "tool_use", id: "1", name: "submit_finding", input: flaky("t-039") }],
    });
    const runner = apiSpecialistRunner({ messages: { create } } as unknown as MessagesClient, localRunner(readTools, { store: new FixtureStore(), proposals: [] }));
    const result = await runner.run(SPECIALISTS["flaky-analyst"], "Task: Decide whether test t-039 fails intermittently.");
    expect(result.status).toBe("done");
    expect(create.mock.calls[0]![0].tools.map((t: { name: string }) => t.name)).toEqual(["get_test_history", "read_log", "submit_finding"]);
    expect(create.mock.calls[0]![0].system).toContain("flaky analyst");
  });
});

describe("lessons from the first real run", () => {
  it("does not wake a human when flaky and test_bug lead to the same action", async () => {
    const report = await runTeam(
      run,
      scripted((name, id) =>
        id === "t-039" && name === "flaky-analyst" ? flaky(id, "flaky") : id === "t-039" && name === "root-cause-investigator" ? rootCause(id, "test_bug", 0.55) : happy(name, id),
      ),
    );
    const group = report.groups.find((g) => g.group.failureIds.includes("t-039"))!;
    expect(group.outcome).toMatchObject({ status: "triaged", category: "flaky" });
    expect((group.outcome as { summary: string }).summary).toContain("both mean: fix the test");
  });

  it("turns two groups with one root cause into one bug proposal", async () => {
    const badge = rep("t-028");
    const runner = scripted((name, id) => {
      if (name === "root-cause-investigator" && (id === PRICING || id === badge)) return rootCause(id, "product_bug", 0.9);
      if (name === "bug-writer") return draft(id);
      return happy(name, id);
    });
    // The second bug-writer call recognises the first proposal from its brief.
    const realRun = runner.run.bind(runner);
    runner.run = async (specialist, brief) => {
      const result = await realRun(specialist, brief);
      const earlier = /- (proposal-t-\d+):/.exec(brief);
      if (specialist.name === "bug-writer" && earlier && result.status === "done") {
        return { ...result, output: { ...(result.output as object), duplicateOf: earlier[1] } };
      }
      return result;
    };
    const report = await runTeam(run, runner);
    const briefs = runner.calls.filter((c) => c.name === "bug-writer").map((c) => c.brief);
    expect(briefs).toHaveLength(2);
    expect(briefs[1]).toContain("Proposals already drafted in this run");
    expect(report.proposals).toHaveLength(1);
    expect(report.proposals[0]!.body).toContain("Also affects");
    expect(formatReport(report)).toContain("same root cause as proposal-");
  });
});

describe("sdkOutputSchema", () => {
  it("drops the $schema marker that Claude Code's validator rejects, and keeps the schema", () => {
    const schema = sdkOutputSchema(SPECIALISTS["root-cause-investigator"].schema);
    expect(schema).not.toHaveProperty("$schema");
    expect(schema).toMatchObject({ type: "object", required: expect.arrayContaining(["testId", "verdict", "evidence"]) });
  });
});

