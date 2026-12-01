import type { MessageParam } from "@anthropic-ai/sdk/resources/messages";
import { SYSTEM_PROMPT, buildTriageMessage } from "./prompt.js";
import { DEFAULT_MODEL, type MessagesClient, type TriageOptions } from "./triage.js";
import type { TestResult, TestRun } from "./types.js";

export interface Turn {
  text: string;
  inputTokens: number;
  outputTokens: number;
  /** Why the model stopped. "max_tokens" means the answer was cut off. */
  stopReason: string | null;
}

/**
 * A triage conversation about one failure. The API is stateless:
 * this class keeps the history and resends all of it on every turn.
 */
export class TriageConversation {
  readonly messages: MessageParam[];

  constructor(
    private readonly client: MessagesClient,
    run: TestRun,
    failure: TestResult,
    private readonly options: TriageOptions = {},
  ) {
    this.messages = [{ role: "user", content: buildTriageMessage(run, failure) }];
  }

  /** Sends the conversation so far and stores the reply. The first call returns the triage itself. */
  async next(): Promise<Turn> {
    const reply = await this.client.messages.create({
      model: this.options.model || DEFAULT_MODEL,
      max_tokens: this.options.maxTokens ?? 1024,
      system: SYSTEM_PROMPT,
      // A copy: the request must show the conversation as it was when it was sent.
      messages: [...this.messages],
    });
    // Push the reply before the next question, or the model answers about an answer it never gave.
    this.messages.push({ role: "assistant", content: reply.content });
    const text = reply.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("");
    return { text, inputTokens: reply.usage?.input_tokens ?? 0, outputTokens: reply.usage?.output_tokens ?? 0, stopReason: reply.stop_reason ?? null };
  }

  async ask(question: string): Promise<Turn> {
    this.messages.push({ role: "user", content: question });
    return this.next();
  }
}

/** Triage a failure, then ask each question in turn, in one conversation. Returns every answer. */
export async function askOnce(
  client: MessagesClient,
  run: TestRun,
  failure: TestResult,
  questions: string[],
  options: TriageOptions = {},
): Promise<string[]> {
  const conversation = new TriageConversation(client, run, failure, options);
  const answers = [(await conversation.next()).text];
  for (const question of questions) {
    answers.push((await conversation.ask(question)).text);
  }
  return answers;
}
