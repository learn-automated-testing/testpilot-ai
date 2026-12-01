import type { ContentBlockParam, MessageParam, ToolResultBlockParam } from "@anthropic-ai/sdk/resources/messages";
import * as z from "zod/v4";
import { SYSTEM_PROMPT, buildTriageMessage } from "./prompt.js";
import { triageResultSchema, type TriageResult } from "./schema.js";
import { apiTools, runTool, type IssueProposal, type ToolContext, type ToolDefinition, type ToolOutcome } from "./tools/toolbox.js";
import { DEFAULT_MODEL, type MessagesClient } from "./triage.js";
import type { TestResult, TestRun } from "./types.js";

/** How the loop reaches tools: directly in this process, or through an MCP server (lesson 30). */
export interface ToolRunner {
  definitions(): Promise<{ name: string; description?: string; input_schema: { type: "object" } }[]>;
  run(name: string, input: unknown): Promise<ToolOutcome>;
  proposals(): IssueProposal[];
}

export function localRunner(tools: ToolDefinition[], ctx: ToolContext): ToolRunner {
  return {
    definitions: async () => apiTools(tools),
    run: (name, input) => runTool(tools, name, input, ctx),
    proposals: () => ctx.proposals,
  };
}

export interface ToolCall {
  name: string;
  input: unknown;
  isError: boolean;
  ms: number;
}

export type AgentResult =
  | { status: "triaged"; verdict: TriageResult; toolCalls: ToolCall[]; proposals: IssueProposal[] }
  // "Not triaged" means we could not look. It is never turned into the category "unknown" (lesson 40).
  | { status: "not_triaged"; reason: string; toolCalls: ToolCall[]; proposals: IssueProposal[] };

export interface AgentOptions {
  model?: string;
  maxTokens?: number;
  /** Model turns before the loop gives up. */
  maxSteps?: number;
}

/** A tool that only exists inside this loop: its input IS the verdict (lessons 9 and 27). */
const SUBMIT_VERDICT = {
  name: "submit_verdict",
  description: "Submit the final triage verdict. Call it exactly once, when the evidence is enough to decide (or to say unknown).",
  input_schema: z.toJSONSchema(triageResultSchema) as { type: "object" },
};

const TOOL_INSTRUCTIONS =
  "\n\nYou can use tools to fetch more evidence: history, the full log, the commit diff and existing issues. " +
  "Fetch only what you need. Quote tool results exactly in the evidence. Finish by calling submit_verdict.";

export async function triageWithTools(
  client: MessagesClient,
  run: TestRun,
  failure: TestResult,
  runner: ToolRunner,
  options: AgentOptions = {},
): Promise<AgentResult> {
  const maxSteps = options.maxSteps ?? 8;
  const tools = [...(await runner.definitions()), SUBMIT_VERDICT];
  const messages: MessageParam[] = [{ role: "user", content: buildTriageMessage(run, failure) + TOOL_INSTRUCTIONS }];
  const toolCalls: ToolCall[] = [];
  const done = (reason: string): AgentResult => ({ status: "not_triaged", reason, toolCalls, proposals: runner.proposals() });

  for (let step = 0; step < maxSteps; step++) {
    const reply = await client.messages.create({
      model: options.model || DEFAULT_MODEL,
      max_tokens: options.maxTokens ?? 4096,
      system: SYSTEM_PROMPT,
      tools,
      messages: [...messages],
    });
    // Push the assistant turn unchanged: the tool results refer to its tool_use ids.
    messages.push({ role: "assistant", content: reply.content as ContentBlockParam[] });

    // Decide from stop_reason, never from the text.
    if (reply.stop_reason === "max_tokens") return done("answer cut off at max_tokens");
    if (reply.stop_reason === "refusal") return done("the model declined to answer");
    if (reply.stop_reason !== "tool_use") return done(`stopped (${reply.stop_reason}) without calling submit_verdict`);

    const results: ToolResultBlockParam[] = [];
    for (const block of reply.content) {
      if (block.type !== "tool_use") continue;
      if (block.name === SUBMIT_VERDICT.name) {
        const parsed = triageResultSchema.safeParse(block.input);
        if (parsed.success) return { status: "triaged", verdict: parsed.data, toolCalls, proposals: runner.proposals() };
        results.push({
          type: "tool_result",
          tool_use_id: block.id,
          is_error: true,
          content: JSON.stringify({ error: "validation", message: parsed.error.message, retryable: true, suggestion: "Fix the verdict and call submit_verdict again." }),
        });
        continue;
      }
      const started = Date.now();
      const outcome = await runner.run(block.name, block.input);
      toolCalls.push({ name: block.name, input: block.input, isError: outcome.isError, ms: Date.now() - started });
      // Every tool_use gets a result with the matching id, all in one user message.
      results.push({ type: "tool_result", tool_use_id: block.id, is_error: outcome.isError, content: outcome.text });
    }
    messages.push({ role: "user", content: results });
  }
  return done(`step limit reached after ${toolCalls.length} tool calls`);
}
