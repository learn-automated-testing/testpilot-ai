import { describe, expect, it, vi } from "vitest";
import { TriageConversation, askOnce } from "../src/conversation.js";
import { failedTests, loadRun } from "../src/runs.js";
import type { MessagesClient } from "../src/triage.js";

function textReply(text: string, inputTokens = 100, stopReason = "end_turn") {
  return { content: [{ type: "text", text }], usage: { input_tokens: inputTokens }, stop_reason: stopReason };
}

describe("follow-up questions", async () => {
  const run = await loadRun("fixtures/runs/run-1042.json");
  const search = run.results.find((r) => r.id === "t-004")!;

  it("sends the first answer with the second question", async () => {
    const create = vi
      .fn()
      .mockResolvedValueOnce(textReply("flaky: the suggestions arrived after the assertion"))
      .mockResolvedValueOnce(textReply("Because it failed 3 of the last 8 runs"));
    const client = { messages: { create } } as unknown as MessagesClient;

    const answers = await askOnce(client, run, search, ["Why not a product bug?"]);

    expect(answers).toHaveLength(2);
    const second = create.mock.calls[1]![0].messages;
    expect(second).toHaveLength(3);
    expect(second[0].content).toContain("id: t-004");
    expect(second[1].role).toBe("assistant");
    expect(second[1].content[0].text).toContain("flaky");
    expect(second[2]).toEqual({ role: "user", content: "Why not a product bug?" });
  });

  it("resends the whole conversation: the fifth question goes with 11 messages", async () => {
    const create = vi.fn().mockResolvedValue(textReply("answer"));
    const client = { messages: { create } } as unknown as MessagesClient;

    await askOnce(client, run, search, ["q1", "q2", "q3", "q4", "q5"]);

    expect(create).toHaveBeenCalledTimes(6);
    expect(create.mock.calls[5]![0].messages).toHaveLength(11);
  });

  it("reports the input tokens of every turn", async () => {
    const create = vi.fn().mockResolvedValueOnce(textReply("first", 900)).mockResolvedValueOnce(textReply("second", 1400));
    const client = { messages: { create } } as unknown as MessagesClient;

    const conversation = new TriageConversation(client, run, failedTests(run)[0]!);
    expect((await conversation.next()).inputTokens).toBe(900);
    expect((await conversation.ask("Why?")).inputTokens).toBe(1400);
  });

  it("reports when an answer was cut off by max_tokens", async () => {
    const create = vi.fn().mockResolvedValueOnce(textReply("The test took 5402ms, but I can't", 571, "max_tokens"));
    const client = { messages: { create } } as unknown as MessagesClient;

    const turn = await new TriageConversation(client, run, search).next();
    expect(turn.stopReason).toBe("max_tokens");
  });
});
