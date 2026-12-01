import { query } from "@anthropic-ai/claude-agent-sdk";
import * as z from "zod/v4";
import { runToolLoop, scopedRunner, type LoopOptions, type ToolRunner } from "../agent.js";
import type { MessagesClient } from "../triage.js";
import type { SpecialistRunner } from "./coordinator.js";

/** Specialists on the Messages API, with our own loop from module 4 and only their own tools. */
export function apiSpecialistRunner(client: MessagesClient, tools: ToolRunner, options: LoopOptions = {}): SpecialistRunner {
  return {
    async run(specialist, brief) {
      const result = await runToolLoop(
        client,
        {
          system: specialist.prompt,
          prompt: brief,
          runner: scopedRunner(tools, specialist.tools),
          submit: { name: "submit_finding", description: "Submit your result. Call it exactly once.", schema: specialist.schema },
        },
        options,
      );
      return result.status === "done" ? { status: "done", output: result.output } : { status: "failed", reason: result.reason };
    },
  };
}

/**
 * The JSON schema for the Agent SDK's outputFormat. Zod marks its schemas as draft 2020-12 with a
 * "$schema" key, and Claude Code's validator rejects that reference ("no schema with key or ref"):
 * the first real --sdk run failed on it for every specialist. The schema itself is fine without the marker.
 */
export function sdkOutputSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _marker, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return rest;
}

/**
 * Specialists on the Agent SDK (lesson 34): the SDK runs the loop, connects testpilot-mcp
 * and returns structured output. We still decide the tools, the brief and the output contract,
 * and the coordinator still validates the result.
 */
export function sdkSpecialistRunner(options: { model?: string; maxTurns?: number } = {}): SpecialistRunner {
  return {
    async run(specialist, brief) {
      let outcome: { status: "done"; output: unknown } | { status: "failed"; reason: string } = { status: "failed", reason: "no result" };
      for await (const message of query({
        prompt: brief.replace("call submit_finding with", "return"),
        options: {
          systemPrompt: specialist.prompt,
          model: options.model,
          mcpServers: { testpilot: { command: process.execPath, args: ["--import", "tsx", "mcp/server.ts"] } },
          tools: [], // no built-in tools: no shell, no file access
          allowedTools: specialist.tools.map((t) => `mcp__testpilot__${t}`),
          permissionMode: "dontAsk", // anything not allowed is denied, never asked
          settingSources: [], // ignore local Claude Code settings and CLAUDE.md
          maxTurns: options.maxTurns ?? 8,
          outputFormat: { type: "json_schema", schema: sdkOutputSchema(specialist.schema) },
        },
      })) {
        if (message.type !== "result") continue;
        outcome =
          message.subtype === "success" && !message.is_error
            ? { status: "done", output: message.structured_output }
            : { status: "failed", reason: message.subtype === "success" ? "API error" : message.subtype };
      }
      return outcome;
    },
  };
}
