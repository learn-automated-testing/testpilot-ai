import { describe, expect, it, vi } from "vitest";
import { localRunner, runToolLoop } from "../src/agent.js";
import { loadRun } from "../src/runs.js";
import { triageResultSchema } from "../src/schema.js";
import { InvestigationCaseFile } from "../src/team/casefile.js";
import { runTeam, type SpecialistRunner } from "../src/team/coordinator.js";
import { shouldEscalate } from "../src/team/escalation.js";
import { groupFailures } from "../src/team/grouping.js";
import type { SpecialistName } from "../src/team/specialists.js";
import { FixtureStore } from "../src/tools/store.js";
import { readTools } from "../src/tools/toolbox.js";
import { Tracer, mask } from "../src/trace.js";
import type { MessagesClient } from "../src/triage.js";

const run = await loadRun("fixtures/runs/run-1099.json");
const testIdOf = (brief: string) => /test (t-\d+)/.exec(brief)![1]!;
const PRICING = groupFailures(run).find((g) => g.failureIds.includes("t-031"))!.representative.id;
// "Out of scope" appears in every brief, so it is a supported quote; the other one is invented.
const real = [{ source: "error" as const, reference: "error", quote: "Out of scope" }];
const invented = [{ source: "log" as const, reference: "log line 7", quote: "PricingService threw NullPointerException" }];

function scripted(answer: (name: SpecialistName, id: string, attempt: number) => unknown, bugWriterSearches = true) {
  const calls: { name: string; brief: string }[] = [];
  const runner: SpecialistRunner = {
    async run(specialist, brief) {
      const id = testIdOf(brief);
      const attempt = calls.filter((c) => c.name === specialist.name && testIdOf(c.brief) === id).length + 1;
      calls.push({ name: specialist.name, brief });
      const toolCalls = specialist.name === "bug-writer" && bugWriterSearches ? [`search_issues:${id}`] : [];
      return { status: "done", output: answer(specialist.name, id, attempt), toolCalls };
    },
  };
  return { runner, calls };
}
const rootCause = (testId: string, verdict = "environment", evidence: object[] = real) => ({ testId, verdict, confidence: 0.9, summary: `${verdict} for ${testId}`, evidence, openQuestions: [] });
const flaky = (testId: string, verdict = "not_flaky") => ({ testId, verdict, confidence: 0.8, evidence: real, openQuestions: [] });
const draft = (testId: string) => ({ testId, duplicateOf: null, title: "Discount not applied to the total", body: "Total unchanged after WELCOME10.", evidence: ["Out of scope"], labels: [] });
const happy = (name: SpecialistName, id: string) => (name === "root-cause-investigator" ? rootCause(id) : name === "flaky-analyst" ? flaky(id) : draft(id));

describe("every claim has a source (lesson 58)", () => {
  it("retries once with the unsupported quote as feedback", async () => {
    const { runner, calls } = scripted((name, id, attempt) =>
      name === "root-cause-investigator" && id === PRICING ? rootCause(id, "product_bug", attempt === 1 ? invented : real) : happy(name, id),
    );
    const report = await runTeam(run, runner, { releaseBranches: /^release\// });
    const tries = calls.filter((c) => c.name === "root-cause-investigator" && testIdOf(c.brief) === PRICING);
    expect(tries).toHaveLength(2);
    expect(tries[1]!.brief).toContain("These quotes do not appear");
    expect(report.groups.find((g) => g.group.representative.id === PRICING)!.unsupportedQuotes).toEqual([]);
  });

  it("flags a quote that is still invented, escalates it and writes no bug for it", async () => {
    const { runner, calls } = scripted((name, id) => (name === "root-cause-investigator" && id === PRICING ? rootCause(id, "product_bug", invented) : happy(name, id)));
    const report = await runTeam(run, runner, { releaseBranches: /^release\// });
    const group = report.groups.find((g) => g.group.representative.id === PRICING)!;
    expect(group.unsupportedQuotes).toEqual(["PricingService threw NullPointerException"]);
    expect(group.escalation?.reason).toBe("unsupported_evidence");
    expect(calls.some((c) => c.name === "bug-writer")).toBe(false);
  });
});

describe("gates before actions (lesson 54)", () => {
  it("blocks the bug proposal when the bug writer did not search for an existing ticket", async () => {
    const { runner } = scripted((name, id) => (name === "root-cause-investigator" && id === PRICING ? rootCause(id, "product_bug") : happy(name, id)), false);
    const report = await runTeam(run, runner, { releaseBranches: /^release\// });
    const group = report.groups.find((g) => g.group.representative.id === PRICING)!;
    expect(group.gateBlocked).toContain("did not search for an existing ticket");
    expect(report.proposals).toHaveLength(0);
    expect(group.escalation?.reason).toBe("gate_blocked");
  });
});

describe("escalation rules (lesson 55)", () => {
  const base = { groupId: "g3", testIds: ["t-029"], historyFailures: 0, evidence: ["e"], unsupportedQuotes: [] };

  it("escalates a suspected product bug on a release branch, not on a feature branch", () => {
    expect(shouldEscalate({ ...base, status: "triaged", category: "product_bug" }, { branch: "main" })?.reason).toBe("suspected_product_bug_on_release_branch");
    expect(shouldEscalate({ ...base, status: "triaged", category: "product_bug" }, { branch: "feature/search" })).toBeNull();
  });

  it("escalates a disagreement and a repeated unknown, but not a one-off unknown or an outage", () => {
    expect(shouldEscalate({ ...base, status: "disputed" }, { branch: "main" })?.reason).toBe("agents_disagree");
    expect(shouldEscalate({ ...base, status: "triaged", category: "unknown", historyFailures: 2 }, { branch: "main" })?.reason).toBe("unexplained_repeated_failure");
    expect(shouldEscalate({ ...base, status: "triaged", category: "unknown" }, { branch: "main" })).toBeNull();
    expect(shouldEscalate({ ...base, status: "triaged", category: "environment", testIds: Array(12).fill("t") }, { branch: "main" })).toBeNull();
  });

  it("returns a structured request: evidence, the decision and the options", () => {
    const e = shouldEscalate({ ...base, status: "triaged", category: "product_bug" }, { branch: "main" })!;
    expect(e).toMatchObject({ groupId: "g3", testIds: ["t-029"], evidence: ["e"] });
    expect(e.options).toContain("block release");
  });
});

describe("tracing (lesson 60)", () => {
  it("puts one trace id on every event and records a verdict for every group", async () => {
    const tracer = new Tracer("run-1099-test");
    const { runner } = scripted(happy);
    const report = await runTeam(run, runner, { tracer });
    expect(tracer.events.every((e) => e.traceId === "run-1099-test")).toBe(true);
    expect(tracer.events.filter((e) => e.event === "verdict")).toHaveLength(report.groups.length);
    expect(tracer.events.filter((e) => e.event === "handoff").length).toBeGreaterThanOrEqual(8);
    expect(tracer.events.at(-1)!.event).toBe("run_end");
  });

  it("masks keys, tokens and e-mail addresses before writing", () => {
    expect(mask({ note: "key sk-ant-api03-abcDEF123 for ann@example.com", nested: ["Bearer abc.def"] })).toEqual({
      note: "key sk-ant-*** for ***@***",
      nested: ["Bearer ***"],
    });
  });
});

describe("a case file for long sessions (lesson 56)", () => {
  it("keeps the facts when the conversation is trimmed to the last exchange", async () => {
    const toolUse = (id: string, name: string, input: object) => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id, name, input }] });
    const create = vi
      .fn()
      .mockResolvedValueOnce(toolUse("1", "get_test_history", { runId: "run-1042", testId: "t-002" }))
      .mockResolvedValueOnce(toolUse("2", "read_log", { runId: "run-1042", testId: "t-002", around: 5 }))
      .mockResolvedValueOnce(toolUse("3", "submit", { testId: "t-002", category: "product_bug", confidence: 0.9, summary: "s", evidence: [], suggestedAction: "a" }));
    const caseFile = new InvestigationCaseFile("run-1042", "t-002");
    await runToolLoop(
      { messages: { create } } as unknown as MessagesClient,
      { system: "s", prompt: "Task: investigate t-002", runner: localRunner(readTools, { store: new FixtureStore(), proposals: [] }), submit: { name: "submit", description: "d", schema: triageResultSchema } },
      { caseFile, keepLastExchanges: 1 },
    );
    const third = create.mock.calls[2]![0].messages;
    expect(third).toHaveLength(3); // the brief plus the last exchange only
    const sentCaseFile = JSON.stringify(third.at(-1).content);
    expect(sentCaseFile).toContain("0 failures in the last 5 runs");
    expect(sentCaseFile).toContain("flaky: 0 failures in 5 runs");
    expect(sentCaseFile).toContain("get_test_history"); // in alreadyDone, although that exchange was trimmed
  });
});

describe("one root cause, one escalation (found by the first traced run)", () => {
  it("joins a group whose bug points to an earlier proposal into that escalation", async () => {
    const badge = groupFailures(run).find((g) => g.failureIds.includes("t-028"))!.representative.id;
    const runner: SpecialistRunner = {
      async run(specialist, brief) {
        const id = testIdOf(brief);
        const earlier = /- (proposal-t-\d+):/.exec(brief)?.[1] ?? null;
        const output =
          specialist.name === "root-cause-investigator" ? rootCause(id, id === PRICING || id === badge ? "product_bug" : "environment")
          : specialist.name === "flaky-analyst" ? flaky(id)
          : { ...draft(id), duplicateOf: earlier };
        return { status: "done", output, toolCalls: specialist.name === "bug-writer" ? [`search_issues:${id}`] : [] };
      },
    };
    const report = await runTeam(run, runner);
    expect(report.proposals).toHaveLength(1);
    expect(report.escalations).toHaveLength(1);
    expect(report.escalations[0]!.testIds).toEqual(expect.arrayContaining(["t-029", "t-028"]));
    // Joining an escalation must not change the groups: the report still adds up to 40 (found by the second real run).
    expect(report.groups.reduce((n, g) => n + g.group.failureIds.length, 0)).toBe(40);
    expect(report.groups.find((g) => g.group.representative.id === PRICING)!.group.failureIds).toHaveLength(8);
  });

  it("blocks a bug proposal whose draft quotes text that is not in the finding", async () => {
    const runner: SpecialistRunner = {
      async run(specialist, brief) {
        const id = testIdOf(brief);
        const output =
          specialist.name === "root-cause-investigator" ? rootCause(id, id === PRICING ? "product_bug" : "environment")
          : specialist.name === "flaky-analyst" ? flaky(id)
          : { ...draft(id), evidence: ["The checkout crashes for every customer"] };
        return { status: "done", output, toolCalls: specialist.name === "bug-writer" ? [`search_issues:${id}`] : [] };
      },
    };
    const report = await runTeam(run, runner, { releaseBranches: /^release\// });
    const group = report.groups.find((g) => g.group.representative.id === PRICING)!;
    expect(group.gateBlocked).toContain("not in the finding");
    expect(report.proposals).toHaveLength(0);
  });
});

