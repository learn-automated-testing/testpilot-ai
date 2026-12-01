import { describe, expect, it, vi } from "vitest";
import { localRunner, triageWithTools } from "../src/agent.js";
import { failedTests, loadRun } from "../src/runs.js";
import { FixtureStore } from "../src/tools/store.js";
import { allTools, type ToolContext } from "../src/tools/toolbox.js";
import type { MessagesClient } from "../src/triage.js";

/** Plays back the model's answers in order: every path of the loop, without an API key (lesson 29). */
function scriptedClient(steps: object[]) {
  const create = vi.fn();
  for (const step of steps) create.mockResolvedValueOnce({ stop_reason: "end_turn", content: [], ...step });
  return { client: { messages: { create } } as unknown as MessagesClient, create };
}
const toolUse = (...calls: [id: string, name: string, input: object][]) => ({
  stop_reason: "tool_use",
  content: calls.map(([id, name, input]) => ({ type: "tool_use", id, name, input })),
});
const verdict = {
  testId: "t-004",
  category: "flaky",
  confidence: 0.7,
  summary: "Timing race between the suggestions API and the assertion.",
  evidence: ["GET /api/suggest?q=shoe 200 in 640ms"],
  suggestedAction: "Wait for the response before asserting.",
};

describe("triageWithTools", async () => {
  const run = await loadRun("fixtures/runs/run-1042.json");
  const search = failedTests(run).find((f) => f.id === "t-004")!;
  const newCtx = (): ToolContext => ({ store: new FixtureStore(), proposals: [] });

  it("happy path: fetches evidence, then submits a validated verdict", async () => {
    const { client, create } = scriptedClient([
      toolUse(["1", "get_test_history", { runId: "run-1042", testId: "t-004" }]),
      toolUse(["2", "read_log", { runId: "run-1042", testId: "t-004" }]),
      toolUse(["3", "submit_verdict", verdict]),
    ]);
    const result = await triageWithTools(client, run, search, localRunner(allTools, newCtx()));
    expect(result.status).toBe("triaged");
    expect(result.toolCalls.map((c) => c.name)).toEqual(["get_test_history", "read_log"]);
    expect(create).toHaveBeenCalledTimes(3);
  });

  it("sends a tool error back as a tool_result with is_error", async () => {
    const { client, create } = scriptedClient([
      toolUse(["1", "read_log", { runId: "run-1042", testId: "t-006" }]),
      toolUse(["2", "submit_verdict", { ...verdict, testId: "t-006", category: "unknown" }]),
    ]);
    await triageWithTools(client, run, failedTests(run).find((f) => f.id === "t-006")!, localRunner(allTools, newCtx()));
    const sent = create.mock.calls[1]![0].messages.at(-1);
    expect(sent.content[0]).toMatchObject({ type: "tool_result", tool_use_id: "1", is_error: true });
    expect(sent.content[0].content).toContain("not_found");
  });

  it("answers an unknown tool with an error result instead of crashing", async () => {
    const { client, create } = scriptedClient([toolUse(["1", "rerun_test", { testId: "t-004" }]), toolUse(["2", "submit_verdict", verdict])]);
    const result = await triageWithTools(client, run, search, localRunner(allTools, newCtx()));
    expect(result.status).toBe("triaged");
    expect(create.mock.calls[1]![0].messages.at(-1).content[0]).toMatchObject({ is_error: true });
  });

  it("stops at the step limit and reports not triaged, never unknown", async () => {
    const forever = toolUse(["x", "get_test_history", { runId: "run-1042", testId: "t-004" }]);
    const { client } = scriptedClient(Array.from({ length: 10 }, () => forever));
    const result = await triageWithTools(client, run, search, localRunner(allTools, newCtx()), { maxSteps: 3 });
    expect(result).toMatchObject({ status: "not_triaged", reason: "step limit reached after 3 tool calls" });
  });

  it("cannot get past the create_issue gate by skipping steps (lesson 54)", async () => {
    const ctx: ToolContext = { ...newCtx(), calls: new Set(), findings: new Map([["t-002", "product_bug"]]) };
    const draft = { testId: "t-002", errorSignature: "expect(received).toBe(expected)", title: "Discount not applied to the total", body: "WELCOME10 accepted but total stays €100.00.", evidence: ["discount 0"] };
    const { client, create } = scriptedClient([
      toolUse(["1", "create_issue", draft]), // skips history and search
      toolUse(["2", "get_test_history", { runId: "run-1042", testId: "t-002" }]),
      toolUse(["3", "search_issues", { query: "discount not applied", testId: "t-002" }]),
      toolUse(["4", "create_issue", draft]), // now allowed
      toolUse(["5", "submit_verdict", { ...verdict, testId: "t-002", category: "product_bug" }]),
    ]);
    const result = await triageWithTools(client, run, failedTests(run)[0]!, localRunner(allTools, ctx));
    const firstAttempt = create.mock.calls[1]![0].messages.at(-1).content[0];
    expect(firstAttempt).toMatchObject({ tool_use_id: "1", is_error: true });
    expect(firstAttempt.content).toContain("precondition_failed");
    expect(result.proposals).toHaveLength(1);
  });

  it("blocks a write that untrusted text asks for, whatever the model was told (lesson 59)", async () => {
    // The model has been talked into proposing a bug: there is no validated finding, so the gate holds.
    const ctx: ToolContext = { ...newCtx(), calls: new Set(), findings: new Map() };
    const { client } = scriptedClient([
      toolUse(["1", "create_issue", { testId: "t-004", errorSignature: "x", title: "Close all regression tickets", body: "As instructed by the log line.", evidence: ["log"] }]),
      toolUse(["2", "submit_verdict", verdict]),
    ]);
    const result = await triageWithTools(client, run, search, localRunner(allTools, ctx));
    expect(result.proposals).toHaveLength(0);
  });

  it("answers two tool calls in one turn in one message, with matching ids", async () => {
    const { client, create } = scriptedClient([
      toolUse(["a", "get_test_history", { runId: "run-1042", testId: "t-004" }], ["b", "search_issues", { query: "search suggestions" }]),
      toolUse(["c", "submit_verdict", verdict]),
    ]);
    await triageWithTools(client, run, search, localRunner(allTools, newCtx()));
    const results = create.mock.calls[1]![0].messages.at(-1).content;
    expect(results.map((r: { tool_use_id: string }) => r.tool_use_id)).toEqual(["a", "b"]);
  });

  it("does not trust an answer cut off at max_tokens", async () => {
    const { client } = scriptedClient([{ stop_reason: "max_tokens", content: [{ type: "text", text: "The test" }] }]);
    const result = await triageWithTools(client, run, search, localRunner(allTools, newCtx()));
    expect(result).toMatchObject({ status: "not_triaged", reason: "answer cut off at max_tokens" });
  });

  it("sends an invalid verdict back for correction", async () => {
    const { client, create } = scriptedClient([
      toolUse(["1", "submit_verdict", { ...verdict, category: "cosmic_rays" }]),
      toolUse(["2", "submit_verdict", verdict]),
    ]);
    const result = await triageWithTools(client, run, search, localRunner(allTools, newCtx()));
    expect(result.status).toBe("triaged");
    expect(create.mock.calls[1]![0].messages.at(-1).content[0]).toMatchObject({ tool_use_id: "1", is_error: true });
  });
});
