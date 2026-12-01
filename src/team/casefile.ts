import type { CaseFile } from "../agent.js";
import type { ToolOutcome } from "../tools/toolbox.js";

/**
 * A case file for one investigation (lesson 56). Facts are written by code from tool results,
 * each with its source, so trimming or summarising the conversation can never lose them.
 */
export class InvestigationCaseFile implements CaseFile {
  readonly established: string[] = [];
  readonly ruledOut: string[] = [];
  readonly done: string[] = [];

  constructor(
    private readonly run: string,
    private readonly failure: string,
  ) {}

  update(tool: string, input: unknown, outcome: ToolOutcome): void {
    const args = input as Record<string, unknown>;
    this.done.push(`${tool}(${JSON.stringify(args)})`);
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(outcome.text) as Record<string, unknown>;
    } catch {
      return;
    }
    if (outcome.isError) {
      this.established.push(`${tool} failed: ${data.error} – ${data.message} [${tool}]`);
      return;
    }
    if (tool === "get_test_history") {
      this.established.push(`${data.failures} failures in the last ${data.runs} runs [get_test_history]`);
      if (data.failures === 0 && (data.runs as number) > 0) this.ruledOut.push(`flaky: 0 failures in ${data.runs} runs [get_test_history]`);
    } else if (tool === "read_log") {
      const omitted = data.omitted as { before: number; after: number } | undefined;
      this.established.push(`log read: ${(data.lines as unknown[]).length} lines${omitted ? `, ${omitted.before} before and ${omitted.after} after not read` : ""} [read_log]`);
    } else if (tool === "get_commit_diff") {
      const files = (data.files as { path: string }[]).map((f) => f.path).join(", ");
      this.established.push(`commit ${data.sha} "${data.message}" touches: ${files || "nothing visible"} [get_commit_diff]`);
    } else if (tool === "search_issues") {
      const matches = (data.matches as { id: string; status: string }[]).map((m) => `${m.id} (${m.status})`).join(", ");
      this.established.push(`issues for "${args.query}": ${matches || "none"} [search_issues]`);
    }
  }

  render(): string {
    return JSON.stringify(
      {
        run: this.run,
        failure: this.failure,
        established: this.established,
        ruledOut: this.ruledOut,
        alreadyDone: this.done,
        rule: "Do not repeat a call listed in alreadyDone. Facts here are verified; build on them.",
      },
      null,
      2,
    );
  }
}
