import type Anthropic from "@anthropic-ai/sdk";
import type { MessageParam } from "@anthropic-ai/sdk/resources/messages";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { SYSTEM_PROMPT, buildTriageMessage } from "./prompt.js";
import { failureRate } from "./runs.js";
import { triageResultSchema, type TriageResult } from "./schema.js";
import type { TestResult, TestRun } from "./types.js";

export const DEFAULT_MODEL = "claude-sonnet-5-5";

/** The part of the Anthropic client TestPilot uses. Tests pass a fake with the same shape. */
export type MessagesClient = Pick<Anthropic, "messages">;

export interface TriageOptions {
  model?: string;
  maxTokens?: number;
}

/** State of a retry after a verdict broke a rule. Callers never pass this. */
export interface RetryState {
  attempt: number;
  previous: TriageResult;
  feedback: string;
}

/**
 * Rules the model must not break, checked in code.
 * Returns feedback for the model when the verdict breaks a rule, or null when it is fine.
 */
export function checkVerdict(result: TestResult, triage: TriageResult): string | null {
  if (triage.category === "flaky" && failureRate(result) === 0) {
    return (
      "You answered flaky, but this test has no failures in its history (failure_rate_in_history 0.00). " +
      "Flaky requires earlier intermittent failures. Choose another category, or unknown if the evidence is not enough."
    );
  }
  return null;
}

/** Asks Claude to triage one failed test and returns a validated result that follows the rules. */
export async function triageFailure(
  client: MessagesClient,
  run: TestRun,
  result: TestResult,
  options: TriageOptions = {},
  retry?: RetryState,
): Promise<TriageResult> {
  const messages: MessageParam[] = [{ role: "user", content: buildTriageMessage(run, result) }];
  if (retry) {
    // Show the model its own rejected answer and why it was rejected.
    messages.push({ role: "assistant", content: JSON.stringify(retry.previous) });
    messages.push({ role: "user", content: retry.feedback });
  }

  const message = await client.messages.parse({
    // `||` and not `??`: an empty TESTPILOT_MODEL= in .env must also fall back to the default.
    model: options.model || DEFAULT_MODEL,
    // Room for thinking plus the JSON. Too low and the JSON is cut off mid-string: the parse fails.
    max_tokens: options.maxTokens ?? 4096,
    system: SYSTEM_PROMPT,
    messages,
    output_config: { format: zodOutputFormat(triageResultSchema) },
  });

  // Do not trust the parse helper alone: validate again so a schema change can never slip through.
  const parsed = triageResultSchema.safeParse(message.parsed_output);
  if (!parsed.success) {
    throw new Error(`Triage for ${result.id} did not match the schema: ${parsed.error.message}`);
  }
  const triage = parsed.data;

  const feedback = checkVerdict(result, triage);
  if (feedback === null) return triage;

  const attempt = retry?.attempt ?? 0;
  if (attempt >= 1) {
    // One retry, then fail safe: never loop, never pass on a verdict that breaks the rule.
    return {
      ...triage,
      category: "unknown",
      confidence: 0,
      summary: "Model said flaky twice without any failure history; needs a human.",
    };
  }
  return triageFailure(client, run, result, options, { attempt: attempt + 1, previous: triage, feedback });
}
