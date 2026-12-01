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

/** Only the tools a role may use: everything else is not even offered to the model (lesson 37). */
export function scopedRunner(runner: ToolRunner, allowed: string[]): ToolRunner {
  return {
    definitions: async () => (await runner.definitions()).filter((t) => allowed.includes(t.name)),
    run: (name, input) =>
      allowed.includes(name)
        ? runner.run(name, input)
        : Promise.resolve({
            isError: true,
            text: JSON.stringify({ error: "permission", message: `${name} is not available to this agent.`, retryable: false, suggestion: `Use only: ${allowed.join(", ")}.` }),
          }),
    proposals: () => runner.proposals(),
  };
}

export interface ToolCall {
  name: string;
  input: unknown;
  isError: boolean;
  ms: number;
}

export type LoopResult<T> =
  | { status: "done"; output: T; toolCalls: ToolCall[] }
  | { status: "not_triaged"; reason: string; toolCalls: ToolCall[] };

export interface LoopOptions {
  model?: string;
  maxTokens?: number;
  /** Model turns before the loop gives up. */
  maxSteps?: number;
}

/**
 * The agent loop from lesson 27, for any agent: send, run tools, send back,
 * until the model calls its submit tool with output that passes the schema.
 */
export async function runToolLoop<T>(
  client: MessagesClient,
  agent: {
    system: string;
    prompt: string;
    runner: ToolRunner;
    submit: { name: string; description: string; schema: z.ZodType<T> };
  },
  options: LoopOptions = {},
): Promise<LoopResult<T>> {
  const maxSteps = options.maxSteps ?? 8;
  const submitTool = {
    name: agent.submit.name,
    description: agent.submit.description,
    input_schema: z.toJSONSchema(agent.submit.schema) as { type: "object" },
  };
  const tools = [...(await agent.runner.definitions()), submitTool];
  const messages: MessageParam[] = [{ role: "user", content: agent.prompt }];
  const toolCalls: ToolCall[] = [];
  const stop = (reason: string): LoopResult<T> => ({ status: "not_triaged", reason, toolCalls });

  for (let step = 0; step < maxSteps; step++) {
    const reply = await client.messages.create({
      model: options.model || DEFAULT_MODEL,
      max_tokens: options.maxTokens ?? 4096,
      system: agent.system,
      tools,
      messages: [...messages],
    });
    // Push the assistant turn unchanged: the tool results refer to its tool_use ids.
    messages.push({ role: "assistant", content: reply.content as ContentBlockParam[] });

    // Decide from stop_reason, never from the text.
    if (reply.stop_reason === "max_tokens") return stop("answer cut off at max_tokens");
    if (reply.stop_reason === "refusal") return stop("the model declined to answer");
    if (reply.stop_reason !== "tool_use") return stop(`stopped (${reply.stop_reason}) without calling ${agent.submit.name}`);

    const results: ToolResultBlockParam[] = [];
    for (const block of reply.content) {
      if (block.type !== "tool_use") continue;
      if (block.name === agent.submit.name) {
        const parsed = agent.submit.schema.safeParse(block.input);
        if (parsed.success) return { status: "done", output: parsed.data, toolCalls };
        results.push({
          type: "tool_result",
          tool_use_id: block.id,
          is_error: true,
          content: JSON.stringify({ error: "validation", message: parsed.error.message, retryable: true, suggestion: `Fix the output and call ${agent.submit.name} again.` }),
        });
        continue;
      }
      const started = Date.now();
      const outcome = await agent.runner.run(block.name, block.input);
      toolCalls.push({ name: block.name, input: block.input, isError: outcome.isError, ms: Date.now() - started });
      // Every tool_use gets a result with the matching id, all in one user message.
      results.push({ type: "tool_result", tool_use_id: block.id, is_error: outcome.isError, content: outcome.text });
    }
    messages.push({ role: "user", content: results });
  }
  return stop(`step limit reached after ${toolCalls.length} tool calls`);
}

export type AgentResult =
  | { status: "triaged"; verdict: TriageResult; toolCalls: ToolCall[]; proposals: IssueProposal[] }
  // "Not triaged" means we could not look. It is never turned into the category "unknown" (lesson 40).
  | { status: "not_triaged"; reason: string; toolCalls: ToolCall[]; proposals: IssueProposal[] };

const TOOL_INSTRUCTIONS =
  "\n\nYou can use tools to fetch more evidence: history, the full log, the commit diff and existing issues. " +
  "Fetch only what you need. Quote tool results exactly in the evidence. Finish by calling submit_verdict.";

/** Single-agent triage with tools (module 4). */
export async function triageWithTools(
  client: MessagesClient,
  run: TestRun,
  failure: TestResult,
  runner: ToolRunner,
  options: LoopOptions = {},
): Promise<AgentResult> {
  const result = await runToolLoop(
    client,
    {
      system: SYSTEM_PROMPT,
      prompt: buildTriageMessage(run, failure) + TOOL_INSTRUCTIONS,
      runner,
      submit: {
        name: "submit_verdict",
        description: "Submit the final triage verdict. Call it exactly once, when the evidence is enough to decide (or to say unknown).",
        schema: triageResultSchema,
      },
    },
    options,
  );
  return result.status === "done"
    ? { status: "triaged", verdict: result.output, toolCalls: result.toolCalls, proposals: runner.proposals() }
    : { ...result, proposals: runner.proposals() };
}
