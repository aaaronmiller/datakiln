/**
 * Run records and run events. Declared here so the executor that emits them
 * and the interface that draws them read the same shapes.
 */
import type { AtomId } from './atoms.ts';

export type RunStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted';
export type StepStatus = 'waiting' | 'running' | 'succeeded' | 'failed' | 'skipped';

export const ERROR_CODES = ['SELECTOR_NOT_FOUND', 'BLOCKED', 'TIMEOUT', 'PARAM_INVALID', 'ASSERTION_FAILED', 'PROVIDER_ERROR', 'CANCELLED', 'EXPORT_REFUSED', 'NAVIGATION_FAILED', 'STEP_FAILED', 'INTERNAL'] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export interface StepError {
  code: ErrorCode;
  message: string;
  hint?: string;
  /** Present for SELECTOR_NOT_FOUND. */
  key?: string;
  candidates?: string[];
  url?: string;
  /** Present for BLOCKED: what kind of barrier the page showed. */
  barrier?: string;
}

export interface ArtifactRecord {
  name: string;
  kind: 'markdown' | 'text' | 'json' | 'html' | 'image' | 'file';
  bytes: number;
  step: string;
  /** Path relative to the run folder. */
  path: string;
  title?: string;
  /** Where a copy was written in the notes folder, if any. */
  vault_path?: string;
  created_at: string;
}

interface EventBase {
  seq: number;
  ts: string;
  run_id: string;
}

interface StepRef {
  step: string;
  node: string;
  atom: AtomId;
  label: string;
  /** Group (molecule node) the step belongs to. */
  group?: string;
  molecule?: string;
  /** Position of the current entry when the step runs inside a repeat. */
  iteration?: number;
}

export type RunEvent = EventBase &
  (
    | { type: 'run.started'; workflow: { id: string; name: string; revision: number }; profile: string; selectors_version: number; steps: number }
    | ({ type: 'step.started'; attempt: number } & StepRef)
    | ({ type: 'selector.resolved'; key: string | null; candidate: string; index: number; fallback: boolean; matches: number; tried: string[]; url: string } & StepRef)
    | ({ type: 'step.retrying'; attempt: number; error: StepError; delay_ms: number } & StepRef)
    | ({ type: 'step.succeeded'; attempts: number; duration_ms: number; outputs: Record<string, unknown> } & StepRef)
    | ({ type: 'step.failed'; attempts: number; duration_ms: number; error: StepError; continued: boolean } & StepRef)
    | ({ type: 'step.skipped'; reason: string } & StepRef)
    | { type: 'artifact.created'; step: string; node: string; artifact: ArtifactRecord }
    | { type: 'log'; level: 'info' | 'warn' | 'error'; message: string; step?: string; node?: string }
    | { type: 'run.finished'; status: RunStatus; duration_ms: number; error?: StepError & { step?: string; node?: string; atom?: string; attempts?: number } }
  );

export type RunEventType = RunEvent['type'];
/** An event before the run assigns its sequence number and time. */
export type RunEventInput = RunEvent extends infer E ? (E extends RunEvent ? Omit<E, 'seq' | 'ts' | 'run_id'> : never) : never;

export interface StepRecord extends StepRef {
  status: StepStatus;
  attempts: number;
  started_at?: string;
  finished_at?: string;
  duration_ms?: number;
  /** Short previews of each output, for the timeline. */
  outputs?: Record<string, unknown>;
  error?: StepError;
  reason?: string;
}

export interface RunRecord {
  schema: 'datakiln.run/v1';
  id: string;
  status: RunStatus;
  workflow: { id: string; name: string; revision: number };
  /** `stored` for a saved workflow, `inline` for an unsaved document, `molecule` for a molecule tried alone. */
  origin: 'stored' | 'inline' | 'molecule';
  trigger: 'workbench' | 'extension' | 'api';
  inputs: Record<string, unknown>;
  profile: string;
  session: string;
  selectors_version: number;
  registry_hash: string;
  created_at: string;
  started_at?: string;
  finished_at?: string;
  duration_ms?: number;
  steps: StepRecord[];
  artifacts: ArtifactRecord[];
  error?: StepError & { step?: string; node?: string; atom?: string; attempts?: number };
  generator: { name: string; version: string };
}

export interface SelectorStat {
  hits: number;
  misses: number;
  last_hit?: string;
  last_miss?: string;
}
/** `site.key` then candidate text. */
export type SelectorStats = Record<string, Record<string, SelectorStat>>;

/** Shorten a value for display in events and records. Never used for artifacts. */
export function preview(value: unknown, max = 400): unknown {
  if (typeof value === 'string') return value.length > max ? `${value.slice(0, max)}\u2026 (${value.length} characters)` : value;
  if (Array.isArray(value)) {
    const head = value.slice(0, 5).map((v) => preview(v, Math.floor(max / 4)));
    return value.length > 5 ? [...head, `\u2026 ${value.length - 5} more`] : head;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value).slice(0, 12)) out[k] = preview(v, Math.floor(max / 4));
    return out;
  }
  return value;
}
