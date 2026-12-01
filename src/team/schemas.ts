import * as z from "zod/v4";

/** Every claim carries its source, so the coordinator and a human can check it (lessons 38 and 58). */
export const evidenceSchema = z.object({
  source: z.enum(["history", "log", "commit", "error", "issue"]),
  reference: z.string().describe("Where the quote comes from, e.g. 'run-1042/t-004 log' or 'commit 8f3c2a1 src/pricing/rules.ts'"),
  quote: z.string().describe("Exact text from that source"),
});

export const flakyFindingSchema = z.object({
  testId: z.string(),
  verdict: z.enum(["flaky", "not_flaky", "unknown"]),
  confidence: z.number().min(0).max(1),
  evidence: z.array(evidenceSchema).min(1),
  openQuestions: z.array(z.string()),
});

export const rootCauseFindingSchema = z.object({
  testId: z.string(),
  verdict: z.enum(["product_bug", "test_bug", "environment", "unknown"]),
  confidence: z.number().min(0).max(1),
  summary: z.string().describe("One or two sentences: what broke and why"),
  evidence: z.array(evidenceSchema).min(1),
  openQuestions: z.array(z.string()),
});

export const bugDraftSchema = z.object({
  testId: z.string(),
  duplicateOf: z.string().nullable().describe("Id of an existing open ticket, or key of a proposal from this run, with the same root cause; otherwise null"),
  title: z.string().min(10).max(120),
  body: z.string().min(20),
  evidence: z.array(z.string()).min(1),
  labels: z.array(z.string()),
});

export type FlakyFinding = z.infer<typeof flakyFindingSchema>;
export type RootCauseFinding = z.infer<typeof rootCauseFindingSchema>;
export type BugDraft = z.infer<typeof bugDraftSchema>;
