import { failureRate } from "./runs.js";
import type { TestResult, TestRun } from "./types.js";

export const SYSTEM_PROMPT = `You are TestPilot, an assistant that helps a QA team triage failed automated tests.

For each failed test you get the error, stack trace, captured log lines and the recent history of that test.
Decide the most likely cause:
- product_bug: the application behaves wrongly; the test is right.
- test_bug: the test itself is wrong (bad selector, outdated expectation, wrong test data).
- flaky: the test fails intermittently without a code change (timing, ordering, shared state).
- environment: infrastructure is the cause (network, service down, out of memory, missing secret).
- unknown: the evidence does not support any category well.

Rate the severity, assuming the failure is real:
- blocker: the release cannot ship (checkout, payment, login, data loss).
- major: an important feature is broken, but there is a workaround.
- minor: cosmetic or rarely used.

Rules:
- Base every conclusion on the evidence you were given. Quote it exactly in "evidence".
- Prefer "unknown" with low confidence over a confident guess.
- Never invent log lines, ticket numbers or code that is not in the input.`;

/** Builds the user message for one failure. Data goes in XML tags so instructions and evidence never mix. */
export function buildTriageMessage(run: TestRun, result: TestResult): string {
  const lines = [
    "<run>",
    `pipeline: ${run.pipeline}`,
    `branch: ${run.branch}`,
    `commit: ${run.commit}`,
    `environment: ${run.environment}`,
    "</run>",
    "<test>",
    `id: ${result.id}`,
    `file: ${result.file}`,
    `name: ${result.name}`,
    `duration_ms: ${result.durationMs}`,
    `retries: ${result.retries}`,
    `history (newest first): ${result.history.join(", ") || "none"}`,
    `failure_rate_in_history: ${failureRate(result).toFixed(2)}`,
    "</test>",
    "<error>",
    result.error?.message ?? "(no error message)",
    result.error?.stack ?? "",
    "</error>",
    "<log>",
    ...(result.log ?? ["(no log captured)"]),
    "</log>",
    "",
    "Triage this failure.",
  ];
  return lines.join("\n");
}
