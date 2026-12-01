import { failedTests, failureRate } from "../runs.js";
import type { IssueProposal } from "../tools/toolbox.js";
import type { TestRun } from "../types.js";
import { groupFailures, type FailureGroup } from "./grouping.js";
import type { BugDraft, FlakyFinding, RootCauseFinding } from "./schemas.js";
import { SPECIALISTS, bugBrief, investigationBrief, type Specialist, type SpecialistName } from "./specialists.js";

/** Runs one specialist on one brief. Implemented with the Messages API or the Agent SDK (see runners.ts). */
export interface SpecialistRunner {
  run(specialist: Specialist, brief: string): Promise<{ status: "done"; output: unknown } | { status: "failed"; reason: string }>;
}

export interface Assignment {
  groupId: string;
  specialist: SpecialistName;
}

export class PlanError extends Error {
  constructor(
    readonly missing: string[],
    readonly duplicate: string[],
  ) {
    super(`Plan does not cover every group exactly once per specialist (missing: ${missing.join(", ") || "none"}; duplicate: ${duplicate.join(", ") || "none"})`);
  }
}

/**
 * Who investigates which group. Decided in code from the evidence we already have (lesson 36):
 * every group gets the root-cause investigator; groups with failures in their history also get the flaky analyst.
 */
export function planAssignments(groups: FailureGroup[]): Assignment[] {
  return groups.flatMap((g) => [
    { groupId: g.id, specialist: "root-cause-investigator" as const },
    ...(failureRate(g.representative) > 0 ? [{ groupId: g.id, specialist: "flaky-analyst" as const }] : []),
  ]);
}

/** Every group at least once, no group twice for the same specialist. Checked in code, like a test. */
export function checkPlan(plan: Assignment[], groups: FailureGroup[]): void {
  const keys = plan.map((a) => `${a.groupId}/${a.specialist}`);
  const duplicate = keys.filter((k, i) => keys.indexOf(k) !== i);
  const missing = groups.map((g) => g.id).filter((id) => !plan.some((a) => a.groupId === id));
  if (missing.length || duplicate.length) throw new PlanError(missing, duplicate);
}

export type Category = "product_bug" | "test_bug" | "flaky" | "environment" | "unknown";

export type GroupOutcome =
  | { status: "triaged"; category: Category; confidence: number; summary: string }
  | { status: "disputed"; flaky: FlakyFinding; rootCause: RootCauseFinding; needsHuman: true; why: string }
  // We could not look. Never reported as the category "unknown" (lesson 40).
  | { status: "not_triaged"; reason: string };

export interface GroupReport {
  group: FailureGroup;
  outcome: GroupOutcome;
  findings: { flaky?: FlakyFinding; rootCause?: RootCauseFinding };
  bugDraft?: BugDraft;
}

export interface TeamReport {
  run: TestRun;
  groups: GroupReport[];
  proposals: IssueProposal[];
  /** Every failed test id, each accounted for exactly once. */
  accountedFor: Set<string>;
}

/** One retry with the validation error as feedback, then give up (lessons 10, 38, 40). */
async function runValidated<T>(runner: SpecialistRunner, specialist: Specialist, brief: string): Promise<{ ok: true; value: T } | { ok: false; reason: string }> {
  let feedback = "";
  let lastReason = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    let result;
    try {
      result = await runner.run(specialist, brief + feedback);
    } catch (error) {
      result = { status: "failed" as const, reason: error instanceof Error ? error.message : String(error) };
    }
    if (result.status === "failed") {
      lastReason = result.reason;
      feedback = `\n\nYour previous attempt failed: ${result.reason}. Finish within the step limit and return the result schema.`;
      continue;
    }
    const parsed = specialist.schema.safeParse(result.output);
    if (parsed.success) return { ok: true, value: parsed.data as T };
    lastReason = `invalid result (${parsed.error.issues.map((i) => i.path.join(".") || "result").join(", ")})`;
    feedback = `\n\nYour previous result was rejected: ${parsed.error.message}. Return a result that matches the schema exactly.`;
  }
  return { ok: false, reason: `${specialist.name}: ${lastReason}, twice` };
}

/** What the team would do about each category. Disagreement only matters when the actions differ (lesson 39). */
export const ACTION: Record<Category, string> = {
  product_bug: "file a bug",
  test_bug: "fix the test",
  flaky: "fix the test",
  environment: "fix the environment",
  unknown: "investigate further",
};

/** Decides a group's outcome from validated findings. Conflicts are detected in code, never averaged away (lesson 39). */
export function decide(flaky: FlakyFinding | undefined, rootCause: RootCauseFinding): GroupOutcome {
  if (flaky?.verdict === "flaky" && rootCause.verdict !== "unknown") {
    if (ACTION[rootCause.verdict] !== ACTION.flaky) {
      return {
        status: "disputed",
        flaky,
        rootCause,
        needsHuman: true,
        why: `flaky analyst says intermittent (${ACTION.flaky}); root-cause investigator says ${rootCause.verdict} (${ACTION[rootCause.verdict]}).`,
      };
    }
    // Different labels, same action: no need to wake a human. Keep the better-supported label and record the other.
    const top = flaky.confidence >= rootCause.confidence ? "flaky" : rootCause.verdict;
    return {
      status: "triaged",
      category: top,
      confidence: Math.max(flaky.confidence, rootCause.confidence),
      summary: `${rootCause.summary} (flaky analyst: flaky ${flaky.confidence.toFixed(2)}; root-cause investigator: ${rootCause.verdict} ${rootCause.confidence.toFixed(2)}; both mean: ${ACTION.flaky})`,
    };
  }
  if (flaky?.verdict === "flaky") {
    return { status: "triaged", category: "flaky", confidence: flaky.confidence, summary: flaky.evidence[0]?.quote ?? "intermittent" };
  }
  return { status: "triaged", category: rootCause.verdict, confidence: rootCause.confidence, summary: rootCause.summary };
}

export interface TeamOptions {
  concurrency?: number;
  /** Minimum confidence before a product bug goes to the bug writer. */
  bugWriterThreshold?: number;
  onProgress?: (message: string) => void;
}

export async function runTeam(run: TestRun, runner: SpecialistRunner, options: TeamOptions = {}): Promise<TeamReport> {
  const groups = groupFailures(run);
  const plan = planAssignments(groups);
  checkPlan(plan, groups);
  options.onProgress?.(`${failedTests(run).length} failures in ${groups.length} groups, ${plan.length} investigations`);

  // Investigations are independent: run them in parallel, a few at a time.
  const findings = new Map<string, { flaky?: FlakyFinding; rootCause?: RootCauseFinding; failed?: string }>();
  const queue = [...plan];
  async function worker() {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const group = groups.find((g) => g.id === next!.groupId)!;
      const specialist = SPECIALISTS[next.specialist];
      const brief = investigationBrief(specialist, run, group.representative, group.failureIds.length);
      const result = await runValidated<FlakyFinding | RootCauseFinding>(runner, specialist, brief);
      const entry = findings.get(group.id) ?? {};
      if (!result.ok) entry.failed = entry.failed ? `${entry.failed}; ${result.reason}` : result.reason;
      else if (next.specialist === "flaky-analyst") entry.flaky = result.value as FlakyFinding;
      else entry.rootCause = result.value as RootCauseFinding;
      findings.set(group.id, entry);
      options.onProgress?.(`${group.id} ${specialist.name}: ${result.ok ? "done" : result.reason}`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(options.concurrency ?? 4, plan.length) }, worker));

  const reports: GroupReport[] = [];
  const proposals: IssueProposal[] = [];
  for (const group of groups) {
    const f = findings.get(group.id) ?? {};
    if (!f.rootCause) {
      reports.push({ group, findings: f, outcome: { status: "not_triaged", reason: f.failed ?? "no result" } });
      continue;
    }
    const outcome = decide(f.flaky, f.rootCause);
    const report: GroupReport = { group, findings: f, outcome };

    // The gate in code (lesson 35): the bug writer only runs for a validated, undisputed product bug.
    // It runs one group at a time and sees this run's earlier proposals: groups that code split by
    // symptom can share one root cause, and one cause must become one proposal.
    if (outcome.status === "triaged" && outcome.category === "product_bug" && outcome.confidence >= (options.bugWriterThreshold ?? 0.6)) {
      const brief = bugBrief(f.rootCause, group.representative, group.failureIds.length, proposals);
      const draft = await runValidated<BugDraft>(runner, SPECIALISTS["bug-writer"], brief);
      if (draft.ok) {
        report.bugDraft = draft.value;
        const sameRun = proposals.find((p) => p.key === draft.value.duplicateOf);
        if (sameRun) {
          sameRun.body += `\n\nAlso affects: ${group.failureIds.join(", ")} (${group.signature})`;
        } else if (!draft.value.duplicateOf) {
          // The proposal is recorded by code, from a validated draft. Nothing is filed without a human.
          proposals.push({
            key: `proposal-${group.representative.id}`,
            testId: group.representative.id,
            title: draft.value.title,
            body: draft.value.body,
            evidence: draft.value.evidence,
            labels: draft.value.labels,
          });
        }
      }
    }
    reports.push(report);
  }

  const accountedFor = new Set(reports.flatMap((r) => r.group.failureIds));
  const missing = failedTests(run).filter((t) => !accountedFor.has(t.id));
  if (missing.length) throw new Error(`Report does not account for: ${missing.map((t) => t.id).join(", ")}`);
  return { run, groups: reports, proposals, accountedFor };
}
