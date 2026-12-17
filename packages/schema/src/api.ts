/**
 * Shapes exchanged between the service and its clients (the workbench and the
 * browser extension). Kept beside the document types so both ends share them.
 */
import type { Molecule, Plan, SelectorRegistry, Workflow, WorkflowInput } from './documents.ts';
import type { RunRecord, RunStatus, SelectorStats } from './events.ts';
import type { Issue } from './validate.ts';

export interface BrowserPreferences {
  headless: boolean;
  /** Installed browser to drive, such as "chrome". Empty for the bundled one. */
  channel: string;
  slow_mo_ms: number;
}

export interface Settings {
  schema: 'datakiln.settings/v1';
  /** Notes folder that export steps may also write to. Empty for none. */
  vault_dir: string;
  max_concurrent_runs: number;
  /** Selector profile used when a run does not name one. Empty for the registry as written. */
  default_profile: string;
  default_timeout_ms: number;
  browser: BrowserPreferences;
}

export const DEFAULT_SETTINGS: Settings = {
  schema: 'datakiln.settings/v1',
  vault_dir: '',
  max_concurrent_runs: 3,
  default_profile: '',
  default_timeout_ms: 30_000,
  browser: { headless: true, channel: '', slow_mo_ms: 0 },
};

export interface ServiceInfo {
  name: string;
  version: string;
  registry_hash: string;
  atoms: number;
  origin: string;
  data_dir: string;
  /** Which model providers have a key in the service's environment. Never the keys. */
  providers: Record<'gemini' | 'anthropic' | 'openai_compatible' | 'practice', boolean>;
  /** Names of the credentials available to `{{secrets.NAME}}`. Never the values. */
  secrets: string[];
  loopback_only: boolean;
}

export interface IssueCounts {
  errors: number;
  warnings: number;
}

export interface WorkflowSummary {
  id: string;
  name: string;
  description: string;
  tags: string[];
  revision: number;
  updated_at: string;
  nodes: number;
  inputs: WorkflowInput[];
  issues: IssueCounts;
  /** Symbols of the workflow's nodes in plan order. */
  formula: string;
}

export interface MoleculeSummary {
  id: string;
  name: string;
  description: string;
  site?: string;
  tags: string[];
  revision: number;
  updated_at: string;
  steps: number;
  params: number;
  formula: string;
  issues: IssueCounts;
  /** Identifiers of the stored workflows and molecules that use it. */
  used_by: string[];
}

export interface RevisionInfo {
  revision: number;
  updated_at: string;
  name: string;
}

export interface RunSummary {
  id: string;
  status: RunStatus;
  workflow: { id: string; name: string; revision: number };
  origin: RunRecord['origin'];
  trigger: RunRecord['trigger'];
  profile: string;
  created_at: string;
  started_at?: string;
  finished_at?: string;
  duration_ms?: number;
  steps: { total: number; succeeded: number; failed: number; skipped: number };
  artifacts: number;
  error?: { code: string; message: string; step?: string };
  /** Place in the queue, starting at 1, while the run is waiting. */
  queue_position?: number;
}

export interface QueueState {
  max: number;
  active: RunSummary[];
  queued: RunSummary[];
}

export interface RunRequest {
  /** A stored workflow. */
  workflow_id?: string;
  /** A workflow document to run as it is, without storing it. */
  workflow?: Workflow;
  /** A stored molecule to run on its own. */
  molecule_id?: string;
  /** A molecule document to run as it is. */
  molecule?: Molecule;
  /** For molecule runs: its parameters and incoming value. */
  params?: Record<string, unknown>;
  input?: unknown;
  inputs?: Record<string, unknown>;
  profile?: string;
  session?: string;
  trigger?: RunRecord['trigger'];
}

export interface PlanResponse {
  ok: boolean;
  plan?: Plan;
  issues: Issue[];
}

export interface SelectorsResponse {
  registry: SelectorRegistry;
  stats: SelectorStats;
}

export interface SelectorTestRequest {
  url: string;
  /** Alternatives to test, in order. */
  candidates: string[];
  profile?: string;
  session?: string;
}

export interface SelectorTestResult {
  url: string;
  title: string;
  status: number;
  barrier?: { kind: string; detail: string };
  results: { candidate: string; count: number; visible: number; error?: string }[];
}

export interface SessionInfo {
  name: string;
  modified_at: string;
  /** True while a sign-in window for this session is open. */
  open: boolean;
}

export interface WorkflowBundle {
  schema: 'datakiln.bundle/v1';
  workflow: Workflow;
  /** The molecules the workflow uses, so it can be imported elsewhere. */
  molecules: Molecule[];
}

export interface ApiError {
  error: { code: string; message: string; hint?: string; issues?: Issue[] };
}
