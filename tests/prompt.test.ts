import { describe, expect, it } from "vitest";
import { buildTriageMessage } from "../src/prompt.js";
import { failedTests, loadRun } from "../src/runs.js";

describe("buildTriageMessage", () => {
  it("puts run, test, error and log in separate XML sections", async () => {
    const run = await loadRun("fixtures/runs/run-1042.json");
    const [discount] = failedTests(run);
    const message = buildTriageMessage(run, discount!);

    for (const tag of ["run", "test", "error", "log"]) {
      expect(message).toContain(`<${tag}>`);
      expect(message).toContain(`</${tag}>`);
    }
    expect(message).toContain("id: t-002");
    expect(message).toContain('Received: "€100.00"');
    expect(message).toContain("failure_rate_in_history: 0.00");
  });

  it("says so when a failure has no log and no history", async () => {
    const run = await loadRun("fixtures/runs/run-1042.json");
    const avatar = run.results.find((r) => r.id === "t-006")!;
    const message = buildTriageMessage(run, avatar);

    expect(message).toContain("(no log captured)");
    expect(message).toContain("history (newest first): none");
  });
});
