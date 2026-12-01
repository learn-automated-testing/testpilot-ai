import { describe, expect, it, vi } from "vitest";
import { failedTests, loadRun } from "../src/runs.js";
import { DEFAULT_MODEL, triageFailure, type MessagesClient } from "../src/triage.js";

/** A fake client: no API key or network needed, and we can inspect the request. */
function fakeClient(parsedOutput: unknown) {
  const parse = vi.fn().mockResolvedValue({ parsed_output: parsedOutput });
  return { client: { messages: { parse } } as unknown as MessagesClient, parse };
}

const validTriage = {
  testId: "t-002",
  category: "product_bug",
  confidence: 0.9,
  severity: "major",
  summary: "The discount is accepted but not applied to the total.",
  evidence: ['"discount":0,"total":100.00'],
  suggestedAction: "File a bug against PricingService (commit 8f3c2a1).",
};

describe("triageFailure", async () => {
  const run = await loadRun("fixtures/runs/run-1042.json");
  const failure = failedTests(run)[0]!;

  it("returns the validated triage result", async () => {
    const { client } = fakeClient(validTriage);
    await expect(triageFailure(client, run, failure)).resolves.toEqual(validTriage);
  });

  it("sends the system prompt, the failure and a structured output format", async () => {
    const { client, parse } = fakeClient(validTriage);
    await triageFailure(client, run, failure);

    const request = parse.mock.calls[0]![0];
    expect(request.model).toBe(DEFAULT_MODEL);
    expect(request.system).toContain("You are TestPilot");
    expect(request.messages[0].content).toContain("id: t-002");
    expect(request.output_config.format).toBeDefined();
  });

  it("falls back to the default model when the model option is an empty string", async () => {
    const { client, parse } = fakeClient(validTriage);
    await triageFailure(client, run, failure, { model: "" });
    expect(parse.mock.calls[0]![0].model).toBe(DEFAULT_MODEL);
  });

  it("rejects output that does not match the schema", async () => {
    const { client } = fakeClient({ ...validTriage, category: "cosmic_rays" });
    await expect(triageFailure(client, run, failure)).rejects.toThrow(/did not match the schema/);
  });

  it("rejects a verdict without a severity", async () => {
    const { severity: _omitted, ...withoutSeverity } = validTriage;
    const { client } = fakeClient(withoutSeverity);
    await expect(triageFailure(client, run, failure)).rejects.toThrow(/did not match the schema/);
  });

  it("rejects a severity that is not blocker, major or minor", async () => {
    const { client } = fakeClient({ ...validTriage, severity: "critical" });
    await expect(triageFailure(client, run, failure)).rejects.toThrow(/did not match the schema/);
  });

  it("rejects a confidence outside 0..1", async () => {
    const { client } = fakeClient({ ...validTriage, confidence: 1.4 });
    await expect(triageFailure(client, run, failure)).rejects.toThrow(/did not match the schema/);
  });
});
