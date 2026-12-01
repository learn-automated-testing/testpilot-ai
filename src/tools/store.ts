import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { loadRun } from "../runs.js";
import type { TestRun } from "../types.js";

/** A temporary problem in a backing system (timeout, rate limit). Tool code retries these. */
export class TransientError extends Error {}

export interface CommitInfo {
  sha: string;
  message: string;
  author: string;
  date: string;
  files: { path: string; diff: string }[];
}

export interface Issue {
  id: string;
  title: string;
  status: "open" | "closed";
  labels: string[];
  /** Idempotency key: test id plus error signature, set when TestPilot proposed the issue. */
  key: string | null;
}

/** Everything the tools read. In production this wraps the CI API, log storage, git and the tracker. */
export interface CiStore {
  getRun(runId: string): Promise<TestRun | null>;
  getLog(runId: string, testId: string): Promise<string[] | null>;
  getCommit(sha: string): Promise<CommitInfo | null>;
  listIssues(): Promise<Issue[]>;
}

async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return null;
  }
}

/** Reads the fixtures in this repository, so the course works without a real CI system. */
export class FixtureStore implements CiStore {
  constructor(private readonly root = "fixtures") {}

  async getRun(runId: string) {
    try {
      return await loadRun(join(this.root, "runs", `${runId}.json`));
    } catch {
      return null;
    }
  }

  async getLog(runId: string, testId: string) {
    try {
      return (await readFile(join(this.root, "ci", "logs", runId, `${testId}.log`), "utf8")).trimEnd().split("\n");
    } catch {
      return null;
    }
  }

  getCommit(sha: string) {
    return readJson<CommitInfo>(join(this.root, "ci", "commits", `${sha}.json`));
  }

  async listIssues() {
    return (await readJson<Issue[]>(join(this.root, "ci", "issues.json"))) ?? [];
  }
}
