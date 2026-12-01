import * as z from "zod/v4";

export const failureCategories = ["product_bug", "test_bug", "flaky", "environment", "unknown"] as const;

/**
 * The verdict TestPilot returns for one failed test.
 * This schema is sent to Claude as the output format AND used to validate the answer,
 * so the pipeline never acts on output it cannot trust.
 */
export const triageResultSchema = z.object({
  testId: z.string().describe("The id of the failed test, copied from the input"),
  category: z.enum(failureCategories).describe("Most likely cause of the failure"),
  confidence: z.number().min(0).max(1).describe("How sure you are, from 0 to 1"),
  severity: z.enum(["blocker", "major", "minor"]).describe("Impact on the release if this failure is real"),
  summary: z.string().describe("One or two sentences a tester can read in five seconds"),
  evidence: z
    .array(z.string())
    .describe("Exact quotes from the error, stack, log or history that support the category"),
  suggestedAction: z.string().describe("The next step for the team"),
});

export type TriageResult = z.infer<typeof triageResultSchema>;
