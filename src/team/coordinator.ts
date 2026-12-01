import { failedTests, failureRate } from "../runs.js";
import type { IssueProposal } from "../tools/toolbox.js";
import { Tracer, fingerprint, type TraceScope } from "../trace.js";
import type { TestRun } from "../types.js";
import { shouldEscalate, type Escalation } from "./escalation.js";
import { quotesIn, unsupportedQuotes } from "./evidence.js";
import { groupFailures, type FailureGroup } from "./grouping.js";
import type { BugDraft, FlakyFinding, RootCauseFinding } from "./schemas.js";
import { SPECIALISTS, bugBrief, investigationBrief, type Specialist, type SpecialistName } from "./specialists.js";

/** Runs one specialist on one brief. Implemented with the Messages API or the Agent SDK (see runners.ts). */
export interface SpecialistRunner {
  run(specialist: Specialist, brief: string, ctx?: SpecialistContext): Promise<SpecialistResult>;
}

export interface SpecialistContext {
  trace?: TraceScope;
  runId?: string;
  testId?: string;
}

/** What the specialist returned, what it was shown (for the quote check) and which tools it called (for the gates). */
export type SpecialistResult =
  | { status: "done"; output: unknown; sources?: string[]; toolCalls?: string[] }
  | { status: "failed"; reason: string; sources?: string[]; toolCalls?: string[] };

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
  /** Quotes still not found in any source after one retry: the verdict needs review (lesson 58). */
  unsupportedQuotes: string[];
  /** Why the bug-proposal gate said no, if it did (lesson 54). */
  gateBlocked?: string;
  escalation?: Escalation;
}

export interface TeamReport {
  run: TestRun;
  groups: GroupReport[];
  proposals: IssueProposal[];
  /** Every failed test id, each accounted for exactly once. */
  accountedFor: Set<string>;
  escalations: Escalation[];
  traceId: string;
}

interface Validated<T> {
  ok: true;
  value: T;
  unsupported: string[];
  toolCalls: string[];
}

/**
 * One retry with feedback, then give up (lessons 10, 38, 40). Two checks, both in code:
 * the result must match the schema, and every quoted piece of evidence must appear in what
 * the specialist was shown (lesson 58). A quote that is still unsupported after the retry
 * keeps the finding but flags it for review.
 */
async function runValidated<T>(
  runner: SpecialistRunner,
  specialist: Specialist,
  brief: string,
  ctx: SpecialistContext,
): Promise<Validated<T> | { ok: false; reason: string }> {
  const trace = ctx.trace ?? (() => {});
  let feedback = "";
  let lastReason = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    const sent = brief + feedback;
    trace({ event: "handoff", to: specialist.name, attempt, briefVersion: fingerprint(sent), briefChars: sent.length });
    let result: SpecialistResult;
    try {
      result = await runner.run(specialist, sent, ctx);
    } catch (error) {
      result = { status: "failed", reason: error instanceof Error ? error.message : String(error) };
    }
    if (result.status === "failed") {
      lastReason = result.reason;
      trace({ event: "finding", attempt, valid: false, reason: result.reason });
      feedback = `\n\nYour previous attempt failed: ${result.reason}. Finish within the step limit and return the result schema.`;
      continue;
    }
    const parsed = specialist.schema.safeParse(result.output);
    if (!parsed.success) {
      lastReason = `invalid result (${parsed.error.issues.map((i) => i.path.join(".") || "result").join(", ")})`;
      trace({ event: "finding", attempt, valid: false, reason: lastReason });
      feedback = `\n\nYour previous result was rejected: ${parsed.error.message}. Return a result that matches the schema exactly.`;
      continue;
    }
    // Check against the original brief, not `sent`: the feedback itself repeats the rejected quotes.
    const unsupported = unsupportedQuotes(quotesIn(parsed.data), [brief, ...(result.sources ?? []).filter((s) => s !== sent)]);
    trace({ event: "finding", attempt, valid: true, result: parsed.data, unsupportedQuotes: unsupported });
    if (unsupported.length && attempt === 1) {
      feedback = `\n\nThese quotes do not appear in the evidence or in any tool result you received: ${unsupported.map((q) => JSON.stringify(q)).join("; ")}. Quote exactly, or leave the claim out.`;
      continue;
    }
    return { ok: true, value: parsed.data as T, unsupported, toolCalls: result.toolCalls ?? [] };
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
  /** Where trace events go (lesson 60). Default: kept in memory on the report. */
  tracer?: Tracer;
  /** Branches where a suspected product bug goes to a human (lesson 55). */
  releaseBranches?: RegExp;
  /** Minimum confidence before a product bug goes to the bug writer. */
  bugWriterThreshold?: number;
  onProgress?: (message: string) => void;
}

export async function runTeam(run: TestRun, runner: SpecialistRunner, options: TeamOptions = {}): Promise<TeamReport> {
  const tracer = options.tracer ?? new Tracer(`${run.id}-${Date.now()}`);
  const groups = groupFailures(run);
  const plan = planAssignments(groups);
  checkPlan(plan, groups);
  tracer.log({ event: "run_start", runId: run.id, branch: run.branch, commit: run.commit, groups: groups.map((g) => ({ id: g.id, testIds: g.failureIds })) });
  options.onProgress?.(`${failedTests(run).length} failures in ${groups.length} groups, ${plan.length} investigations · trace ${tracer.traceId}`);

  // Investigations are independent: run them in parallel, a few at a time.
  type Entry = { flaky?: FlakyFinding; rootCause?: RootCauseFinding; failed?: string; unsupported: string[]; historyCalled: boolean };
  const findings = new Map<string, Entry>();
  const queue = [...plan];
  async function worker() {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const group = groups.find((g) => g.id === next!.groupId)!;
      const specialist = SPECIALISTS[next.specialist];
      const testId = group.representative.id;
      const ctx: SpecialistContext = { trace: tracer.scope({ agent: specialist.name, groupId: group.id, testId }), runId: run.id, testId };
      const brief = investigationBrief(specialist, run, group.representative, group.failureIds.length);
      const result = await runValidated<FlakyFinding | RootCauseFinding>(runner, specialist, brief, ctx);
      const entry = findings.get(group.id) ?? { unsupported: [], historyCalled: false };
      if (!result.ok) entry.failed = entry.failed ? `${entry.failed}; ${result.reason}` : result.reason;
      else {
        if (next.specialist === "flaky-analyst") entry.flaky = result.value as FlakyFinding;
        else entry.rootCause = result.value as RootCauseFinding;
        entry.unsupported.push(...result.unsupported);
        if (result.toolCalls.includes(`get_test_history:${testId}`)) entry.historyCalled = true;
      }
      findings.set(group.id, entry);
      options.onProgress?.(`${group.id} ${specialist.name}: ${result.ok ? (result.unsupported.length ? "done, unsupported quote" : "done") : result.reason}`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(options.concurrency ?? 4, plan.length) }, worker));

  const reports: GroupReport[] = [];
  const proposals: IssueProposal[] = [];
  for (const group of groups) {
    const f = findings.get(group.id) ?? { unsupported: [], historyCalled: false };
    const testId = group.representative.id;
    const trace = tracer.scope({ agent: "coordinator", groupId: group.id, testId });
    let report: GroupReport;
    if (!f.rootCause) {
      report = { group, findings: f, unsupportedQuotes: [], outcome: { status: "not_triaged", reason: f.failed ?? "no result" } };
    } else {
      const outcome = decide(f.flaky, f.rootCause);
      report = { group, findings: { flaky: f.flaky, rootCause: f.rootCause }, outcome, unsupportedQuotes: f.unsupported };

      // The bug writer only runs for a validated, undisputed, well-supported product bug (lesson 35).
      if (
        outcome.status === "triaged" &&
        outcome.category === "product_bug" &&
        outcome.confidence >= (options.bugWriterThreshold ?? 0.6) &&
        f.unsupported.length === 0
      ) {
        const ctx: SpecialistContext = { trace: tracer.scope({ agent: "bug-writer", groupId: group.id, testId }), runId: run.id, testId };
        const brief = bugBrief(f.rootCause, group.representative, group.failureIds.length, proposals);
        const draft = await runValidated<BugDraft>(runner, SPECIALISTS["bug-writer"], brief, ctx);
        if (draft.ok) {
          report.bugDraft = draft.value;
          // The gate (lesson 54), checked in code before anything is proposed: history known,
          // an existing ticket searched for, a validated product_bug finding.
          const missing: string[] = [];
          if (!f.historyCalled && group.representative.history.length === 0) missing.push("no test history was available or checked");
          if (!draft.toolCalls.some((c) => c.startsWith("search_issues"))) missing.push("the bug writer did not search for an existing ticket");
          // Every claim in a bug report must map to the finding's evidence (lesson 58).
          if (draft.unsupported.length) missing.push(`the draft quotes text that is not in the finding: ${draft.unsupported.map((q) => JSON.stringify(q)).join("; ")}`);
          trace({ event: "gate", gate: "bug_proposal", allowed: missing.length === 0, missing });
          const sameRun = proposals.find((p) => p.key === draft.value.duplicateOf);
          if (missing.length) {
            report.gateBlocked = missing.join("; ");
          } else if (sameRun) {
            sameRun.body += `\n\nAlso affects: ${group.failureIds.join(", ")} (${group.signature})`;
          } else if (!draft.value.duplicateOf) {
            // The proposal is recorded by code, from a validated draft. Nothing is filed without a human.
            proposals.push({
              key: `proposal-${testId}`,
              testId,
              title: draft.value.title,
              body: draft.value.body,
              evidence: draft.value.evidence,
              labels: draft.value.labels,
            });
          }
        }
      }
    }

    const evidence = [...(report.findings.rootCause?.evidence ?? []), ...(report.findings.flaky?.evidence ?? [])].map((e) => `[${e.source}: ${e.reference}] ${e.quote}`);
    trace({
      event: "verdict",
      testIds: group.failureIds,
      status: report.outcome.status,
      category: report.outcome.status === "triaged" ? report.outcome.category : undefined,
      confidence: report.outcome.status === "triaged" ? report.outcome.confidence : undefined,
      evidence,
      unsupportedQuotes: report.unsupportedQuotes,
    });
    const escalation = shouldEscalate(
      {
        groupId: group.id,
        testIds: group.failureIds,
        status: report.outcome.status,
        category: report.outcome.status === "triaged" ? report.outcome.category : undefined,
        historyFailures: group.representative.history.filter((h) => h === "failed").length,
        evidence,
        unsupportedQuotes: report.unsupportedQuotes,
        gateBlocked: report.gateBlocked,
      },
      { branch: run.branch, releaseBranches: options.releaseBranches },
    );
    // One root cause, one escalation: a group whose bug points to an earlier proposal in this run joins that escalation.
    const sharedWith = report.bugDraft?.duplicateOf ? reports.find((r) => r.escalation && `proposal-${r.group.representative.id}` === report.bugDraft!.duplicateOf) : undefined;
    if (escalation && sharedWith?.escalation && escalation.reason === sharedWith.escalation.reason) {
      sharedWith.escalation.testIds.push(...group.failureIds);
      trace({ event: "escalation", joined: sharedWith.group.id, reason: escalation.reason });
    } else if (escalation) {
      report.escalation = escalation;
      trace({ event: "escalation", ...escalation });
    }
    reports.push(report);
  }

  const accountedFor = new Set(reports.flatMap((r) => r.group.failureIds));
  const missing = failedTests(run).filter((t) => !accountedFor.has(t.id));
  if (missing.length) throw new Error(`Report does not account for: ${missing.map((t) => t.id).join(", ")}`);
  const escalations = reports.flatMap((r) => (r.escalation ? [r.escalation] : []));
  tracer.log({ event: "run_end", runId: run.id, triaged: reports.filter((r) => r.outcome.status === "triaged").length, escalations: escalations.length, proposals: proposals.length });
  return { run, groups: reports, proposals, accountedFor, escalations, traceId: tracer.traceId };
}
