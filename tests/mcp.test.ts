import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it, vi } from "vitest";
import { createServer } from "../mcp/server.js";
import { triageWithTools } from "../src/agent.js";
import { mcpRunner } from "../src/mcp-runner.js";
import { failedTests, loadRun } from "../src/runs.js";
import type { MessagesClient } from "../src/triage.js";

async function connected() {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer().connect(serverSide);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientSide);
  return client;
}

describe("testpilot-mcp", () => {
  it("serves the four read-only tools and no write tools", async () => {
    const client = await connected();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["get_commit_diff", "get_test_history", "read_log", "search_issues"]);
    expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
  });

  it("returns tool errors with isError, like is_error in the Messages API", async () => {
    const client = await connected();
    const result = await client.callTool({ name: "read_log", arguments: { runId: "run-1042", testId: "t-006" } });
    expect(result.isError).toBe(true);
  });

  it("offers the category definitions as a resource", async () => {
    const client = await connected();
    const { contents } = await client.readResource({ uri: "testpilot://definitions" });
    expect(JSON.stringify(contents)).toContain("product_bug");
  });

  it("runs the same agent loop over MCP: only the plumbing changes", async () => {
    const client = await connected();
    const run = await loadRun("fixtures/runs/run-1042.json");
    const search = failedTests(run).find((f) => f.id === "t-004")!;
    const create = vi
      .fn()
      .mockResolvedValueOnce({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "1", name: "read_log", input: { runId: "run-1042", testId: "t-004" } }] })
      .mockResolvedValueOnce({
        stop_reason: "tool_use",
        content: [
          {
            type: "tool_use",
            id: "2",
            name: "submit_verdict",
            input: { testId: "t-004", category: "test_bug", confidence: 0.8, summary: "Timeout overridden to 0ms.", evidence: ["timeout 0ms (test override)"], suggestedAction: "Remove the override." },
          },
        ],
      });
    const result = await triageWithTools({ messages: { create } } as unknown as MessagesClient, run, search, mcpRunner(client));
    expect(result.status).toBe("triaged");
    const sentTools = create.mock.calls[0]![0].tools.map((t: { name: string }) => t.name);
    expect(sentTools).toEqual(["get_test_history", "read_log", "get_commit_diff", "search_issues", "submit_verdict"]);
    expect(create.mock.calls[1]![0].messages.at(-1).content[0].content).toContain("timeout 0ms (test override)");
  });
});
