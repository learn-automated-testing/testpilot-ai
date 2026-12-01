import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { ToolRunner } from "./agent.js";

/** Same ToolRunner as the local one, but every call goes over MCP. The loop does not change (lesson 30). */
export function mcpRunner(client: Client): ToolRunner {
  return {
    async definitions() {
      const { tools } = await client.listTools();
      return tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema as { type: "object" } }));
    },
    async run(name, input) {
      const result = await client.callTool({ name, arguments: input as Record<string, unknown> });
      const content = (result.content ?? []) as { type: string; text?: string }[];
      const text = content.filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n");
      return { isError: result.isError === true, text };
    },
    // The shared server has no write tools, so no proposals come back from it.
    proposals: () => [],
  };
}
