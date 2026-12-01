/**
 * Escalation as data (lesson 55): specific, testable rules owned by the team, not the model's mood.
 * An escalation is a structured request with the evidence and the decision a human has to make.
 */

export type EscalationReason =
  | "suspected_product_bug_on_release_branch"
  | "agents_disagree"
  | "unsupported_evidence"
  | "unexplained_repeated_failure"
  | "gate_blocked";

export interface Escalation {
  groupId: string;
  testIds: string[];
  reason: EscalationReason;
  evidence: string[];
  decision: string;
  options: string[];
}

export interface EscalationInput {
  groupId: string;
  testIds: string[];
  status: "triaged" | "disputed" | "not_triaged";
  category?: string;
  /** Failures in the representative's history; repeated unknowns deserve a human. */
  historyFailures: number;
  evidence: string[];
  unsupportedQuotes: string[];
  gateBlocked?: string;
}

export interface EscalationContext {
  branch: string;
  /** Branches where a wrong call is expensive. Default: main and release/*. */
  releaseBranches?: RegExp;
}

export function shouldEscalate(input: EscalationInput, context: EscalationContext): Escalation | null {
  // Copies: an escalation's test list may grow (one root cause, one escalation); the group's own list must not.
  const base = { groupId: input.groupId, testIds: [...input.testIds], evidence: input.evidence.slice(0, 4) };
  const release = context.releaseBranches ?? /^(main|release\/.+)$/;

  if (input.status === "disputed") {
    return { ...base, reason: "agents_disagree", decision: "Decide which finding the evidence supports; the two lead to different actions.", options: ["first finding", "second finding", "investigate further"] };
  }
  if (input.unsupportedQuotes.length) {
    return { ...base, evidence: input.unsupportedQuotes, reason: "unsupported_evidence", decision: "These quotes are not in any source the agent saw. Check the verdict before anyone acts on it.", options: ["verdict holds", "verdict is wrong"] };
  }
  if (input.gateBlocked) {
    return { ...base, evidence: [input.gateBlocked], reason: "gate_blocked", decision: "A gate blocked a proposal. Check whether the process or the data is wrong.", options: ["fix the data", "propose manually", "ignore"] };
  }
  if (input.status === "triaged" && input.category === "product_bug" && release.test(context.branch)) {
    return { ...base, reason: "suspected_product_bug_on_release_branch", decision: `Confirm the regression on ${context.branch} and decide whether it blocks the release.`, options: ["block release", "ship with known issue", "not a bug"] };
  }
  if (input.status === "triaged" && input.category === "unknown" && (input.historyFailures > 0 || input.testIds.length > 1)) {
    return { ...base, reason: "unexplained_repeated_failure", decision: "Nobody can explain this failure and it keeps happening. Someone with context should look.", options: ["assign an owner", "quarantine with a ticket"] };
  }
  // Not escalated: flaky within its history, environment, a clear test bug, a one-off unknown.
  return null;
}
