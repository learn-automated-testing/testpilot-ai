import type Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { SYSTEM_PROMPT, buildTriageMessage } from "./prompt.js";
import { triageResultSchema, type TriageResult } from "./schema.js";
import type { TestResult, TestRun } from "./types.js";

export const DEFAULT_MODEL = "claude-sonnet-5-5";

/** The part of the Anthropic client TestPilot uses. Tests pass a fake with the same shape. */
export type MessagesClient = Pick<Anthropic, "messages">;

export interface TriageOptions {
  model?: string;
  maxTokens?: number;
}

/** Asks Claude to triage one failed test and returns a validated result. */
export async function triageFailure(
  client: MessagesClient,
  run: TestRun,
  result: TestResult,
  options: TriageOptions = {},
): Promise<TriageResult> {
  const message = await client.messages.parse({
    // `||` and not `??`: an empty TESTPILOT_MODEL= in .env must also fall back to the default.
    model: options.model || DEFAULT_MODEL,
    // Room for thinking plus the JSON. Too low and the JSON is cut off mid-string: the parse fails.
    max_tokens: options.maxTokens ?? 4096,
    system: SYSTEM_PROMPT,
    messages: [{ role: "user", content: buildTriageMessage(run, result) }],
    output_config: { format: zodOutputFormat(triageResultSchema) },
  });

  // Do not trust the parse helper alone: validate again so a schema change can never slip through.
  const parsed = triageResultSchema.safeParse(message.parsed_output);
  if (!parsed.success) {
    throw new Error(`Triage for ${result.id} did not match the schema: ${parsed.error.message}`);
  }
  return parsed.data;
}
