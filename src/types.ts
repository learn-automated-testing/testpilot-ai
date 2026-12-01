/** One test run from a CI pipeline, as exported by the test reporter. */
export interface TestRun {
  id: string;
  pipeline: string;
  branch: string;
  commit: string;
  startedAt: string;
  environment: string;
  results: TestResult[];
}

export type TestStatus = "passed" | "failed" | "skipped";

export interface TestResult {
  id: string;
  file: string;
  name: string;
  status: TestStatus;
  durationMs: number;
  /** Number of earlier attempts in this run (0 means it ran once). */
  retries: number;
  /** Outcome of this test in the last runs on the same branch, newest first. */
  history: TestStatus[];
  error?: {
    message: string;
    stack?: string;
  };
  /** Relevant log lines captured around the failure. */
  log?: string[];
}
