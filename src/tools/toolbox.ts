import * as z from "zod/v4";
import { failureRate } from "../runs.js";
import { TransientError, type CiStore } from "./store.js";

/**
 * The four kinds of tool error from lesson 28. Each one tells the model what to do next.
 * An empty result is not an error: it is returned as a normal result.
 */
export type ToolErrorKind = "not_found" | "validation" | "permission" | "transient" | "precondition_failed";

export class ToolError extends Error {
  constructor(
    readonly kind: ToolErrorKind,
    message: string,
    readonly suggestion: string,
  ) {
    super(message);
  }

  get retryable(): boolean {
    return this.kind === "transient" || this.kind === "validation" || this.kind === "precondition_failed";
  }

  toJSON() {
    return { error: this.kind, message: this.message, retryable: this.retryable, suggestion: this.suggestion };
  }
}

export interface IssueProposal {
  key: string;
  testId: string;
  title: string;
  body: string;
  evidence: string[];
  labels: string[];
}

/** State for one triage session: write proposals collect here for a human to approve. */
export interface ToolContext {
  store: CiStore;
  proposals: IssueProposal[];
  /** Calls made in this run, as "tool:testId". The gates read it (lesson 54). */
  calls?: Set<string>;
  /** Validated findings per test id, set by your code, never by the model. */
  findings?: Map<string, string>;
  /** Retries for transient errors, in code, before the model ever sees them. */
  retries?: number;
  retryDelayMs?: number;
}

export interface ToolDefinition<Schema extends z.ZodObject = z.ZodObject> {
  name: string;
  description: string;
  kind: "read" | "write";
  input: Schema;
  handler: (input: z.infer<Schema>, ctx: ToolContext) => Promise<unknown>;
}

const tool = <S extends z.ZodObject>(def: ToolDefinition<S>) => def as unknown as ToolDefinition;

/** Only these folders of a commit may be shown to the model. */
const DIFF_ALLOWED = ["src/", "tests/", "docs/"];

export const getTestHistory = tool({
  name: "get_test_history",
  kind: "read",
  description:
    "Returns the outcome of one test in earlier CI runs on the same branch, newest first, plus the failure rate. " +
    "Use it to decide whether a failure is new or intermittent. A failure rate of 0 is strong evidence against flaky. " +
    "Do not use it for the current run's error or log; those are in the failure itself or in read_log.",
  input: z.object({
    runId: z.string().describe("The run the failure belongs to, e.g. run-1042"),
    testId: z.string().describe("The test id from the failure, e.g. t-004. Not the test name."),
    runs: z.number().int().min(1).max(50).optional().describe("How many earlier runs to return, 1-50, default 20"),
  }),
  handler: async ({ runId, testId, runs }, ctx) => {
    const result = await findResult(ctx, runId, testId);
    const history = result.history.slice(0, runs ?? 20);
    const failures = history.filter((s) => s === "failed").length;
    return {
      testId,
      runs: history.length,
      history,
      failures,
      failureRate: Number(failureRate({ ...result, history }).toFixed(2)),
      note:
        history.length === 0
          ? "No earlier runs: this test is new or was renamed. History cannot support or rule out flaky."
          : failures === 0
            ? `No failures in the last ${history.length} runs.`
            : `${failures} failures in the last ${history.length} runs.`,
    };
  },
});

export const readLog = tool({
  name: "read_log",
  kind: "read",
  description:
    "Returns part of the full CI log of one failed test: by default the lines around the failure, plus how many lines were left out before and after. " +
    "Use it when the captured log lines in the failure are not enough to decide, for example to see timings, retries or infrastructure events. " +
    "Pass from/to (1-based line numbers) to read another part.",
  input: z.object({
    runId: z.string().describe("The run id, e.g. run-1042"),
    testId: z.string().describe("The test id, e.g. t-004"),
    around: z.number().int().min(5).max(200).optional().describe("Lines to return before and after the failure, default 40"),
    from: z.number().int().min(1).optional().describe("First line to return (1-based); use with to"),
    to: z.number().int().min(1).optional().describe("Last line to return (1-based)"),
  }),
  handler: async ({ runId, testId, around, from, to }, ctx) => {
    const result = await findResult(ctx, runId, testId);
    const full = await withRetries(ctx, () => ctx.store.getLog(runId, testId));
    if (!full) {
      if (result.log?.length) {
        return {
          testId,
          lines: result.log,
          omitted: { before: 0, after: 0 },
          note: "No full log stored for this run; these are only the lines captured by the reporter.",
        };
      }
      throw new ToolError(
        "not_found",
        `No log for ${runId}/${testId}: the reporter captured no lines and CI stored no log.`,
        "Do not retry. Continue with the error message and history, and say in the summary that no log was available.",
      );
    }
    let start: number;
    let end: number;
    if (from !== undefined || to !== undefined) {
      start = Math.max(0, (from ?? 1) - 1);
      end = Math.min(full.length, to ?? start + 80);
      if (start >= end) throw new ToolError("validation", `Empty range ${from}-${to}; the log has ${full.length} lines.`, "Pass from < to, within the log.");
    } else {
      const at = Math.max(0, full.findIndex((line) => line.includes("FAILED")));
      const span = around ?? 40;
      start = Math.max(0, at - span);
      end = Math.min(full.length, at + span + 1);
    }
    // Number every line, so a claim can point at an exact line (lesson 58).
    const lines = full.slice(start, end).map((line, k) => `${start + k + 1}: ${line}`);
    const omitted = { before: start, after: full.length - end };
    return {
      testId,
      lines,
      omitted,
      hint: omitted.before || omitted.after ? "Call read_log with from/to to see other parts." : undefined,
    };
  },
});

export const getCommitDiff = tool({
  name: "get_commit_diff",
  kind: "read",
  description:
    "Returns the message and the changed files of one commit, with a trimmed diff per file. " +
    "Use it to check whether a recent change explains a failure. Pass a path prefix such as src/pricing/ to see only part of the commit.",
  input: z.object({
    commit: z.string().regex(/^[0-9a-f]{7,40}$/, "a git sha, 7 to 40 hex characters").describe("Commit sha from the run, e.g. 8f3c2a1"),
    path: z.string().optional().describe("Only files under this path, e.g. src/pricing/"),
  }),
  handler: async ({ commit, path }, ctx) => {
    if (path && !DIFF_ALLOWED.some((allowed) => path.startsWith(allowed))) {
      throw new ToolError(
        "permission",
        `Path ${path} is outside what TestPilot may read (${DIFF_ALLOWED.join(", ")}).`,
        "Do not retry with another path outside these folders. Continue without it.",
      );
    }
    const info = await withRetries(ctx, () => ctx.store.getCommit(commit));
    if (!info) {
      throw new ToolError("not_found", `Commit ${commit} not found.`, "Check the sha in the run data. Do not guess another sha.");
    }
    const visible = info.files.filter((f) => DIFF_ALLOWED.some((allowed) => f.path.startsWith(allowed)));
    const files = visible.filter((f) => !path || f.path.startsWith(path));
    return {
      sha: info.sha,
      message: info.message,
      author: info.author,
      files: files.map((f) => ({ path: f.path, diff: f.diff.split("\n").slice(0, 30).join("\n") })),
      hiddenFiles: info.files.length - visible.length,
    };
  },
});

export const searchIssues = tool({
  name: "search_issues",
  kind: "read",
  description:
    "Searches the issue tracker by words in the title and labels and returns up to 5 matches with id, title, status and labels. " +
    "Use it before proposing a new issue, to find an existing ticket for the same problem.",
  input: z.object({
    query: z.string().min(2).describe("A few words, e.g. 'search suggestions flaky' or 'payment sandbox'"),
    testId: z.string().optional().describe("The failure you are searching for, e.g. t-002. Required before proposing an issue for it."),
  }),
  handler: async ({ query }, ctx) => {
    const words = query.toLowerCase().split(/\W+/).filter((w) => w.length > 2);
    const issues = await withRetries(ctx, () => ctx.store.listIssues());
    const scored = issues
      .map((issue) => {
        const text = `${issue.title} ${issue.labels.join(" ")}`.toLowerCase();
        return { issue, score: words.filter((w) => text.includes(w)).length };
      })
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);
    return {
      matches: scored.map(({ issue }) => ({ id: issue.id, title: issue.title, status: issue.status, labels: issue.labels })),
      note: scored.length ? undefined : "No matching issues.",
    };
  },
});

export const createIssue = tool({
  name: "create_issue",
  kind: "write",
  description:
    "Proposes a new issue for a confirmed product bug. It does NOT create the issue: a human reviews every proposal. " +
    "Call it at most once per failure, only after search_issues found no existing ticket.",
  input: z.object({
    testId: z.string(),
    errorSignature: z.string().describe("The first line of the error message"),
    title: z.string().min(10).max(120),
    body: z.string().min(20),
    evidence: z.array(z.string()).min(1).describe("Exact quotes from the evidence"),
    labels: z.array(z.string()).default([]),
  }),
  handler: async (input, ctx) => {
    // The gate lives in the tool layer, not in the prompt (lesson 54). It says exactly what is missing.
    const missing: string[] = [];
    if (!ctx.calls?.has(`get_test_history:${input.testId}`)) missing.push("check the test history first (get_test_history)");
    if (!ctx.calls?.has(`search_issues:${input.testId}`)) missing.push(`search for an existing ticket first (search_issues with testId ${input.testId})`);
    if (ctx.findings?.get(input.testId) !== "product_bug") missing.push("a validated product_bug finding is required");
    if (missing.length) {
      throw new ToolError("precondition_failed", `Cannot propose a bug yet: ${missing.join("; ")}.`, "Do the missing steps, then call create_issue again.");
    }
    // Idempotency: the same test and error never lead to two proposals or a duplicate ticket.
    const key = `${input.testId}:${input.errorSignature}`;
    const existing = (await withRetries(ctx, () => ctx.store.listIssues())).find((i) => i.key === key);
    if (existing) return { status: "exists", issueId: existing.id, note: "This problem already has a ticket. Do not propose it again." };
    if (ctx.proposals.some((p) => p.key === key)) return { status: "already_proposed", note: "Already proposed in this session. Do not retry." };
    ctx.proposals.push({ key, testId: input.testId, title: input.title, body: input.body, evidence: input.evidence, labels: input.labels });
    return { status: "proposed", note: "A human will review this proposal. Do not retry." };
  },
});

export const readTools = [getTestHistory, readLog, getCommitDiff, searchIssues];
export const allTools = [...readTools, createIssue];

/** Tool definitions in the shape the Messages API expects. */
export function apiTools(tools: ToolDefinition[]) {
  return tools.map((t) => ({ name: t.name, description: t.description, input_schema: z.toJSONSchema(t.input) as { type: "object" } }));
}

export interface ToolOutcome {
  isError: boolean;
  /** JSON text for the model: the result, or a structured error. */
  text: string;
}

/** Runs one tool call. Never throws: every problem becomes a structured error result the model can act on. */
export async function runTool(tools: ToolDefinition[], name: string, rawInput: unknown, ctx: ToolContext): Promise<ToolOutcome> {
  const def = tools.find((t) => t.name === name);
  try {
    if (!def) {
      throw new ToolError("validation", `Unknown tool ${name}.`, `Use one of: ${tools.map((t) => t.name).join(", ")}.`);
    }
    const parsed = def.input.safeParse(rawInput);
    if (!parsed.success) {
      const problems = parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
      throw new ToolError("validation", `Invalid input for ${name}: ${problems}`, "Fix the input and call the tool once more.");
    }
    const result = await def.handler(parsed.data, ctx);
    const testId = (parsed.data as { testId?: string }).testId;
    ctx.calls?.add(`${name}:${testId ?? ""}`);
    return { isError: false, text: JSON.stringify(result) };
  } catch (error) {
    const toolError =
      error instanceof ToolError
        ? error
        : // Never leak internals: unexpected exceptions become a safe, generic message.
          new ToolError("transient", `${name} failed unexpectedly.`, "Continue with the evidence you have and mention the gap.");
    return { isError: true, text: JSON.stringify(toolError) };
  }
}

async function findResult(ctx: ToolContext, runId: string, testId: string) {
  const run = await withRetries(ctx, () => ctx.store.getRun(runId));
  if (!run) throw new ToolError("not_found", `Run ${runId} not found.`, "Use the run id from the <run> section. Do not guess.");
  const result = run.results.find((r) => r.id === testId);
  if (!result) throw new ToolError("not_found", `Test ${testId} not found in ${runId}.`, "Use the id from the <test> section, not the test name.");
  return result;
}

/** Transient problems are retried here with backoff; the model only hears about them if they persist. */
async function withRetries<T>(ctx: ToolContext, fn: () => Promise<T>): Promise<T> {
  const attempts = (ctx.retries ?? 2) + 1;
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      if (!(error instanceof TransientError)) throw error;
      if (attempt >= attempts) {
        throw new ToolError("transient", `The CI system did not respond after ${attempts} attempts.`, "You may retry once later in this triage; otherwise continue without this data.");
      }
      await new Promise((resolve) => setTimeout(resolve, (ctx.retryDelayMs ?? 200) * 2 ** (attempt - 1)));
    }
  }
}
