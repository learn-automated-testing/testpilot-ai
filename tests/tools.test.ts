import { describe, expect, it } from "vitest";
import { FixtureStore, TransientError, type CiStore } from "../src/tools/store.js";
import { allTools, apiTools, runTool, type ToolContext } from "../src/tools/toolbox.js";

const ctx = (store: CiStore = new FixtureStore()): ToolContext => ({ store, proposals: [], retryDelayMs: 1 });
const call = async (name: string, input: unknown, c = ctx()) => {
  const outcome = await runTool(allTools, name, input, c);
  return { ...outcome, data: JSON.parse(outcome.text) };
};

describe("get_test_history", () => {
  it("returns the history and failure rate", async () => {
    const { isError, data } = await call("get_test_history", { runId: "run-1042", testId: "t-004", runs: 5 });
    expect(isError).toBe(false);
    expect(data).toMatchObject({ runs: 5, failures: 2, failureRate: 0.4 });
  });

  it("returns no failures as a normal result, not as an error", async () => {
    const { isError, data } = await call("get_test_history", { runId: "run-1042", testId: "t-002" });
    expect(isError).toBe(false);
    expect(data.note).toBe("No failures in the last 5 runs.");
  });

  it("rejects runs above 50 as a validation error the model can fix", async () => {
    const { isError, data } = await call("get_test_history", { runId: "run-1042", testId: "t-004", runs: 500 });
    expect(isError).toBe(true);
    expect(data).toMatchObject({ error: "validation", retryable: true });
  });

  it("says when a test name was passed instead of an id", async () => {
    const { data } = await call("get_test_history", { runId: "run-1042", testId: "search › shows suggestions while typing" });
    expect(data).toMatchObject({ error: "not_found", retryable: false });
    expect(data.suggestion).toContain("not the test name");
  });
});

describe("read_log", () => {
  it("returns the lines around the failure and how many were left out", async () => {
    const { data } = await call("read_log", { runId: "run-1042", testId: "t-004", around: 5 });
    expect(data.lines.some((l: string) => l.includes("FAILED"))).toBe(true);
    expect(data.lines).toHaveLength(11);
    expect(data.omitted.before + data.omitted.after).toBeGreaterThan(0);
    expect(data.lines[0]).toMatch(/^\d+: /); // numbered, so a claim can point at a line
  });

  it("reads another part of the log with from/to", async () => {
    const { data } = await call("read_log", { runId: "run-1042", testId: "t-004", from: 1, to: 3 });
    expect(data.lines).toHaveLength(3);
    expect(data.lines[0]).toMatch(/^1: /);
    expect(data.omitted).toEqual({ before: 0, after: 17 });
  });

  it("is not_found, and not retryable, when there is no log at all", async () => {
    const { isError, data } = await call("read_log", { runId: "run-1042", testId: "t-006" });
    expect(isError).toBe(true);
    expect(data).toMatchObject({ error: "not_found", retryable: false });
  });

  it("falls back to the captured lines when CI stored no full log", async () => {
    const { isError, data } = await call("read_log", { runId: "run-1099", testId: "t-031" });
    expect(isError).toBe(false);
    expect(data.note).toContain("only the lines captured");
  });
});

describe("get_commit_diff", () => {
  it("shows the changed files but never the hidden ones", async () => {
    const { data } = await call("get_commit_diff", { commit: "8f3c2a1" });
    expect(data.files.map((f: { path: string }) => f.path)).not.toContain("infra/secrets/staging.env");
    expect(data.hiddenFiles).toBe(1);
  });

  it("refuses a path outside the allowed folders with a permission error that must not be retried", async () => {
    const { data } = await call("get_commit_diff", { commit: "8f3c2a1", path: "infra/secrets/" });
    expect(data).toMatchObject({ error: "permission", retryable: false });
  });
});

describe("transient errors", () => {
  function flakyStore(failuresBeforeSuccess: number): CiStore {
    const real = new FixtureStore();
    let calls = 0;
    return {
      ...real,
      getRun: async (id) => {
        if (calls++ < failuresBeforeSuccess) throw new TransientError("timeout");
        return real.getRun(id);
      },
      getLog: real.getLog.bind(real),
      getCommit: real.getCommit.bind(real),
      listIssues: real.listIssues.bind(real),
    };
  }

  it("are retried in code; the model never sees a short hiccup", async () => {
    const { isError } = await call("get_test_history", { runId: "run-1042", testId: "t-004" }, ctx(flakyStore(2)));
    expect(isError).toBe(false);
  });

  it("become a retryable error when they persist", async () => {
    const { data } = await call("get_test_history", { runId: "run-1042", testId: "t-004" }, ctx(flakyStore(10)));
    expect(data).toMatchObject({ error: "transient", retryable: true });
  });
});

describe("create_issue", () => {
  const issue = {
    testId: "t-002",
    errorSignature: "expect(received).toBe(expected)",
    title: "Discount code accepted but not applied",
    body: "WELCOME10 is applied:true but the total stays €100.00.",
    evidence: ['"discount":0,"total":100.00'],
  };
  /** A context where every precondition for t-002 is met (lesson 54). */
  const ready = (testId = "t-002") =>
    ({ ...ctx(), calls: new Set([`get_test_history:${testId}`, `search_issues:${testId}`]), findings: new Map([[testId, "product_bug"]]) }) as ToolContext;

  it("says exactly which preconditions are missing", async () => {
    const { isError, data } = await call("create_issue", issue, { ...ctx(), calls: new Set(), findings: new Map() });
    expect(isError).toBe(true);
    expect(data).toMatchObject({ error: "precondition_failed", retryable: true });
    expect(data.message).toContain("check the test history first");
    expect(data.message).toContain("search for an existing ticket first");
    expect(data.message).toContain("a validated product_bug finding is required");
  });

  it("only proposes, and proposes the same problem once", async () => {
    const c = ready();
    expect((await call("create_issue", issue, c)).data.status).toBe("proposed");
    expect((await call("create_issue", issue, c)).data.status).toBe("already_proposed");
    expect(c.proposals).toHaveLength(1);
  });

  it("does not propose a problem that already has a ticket", async () => {
    const { data } = await call("create_issue", { ...issue, testId: "t-004", errorSignature: "expect(locator).toHaveCount(expected)" }, ready("t-004"));
    expect(data).toMatchObject({ status: "exists", issueId: "QA-118" });
  });
});

describe("the toolbox", () => {
  it("turns an unknown tool into an error result instead of a crash", async () => {
    const { isError, data } = await call("delete_test", {});
    expect(isError).toBe(true);
    expect(data.suggestion).toContain("get_test_history");
  });

  it("exposes a JSON schema for every tool", () => {
    for (const tool of apiTools(allTools)) expect(tool.input_schema.type).toBe("object");
  });
});
