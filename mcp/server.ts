import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { pathToFileURL } from "node:url";
import { SYSTEM_PROMPT } from "../src/prompt.js";
import { FixtureStore, type CiStore } from "../src/tools/store.js";
import { readTools, runTool, type ToolContext } from "../src/tools/toolbox.js";

/**
 * testpilot-mcp: the four read-only tools, served over MCP for any client
 * (TestPilot's own loop, Claude Code, Claude Desktop). create_issue stays out
 * of the shared server until the gates of module 7 exist.
 * The credentials for CI, logs, git and the tracker live here, never in the client.
 */
export function createServer(store: CiStore = new FixtureStore()) {
  const server = new McpServer({ name: "testpilot-mcp", version: "1.0.0" });
  const ctx: ToolContext = { store, proposals: [] };

  for (const tool of readTools) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: tool.input,
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async (input: unknown) => {
        const outcome = await runTool(readTools, tool.name, input, ctx);
        // MCP's isError plays the same role as is_error on a tool_result in the Messages API.
        return { content: [{ type: "text" as const, text: outcome.text }], isError: outcome.isError };
      },
    );
  }

  // A resource: data the client or user chooses to add to context, rather than the model calling it.
  server.registerResource(
    "triage-definitions",
    "testpilot://definitions",
    { description: "TestPilot's category definitions and rules", mimeType: "text/plain" },
    async (uri) => ({ contents: [{ uri: uri.href, text: SYSTEM_PROMPT }] }),
  );

  return server;
}

// Started directly (npm run mcp, or by Claude Code via .mcp.json): talk MCP over stdin/stdout.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await createServer().connect(new StdioServerTransport());
  // stdout belongs to the protocol: log to stderr only.
  console.error("testpilot-mcp ready on stdio");
}
