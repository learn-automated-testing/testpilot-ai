import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

/** One structured event per line (lesson 60). Every event carries the run's trace id. */
export interface TraceEvent {
  traceId: string;
  at: string;
  event: "run_start" | "handoff" | "request" | "response" | "tool_call" | "finding" | "gate" | "verdict" | "escalation" | "run_end";
  agent?: string;
  groupId?: string;
  testId?: string;
  [field: string]: unknown;
}

export type TraceSink = (event: TraceEvent) => void;
/** Pre-filled fields (agent, group, test) for everything one specialist does. */
export type TraceScope = (event: Omit<TraceEvent, "traceId" | "at">) => void;

const SECRET_PATTERNS: [RegExp, string][] = [
  [/sk-ant-[A-Za-z0-9_-]+/g, "sk-ant-***"],
  [/Bearer\s+[A-Za-z0-9._-]+/g, "Bearer ***"],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "***@***"],
  [/((?:api[_-]?key|token|password|secret)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, "$1***"],
];

/** Mask before you write, not after: keys, tokens and e-mail addresses never reach the trace. */
export function mask<T>(value: T): T {
  if (typeof value === "string") return SECRET_PATTERNS.reduce((s, [re, to]) => s.replace(re, to), value as string) as T;
  if (Array.isArray(value)) return value.map(mask) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mask(v)])) as T;
  return value;
}

export class Tracer {
  readonly events: TraceEvent[] = [];

  constructor(
    readonly traceId: string,
    private readonly sink?: TraceSink,
  ) {}

  /** Writes one JSON object per line to a file, e.g. traces/run-1099-1733070000000.jsonl. */
  static toFile(traceId: string, path: string): Tracer {
    mkdirSync(dirname(path), { recursive: true });
    return new Tracer(traceId, (e) => appendFileSync(path, JSON.stringify(e) + "\n"));
  }

  log(event: Omit<TraceEvent, "traceId" | "at">): void {
    const full = mask({ traceId: this.traceId, at: new Date().toISOString(), ...event }) as TraceEvent;
    this.events.push(full);
    this.sink?.(full);
  }

  scope(fields: Partial<Pick<TraceEvent, "agent" | "groupId" | "testId">>): TraceScope {
    return (event) => this.log({ ...fields, ...event });
  }
}

/** A short, stable fingerprint of a prompt or brief: the trace records which version was sent without storing all of it. */
export function fingerprint(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(16).padStart(8, "0");
}
