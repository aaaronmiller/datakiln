/**
 * The run manager: accepts run requests, holds them in a queue while the
 * configured number of runs is active, executes them, keeps their events for
 * live subscribers, and reads finished runs back from disk.
 */
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { type BrowserHost, RunRecorder, readEvents, readJson, runPlan, writeJsonAtomic } from '@datakiln/executor';
import {
  type DocumentContext,
  GENERATOR,
  type Issue,
  type Molecule,
  type Plan,
  type QueueState,
  type RunEvent,
  type RunRecord,
  type RunRequest,
  type RunSummary,
  type Workflow,
  applyEvent,
  compileWorkflow,
  hasErrors,
  planSteps,
  registryHash,
  shapeMolecule,
  shapeWorkflow,
  validateMolecule,
  workflowForMolecule,
} from '@datakiln/schema';
import { ApiFailure, badRequest, notFound } from './errors.ts';
import type { Store } from './store.ts';

const RUN_ID = /^run_[a-z0-9]+_[a-z0-9]+$/;
const SESSION = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const FINAL = new Set(['succeeded', 'failed', 'cancelled', 'interrupted']);

type Listener = (event: RunEvent | null) => void;

interface Live {
  record: RunRecord;
  plan: Plan;
  runDir: string;
  events: RunEvent[];
  listeners: Set<Listener>;
  controller: AbortController;
  recorder: RunRecorder;
  session: string;
  started: boolean;
  finished: Promise<RunRecord>;
  finish: (record: RunRecord) => void;
}

export interface RunManagerOptions {
  store: Store;
  host: BrowserHost;
  /** The service's own address, for profile addresses that contain `{origin}`. */
  origin: () => string;
  env?: Readonly<Record<string, string | undefined>>;
  fetch?: typeof fetch;
}

function newRunId(): string {
  return `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8).padEnd(6, '0')}`;
}

export function summarize(record: RunRecord, queuePosition?: number): RunSummary {
  const count = (status: string): number => record.steps.filter((s) => s.status === status).length;
  const summary: RunSummary = {
    id: record.id,
    status: record.status,
    workflow: record.workflow,
    origin: record.origin,
    trigger: record.trigger,
    profile: record.profile,
    created_at: record.created_at,
    steps: { total: record.steps.length, succeeded: count('succeeded'), failed: count('failed'), skipped: count('skipped') },
    artifacts: record.artifacts.length,
  };
  if (record.started_at) summary.started_at = record.started_at;
  if (record.finished_at) summary.finished_at = record.finished_at;
  if (record.duration_ms !== undefined) summary.duration_ms = record.duration_ms;
  if (record.error) summary.error = { code: record.error.code, message: record.error.message, ...(record.error.step ? { step: record.error.step } : {}) };
  if (queuePosition !== undefined) summary.queue_position = queuePosition;
  return summary;
}

export class RunManager {
  private readonly live = new Map<string, Live>();
  private readonly queue: string[] = [];
  private readonly active = new Set<string>();
  private readonly busySessions = new Set<string>();
  private readonly store: Store;

  constructor(private readonly options: RunManagerOptions) {
    this.store = options.store;
  }

  /** Mark runs that were waiting or active when the service last stopped. */
  async recover(): Promise<number> {
    let changed = 0;
    for (const id of await this.storedIds()) {
      const dir = join(this.store.runsDir, id);
      const record = await readJson<RunRecord>(join(dir, 'run.json'));
      if (!record || FINAL.has(record.status)) continue;
      const plan = await readJson<Plan>(join(dir, 'plan.json'));
      const rebuilt: RunRecord = { ...record, steps: plan ? planSteps(plan) : [], artifacts: [] };
      for (const event of await readEvents(dir)) applyEvent(rebuilt, event);
      const now = new Date().toISOString();
      for (const step of rebuilt.steps) {
        if (step.status === 'running') Object.assign(step, { status: 'failed', finished_at: now, error: { code: 'CANCELLED', message: 'The service stopped while this step was running.' } });
      }
      rebuilt.status = 'interrupted';
      rebuilt.finished_at = now;
      rebuilt.error = { code: 'CANCELLED', message: 'The service stopped before this run finished.', hint: 'Run it again; steps do not resume part-way.' };
      await writeJsonAtomic(join(dir, 'run.json'), rebuilt);
      await writeJsonAtomic(join(dir, 'artifacts', 'index.json'), { run_id: rebuilt.id, artifacts: rebuilt.artifacts });
      changed += 1;
    }
    return changed;
  }

  private async storedIds(): Promise<string[]> {
    try {
      return (await readdir(this.store.runsDir)).filter((name) => RUN_ID.test(name)).sort().reverse();
    } catch {
      return [];
    }
  }

  /** Resolve a request to the document it runs and the inputs it runs with. */
  private resolve(request: RunRequest): { workflow: Workflow; origin: RunRecord['origin']; inputs: Record<string, unknown>; issues: Issue[]; ctx: DocumentContext } {
    let ctx = this.store.context();
    const named = [request.workflow_id, request.workflow, request.molecule_id, request.molecule].filter((v) => v !== undefined && v !== null).length;
    if (named !== 1) throw badRequest('Name exactly one thing to run: "workflow_id", "workflow", "molecule_id" or "molecule".');
    if (request.molecule_id !== undefined || request.molecule !== undefined) {
      let molecule: Molecule;
      if (request.molecule_id !== undefined) {
        molecule = this.store.molecule(String(request.molecule_id));
      } else {
        const shaped = shapeMolecule(request.molecule);
        if (!shaped.ok) throw badRequest(shaped.message);
        molecule = shaped.value;
        // An unsaved molecule is compiled against a context that contains it.
        ctx = { ...ctx, molecules: { ...ctx.molecules, [molecule.id]: molecule } };
      }
      const inputs: Record<string, unknown> = { input: request.input ?? request.inputs?.input ?? '' };
      for (const p of molecule.params) inputs[`p_${p.name}`] = request.params?.[p.name] ?? request.inputs?.[`p_${p.name}`];
      return { workflow: { ...workflowForMolecule(molecule), revision: molecule.revision }, origin: 'molecule', inputs, issues: validateMolecule(molecule, ctx), ctx };
    }
    if (request.workflow_id !== undefined) return { workflow: this.store.workflow(String(request.workflow_id)), origin: 'stored', inputs: request.inputs ?? {}, issues: [], ctx };
    const shaped = shapeWorkflow(request.workflow);
    if (!shaped.ok) throw badRequest(shaped.message);
    return { workflow: shaped.value, origin: 'inline', inputs: request.inputs ?? {}, issues: [], ctx };
  }

  /** Validate, compile and queue a run. Returns its opening record. */
  async create(request: RunRequest): Promise<RunRecord> {
    const resolved = this.resolve(request);
    if (hasErrors(resolved.issues)) throw new ApiFailure(422, 'INVALID_DOCUMENT', 'This molecule has problems that must be fixed before it can run.', { issues: resolved.issues });
    const ctx = resolved.ctx;
    const compiled = compileWorkflow(resolved.workflow, ctx);
    if (!compiled.ok) throw new ApiFailure(422, 'INVALID_DOCUMENT', 'This workflow has problems that must be fixed before it can run.', { issues: compiled.issues });
    const plan = compiled.plan;
    for (const input of plan.inputs) {
      const given = resolved.inputs[input.name];
      const empty = (v: unknown): boolean => v === undefined || v === null || v === '';
      if (input.required && empty(given) && empty(input.default)) throw new ApiFailure(422, 'INPUT_REQUIRED', `The input "${input.label || input.name}" is required.`);
    }
    const settings = this.store.settings();
    const profile = request.profile ?? plan.settings.profile ?? settings.default_profile ?? '';
    const registry = this.store.selectors();
    if (profile !== '' && !registry.profiles[profile]) throw new ApiFailure(422, 'UNKNOWN_PROFILE', `There is no selector profile named "${profile}".`, { hint: 'Choose one from the Selectors screen, or leave the profile empty.' });
    const session = request.session ?? plan.settings.session ?? '';
    if (session !== '' && !SESSION.test(session)) throw new ApiFailure(422, 'SESSION_INVALID', `"${session}" is not a valid session name.`, { hint: 'Use lower-case letters, digits, hyphens and underscores.' });

    const id = newRunId();
    const runDir = join(this.store.runsDir, id);
    const record: RunRecord = {
      schema: 'datakiln.run/v1',
      id,
      status: 'queued',
      workflow: plan.workflow,
      origin: resolved.origin,
      trigger: request.trigger === 'extension' || request.trigger === 'api' ? request.trigger : 'workbench',
      inputs: resolved.inputs,
      profile,
      session,
      selectors_version: registry.version,
      registry_hash: registryHash(),
      created_at: new Date().toISOString(),
      steps: planSteps(plan),
      artifacts: [],
      generator: { ...GENERATOR },
    };
    const recorder = new RunRecorder(runDir, record);
    await recorder.open(plan);
    let finish!: (record: RunRecord) => void;
    const finished = new Promise<RunRecord>((resolve) => (finish = resolve));
    this.live.set(id, { record, plan, runDir, events: [], listeners: new Set(), controller: new AbortController(), recorder, session, started: false, finished, finish });
    this.queue.push(id);
    this.pump();
    return record;
  }

  /** Start waiting runs, in request order, while there is capacity. Runs that share a saved session never overlap. */
  private pump(): void {
    const max = this.store.settings().max_concurrent_runs;
    for (let i = 0; i < this.queue.length && this.active.size < max; ) {
      const id = this.queue[i]!;
      const entry = this.live.get(id);
      if (!entry) {
        this.queue.splice(i, 1);
        continue;
      }
      if (entry.session !== '' && this.busySessions.has(entry.session)) {
        i += 1;
        continue;
      }
      this.queue.splice(i, 1);
      this.active.add(id);
      if (entry.session !== '') this.busySessions.add(entry.session);
      void this.execute(entry);
    }
  }

  private async execute(entry: Live): Promise<void> {
    const { record, plan, runDir, recorder } = entry;
    entry.started = true;
    const settings = this.store.settings();
    const registry = this.store.selectors();
    const emit = (event: RunEvent): void => {
      recorder.event(event);
      applyEvent(record, event);
      entry.events.push(event);
      if (event.type === 'selector.resolved' && event.key) {
        for (const tried of event.tried) this.store.noteSelector(event.key, tried, false, event.ts);
        this.store.noteSelector(event.key, event.candidate, true, event.ts);
      }
      if ((event.type === 'step.failed' || event.type === 'step.retrying') && event.error.code === 'SELECTOR_NOT_FOUND' && event.error.key) {
        for (const candidate of event.error.candidates ?? []) this.store.noteSelector(event.error.key, candidate, false, event.ts);
      }
      for (const listener of entry.listeners) listener(event);
    };
    let final: RunRecord;
    try {
      const result = await runPlan({
        runId: record.id,
        plan,
        inputs: record.inputs,
        selectors: registry,
        profile: record.profile,
        origin: this.options.origin(),
        runDir,
        vaultDir: settings.vault_dir || undefined,
        uploadsDir: this.store.uploadsDir,
        sessionsDir: this.store.sessionsDir,
        session: record.session,
        browser: { headless: settings.browser.headless, channel: settings.browser.channel || undefined, slow_mo_ms: settings.browser.slow_mo_ms || undefined },
        host: this.options.host,
        signal: entry.controller.signal,
        onEvent: emit,
        env: this.options.env ?? process.env,
        ...(this.options.fetch ? { fetch: this.options.fetch } : {}),
      });
      final = await recorder.close(result);
    } catch (err) {
      const now = new Date().toISOString();
      const message = err instanceof Error ? err.message : String(err);
      await recorder.mark({ status: 'failed', finished_at: now, error: { code: 'INTERNAL', message: `The run stopped unexpectedly: ${message}` } }).catch(() => undefined);
      final = recorder.record;
    }
    entry.record = final;
    await this.store.flushStats();
    this.active.delete(record.id);
    if (entry.session !== '') this.busySessions.delete(entry.session);
    for (const listener of entry.listeners) listener(null);
    entry.listeners.clear();
    this.live.delete(record.id);
    entry.finish(final);
    this.pump();
  }

  /** Ask a run to stop. A waiting run is cancelled at once; an active one stops before its next step. */
  async cancel(id: string): Promise<RunRecord> {
    const entry = this.live.get(id);
    if (!entry) {
      const record = await this.get(id);
      return record;
    }
    if (!entry.started) {
      const at = this.queue.indexOf(id);
      if (at !== -1) this.queue.splice(at, 1);
      const now = new Date().toISOString();
      for (const step of entry.record.steps) Object.assign(step, { status: 'skipped', reason: 'The run was cancelled before it started.' });
      await entry.recorder.mark({ status: 'cancelled', finished_at: now, duration_ms: 0, error: { code: 'CANCELLED', message: 'The run was cancelled while it was waiting in the queue.' } });
      await writeJsonAtomic(join(entry.runDir, 'artifacts', 'index.json'), { run_id: id, artifacts: [] });
      for (const listener of entry.listeners) listener(null);
      this.live.delete(id);
      entry.finish(entry.record);
      this.pump();
      return entry.record;
    }
    entry.controller.abort();
    return entry.record;
  }

  /** Resolves when a run reaches a final state. */
  async wait(id: string): Promise<RunRecord> {
    const entry = this.live.get(id);
    return entry ? entry.finished : this.get(id);
  }

  async get(id: string): Promise<RunRecord> {
    if (!RUN_ID.test(id)) throw notFound(`run "${id}"`);
    const entry = this.live.get(id);
    if (entry) return entry.record;
    const record = await readJson<RunRecord>(join(this.store.runsDir, id, 'run.json'));
    if (!record) throw notFound(`run "${id}"`);
    return record;
  }

  async plan(id: string): Promise<Plan> {
    if (!RUN_ID.test(id)) throw notFound(`run "${id}"`);
    const plan = this.live.get(id)?.plan ?? (await readJson<Plan>(join(this.store.runsDir, id, 'plan.json')));
    if (!plan) throw notFound(`plan for run "${id}"`);
    return plan;
  }

  async events(id: string, after = 0): Promise<RunEvent[]> {
    if (!RUN_ID.test(id)) throw notFound(`run "${id}"`);
    const entry = this.live.get(id);
    if (entry) return entry.events.filter((e) => e.seq > after);
    await this.get(id);
    return readEvents(join(this.store.runsDir, id), after);
  }

  /**
   * Follow a run: earlier events are replayed, later ones arrive as they
   * happen, and `null` marks the end. Returns a function that stops following.
   */
  async subscribe(id: string, after: number, listener: Listener): Promise<() => void> {
    const entry = this.live.get(id);
    if (!entry) {
      for (const event of await this.events(id, after)) listener(event);
      listener(null);
      return () => undefined;
    }
    for (const event of entry.events) if (event.seq > after) listener(event);
    entry.listeners.add(listener);
    return () => entry.listeners.delete(listener);
  }

  isLive(id: string): boolean {
    return this.live.has(id);
  }

  runDir(id: string): string {
    if (!RUN_ID.test(id)) throw notFound(`run "${id}"`);
    return join(this.store.runsDir, id);
  }

  async list(filter: { workflow?: string; status?: string; limit?: number } = {}): Promise<RunSummary[]> {
    const limit = Math.min(500, Math.max(1, filter.limit ?? 100));
    const out: RunSummary[] = [];
    for (const id of await this.storedIds()) {
      const entry = this.live.get(id);
      const record = entry?.record ?? (await readJson<RunRecord>(join(this.store.runsDir, id, 'run.json')));
      if (!record) continue;
      if (filter.workflow && record.workflow.id !== filter.workflow) continue;
      if (filter.status && record.status !== filter.status) continue;
      const at = this.queue.indexOf(id);
      out.push(summarize(record, at === -1 ? undefined : at + 1));
      if (out.length >= limit) break;
    }
    return out;
  }

  queueState(): QueueState {
    const active = [...this.active].map((id) => this.live.get(id)).filter((e): e is Live => e !== undefined).map((e) => summarize(e.record));
    const queued = this.queue.map((id, i) => ({ entry: this.live.get(id), i })).filter((x): x is { entry: Live; i: number } => x.entry !== undefined).map((x) => summarize(x.entry.record, x.i + 1));
    return { max: this.store.settings().max_concurrent_runs, active, queued };
  }

  /** Remove a finished run and its files. */
  async remove(id: string): Promise<void> {
    if (this.live.has(id)) throw new ApiFailure(409, 'RUN_ACTIVE', 'This run has not finished. Cancel it first.');
    await this.get(id);
    await rm(join(this.store.runsDir, id), { recursive: true, force: true });
  }

  /** Stop everything, for shutdown. Active runs are cancelled and awaited. */
  async shutdown(): Promise<void> {
    const waiting = [...this.live.values()];
    for (const entry of waiting) if (entry.started) entry.controller.abort();
    for (const id of [...this.queue]) await this.cancel(id).catch(() => undefined);
    await Promise.all(waiting.filter((e) => e.started).map((e) => e.finished));
  }
}
