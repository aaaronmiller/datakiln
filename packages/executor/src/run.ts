/**
 * The plan runner. It executes the flat list of primitive invocations that
 * `compileWorkflow` produced, and knows nothing about any particular site or
 * workflow.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  ATOMS,
  ATOM_IDS,
  type ArtifactRecord,
  type AtomId,
  type AtomSpec,
  type Field,
  type ParamDecl,
  type Plan,
  type PlanGroup,
  type PlanStep,
  type RunEvent,
  type RunStatus,
  type Scope,
  type SelectorRegistry,
  type StepError,
  type StepRecord,
  applyDefaults,
  coerce,
  evaluate,
  moleculeFields,
  parse,
  preview,
  renderValue,
  resolveTarget,
  rewriteUrl,
  siteBaseUrl,
} from '@datakiln/schema';
import { ArtifactStore, isInside } from './artifacts.ts';
import { type BrowserHost, BrowserSession, type BrowserSettings, detectBarrier } from './browser.ts';
import type { ArtifactSpec, BodyResult, Handler, HandlerTable, InputSource, ResolvedElement, StepContext } from './context.ts';
import { KilnError, StepFailure, isAbort, toStepError } from './errors.ts';
import { handlers as defaultHandlers } from './handlers/index.ts';
import { locate } from './locate.ts';

export interface RunOptions {
  runId: string;
  plan: Plan;
  inputs?: Record<string, unknown>;
  selectors: SelectorRegistry;
  /** Selector profile. Empty for the registry as written. */
  profile?: string;
  /** The service's own address, substituted for `{origin}` in profile addresses. */
  origin: string;
  /** Folder for this run's files. */
  runDir: string;
  /** Notes folder that export steps may also write to. */
  vaultDir?: string;
  /** Folder that attach-file steps may read from. */
  uploadsDir?: string;
  sessionsDir?: string;
  /** Saved browser session to use. Overrides the workflow's own setting. */
  session?: string;
  browser?: BrowserSettings;
  host?: BrowserHost;
  signal?: AbortSignal;
  onEvent?: (event: RunEvent) => void;
  env?: Readonly<Record<string, string | undefined>>;
  handlers?: HandlerTable;
  fetch?: typeof fetch;
}

export interface RunResult {
  status: RunStatus;
  error?: StepError & { step?: string; node?: string; atom?: string; attempts?: number };
  steps: StepRecord[];
  artifacts: ArtifactRecord[];
  /** Outputs of every node-level step and group, by identifier. */
  outputs: Record<string, Record<string, unknown>>;
  started_at: string;
  finished_at: string;
  duration_ms: number;
  profile: string;
  session: string;
  selectors_version: number;
}

/** Fail unless the handler table and the registry name exactly the same primitives. */
export function assertHandlersComplete(table: Readonly<Record<string, unknown>> = defaultHandlers): void {
  const missing = ATOM_IDS.filter((id) => typeof table[id] !== 'function');
  const extra = Object.keys(table).filter((id) => !(ATOM_IDS as readonly string[]).includes(id));
  if (missing.length > 0 || extra.length > 0) {
    const parts = [
      missing.length > 0 ? `no implementation for: ${missing.join(', ')}` : '',
      extra.length > 0 ? `implementation without a registry entry: ${extra.join(', ')}` : '',
    ].filter(Boolean);
    throw new Error(`The executor and the primitive registry disagree (${parts.join('; ')}).`);
  }
}

const PROVIDER_KEY_NAMES = ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'DATAKILN_OPENAI_API_KEY'];
const SECRET_PREFIX = 'DATAKILN_SECRET_';

function collectSecrets(env: Readonly<Record<string, string | undefined>>): { view: Record<string, string>; values: string[] } {
  const view: Record<string, string> = {};
  const values = new Set<string>();
  for (const [name, value] of Object.entries(env)) {
    if (!value) continue;
    if (name.startsWith(SECRET_PREFIX)) {
      view[name.slice(SECRET_PREFIX.length)] = value;
      if (value.length >= 4) values.add(value);
    } else if (PROVIDER_KEY_NAMES.includes(name) && value.length >= 4) {
      values.add(value);
    }
  }
  return { view, values: [...values].sort((a, b) => b.length - a.length) };
}

interface Frame {
  /** Outputs by step identifier as references see them. */
  steps: Record<string, Record<string, unknown>>;
  params: Record<string, unknown>;
  inputs: Record<string, unknown>;
  /** A molecule: each step receives the previous step's first output. */
  chain: boolean;
  groupInput?: unknown;
  last?: unknown;
  hasLast?: boolean;
}

interface StepRef {
  step: string;
  node: string;
  atom: AtomId;
  label: string;
  group?: string;
  molecule?: string;
  iteration?: number;
}

function bindParams(decls: ParamDecl[], bindings: Record<string, unknown>, render: (value: unknown) => unknown): Record<string, unknown> {
  const fields = moleculeFields({ params: decls } as never);
  const filled = applyDefaults(fields, bindings);
  const out: Record<string, unknown> = {};
  for (const [name, f] of Object.entries(fields)) {
    let value: unknown;
    try {
      value = render(filled[name]);
    } catch (err) {
      throw new KilnError('PARAM_INVALID', `Molecule parameter "${f.label}": ${(err as Error).message}`);
    }
    const c = coerce(f, value);
    if (!c.ok) throw new KilnError('PARAM_INVALID', `Molecule parameter: ${c.message}`);
    out[name] = c.value;
  }
  return out;
}

function prepareInputs(plan: Plan, given: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const input of plan.inputs) {
    let value = given[input.name];
    if (value === undefined || value === null || value === '') value = input.default;
    if (value === undefined || value === null || value === '') {
      if (input.required) throw new KilnError('PARAM_INVALID', `The input "${input.label || input.name}" is required.`);
      out[input.name] = input.kind === 'list' ? [] : '';
      continue;
    }
    if (typeof value === 'string') {
      const text = value.trim();
      if (input.kind === 'number') {
        const n = Number(text);
        if (Number.isNaN(n)) throw new KilnError('PARAM_INVALID', `The input "${input.label || input.name}" must be a number.`);
        value = n;
      } else if (input.kind === 'boolean') {
        value = text === 'true' || text === 'yes' || text === '1';
      } else if (input.kind === 'list') {
        value = text.startsWith('[') ? safeJson(text, () => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) : text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      } else if (input.kind === 'json') {
        value = safeJson(text, () => value);
      } else if (input.kind === 'url') {
        value = text;
      }
    }
    if (input.options && input.options.length > 0 && !input.options.includes(String(value))) {
      throw new KilnError('PARAM_INVALID', `The input "${input.label || input.name}" must be one of ${input.options.join(', ')}, not "${String(value)}".`);
    }
    out[input.name] = value;
  }
  return out;
}

function safeJson(text: string, fallback: () => unknown): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return fallback();
  }
}

const hasOwn = (obj: object | undefined, key: string): boolean => obj !== undefined && Object.prototype.hasOwnProperty.call(obj, key);
const safeFile = (id: string): string => id.replace(/[^a-zA-Z0-9_.-]+/g, '_');

export async function runPlan(options: RunOptions): Promise<RunResult> {
  const table = options.handlers ?? defaultHandlers;
  assertHandlersComplete(table);

  const { plan, selectors, runId } = options;
  const env = options.env ?? process.env;
  const profile = options.profile ?? plan.settings.profile ?? '';
  const sessionName = options.session ?? plan.settings.session ?? '';
  const startedAt = new Date();
  const secrets = collectSecrets(env);
  const artifacts: ArtifactRecord[] = [];
  const store = new ArtifactStore(options.runDir, options.vaultDir);
  const session = new BrowserSession({ host: options.host, settings: options.browser, sessionsDir: options.sessionsDir, session: sessionName });
  const runAbort = new AbortController();
  const onOuterAbort = () => {
    runAbort.abort();
    void session.close();
  };
  if (options.signal?.aborted) onOuterAbort();
  else options.signal?.addEventListener('abort', onOuterAbort, { once: true });

  const redact = (text: string): string => {
    let out = text;
    for (const value of secrets.values) {
      if (out.includes(value)) out = out.split(value).join('[redacted]');
      const escaped = JSON.stringify(value).slice(1, -1);
      if (escaped !== value && out.includes(escaped)) out = out.split(escaped).join('[redacted]');
    }
    return out;
  };

  // ── events and step records ──
  let seq = 0;
  const records = new Map<string, StepRecord>();
  const recordFor = (ref: StepRef): StepRecord => {
    let rec = records.get(ref.step);
    if (!rec) {
      rec = { ...ref, status: 'waiting', attempts: 0 };
      records.set(ref.step, rec);
    }
    return rec;
  };
  const emit = (body: Record<string, unknown> & { type: RunEvent['type'] }): void => {
    let event = { seq: ++seq, ts: new Date().toISOString(), run_id: runId, ...body } as unknown as RunEvent;
    if (secrets.values.length > 0) event = JSON.parse(redact(JSON.stringify(event))) as RunEvent;
    switch (event.type) {
      case 'step.started': {
        const rec = recordFor(event);
        rec.status = 'running';
        rec.attempts = event.attempt;
        rec.started_at ??= event.ts;
        break;
      }
      case 'step.succeeded': {
        const rec = recordFor(event);
        Object.assign(rec, { status: 'succeeded', attempts: event.attempts, finished_at: event.ts, duration_ms: event.duration_ms, outputs: event.outputs });
        delete rec.error;
        break;
      }
      case 'step.failed': {
        const rec = recordFor(event);
        Object.assign(rec, { status: 'failed', attempts: event.attempts, finished_at: event.ts, duration_ms: event.duration_ms, error: event.error });
        break;
      }
      case 'step.skipped': {
        const rec = recordFor(event);
        Object.assign(rec, { status: 'skipped', reason: event.reason, finished_at: event.ts });
        break;
      }
      default:
        break;
    }
    try {
      options.onEvent?.(event);
    } catch {
      // A listener must not be able to break the run.
    }
  };

  const refOf = (step: PlanStep, prefix = '', extra: Partial<StepRef> = {}): StepRef => {
    const ref: StepRef = { step: prefix + step.id, node: step.node, atom: step.atom, label: step.label, ...extra };
    if (step.group !== undefined && ref.group === undefined) ref.group = step.group;
    if (step.molecule !== undefined && ref.molecule === undefined) ref.molecule = step.molecule;
    return ref;
  };
  for (const step of plan.steps) recordFor(refOf(step));

  // ── scope ──
  const sitesView: Record<string, unknown> = {};
  for (const [id, site] of Object.entries(selectors.sites)) sitesView[id] = { name: site.name, base_url: siteBaseUrl(selectors, profile, id, options.origin) };
  const runInfo = {
    id: runId,
    started_at: startedAt.toISOString(),
    date: startedAt.toISOString().slice(0, 10),
    time: startedAt.toISOString().slice(11, 19).replace(/:/g, '-'),
    workflow_id: plan.workflow.id,
    workflow_name: plan.workflow.name,
    workflow_revision: plan.workflow.revision,
    profile,
    selectors_version: selectors.version,
  };
  const scopeFor = (frame: Frame, input: unknown, locals?: Record<string, unknown>): Scope => ({
    input,
    inputs: frame.inputs,
    steps: frame.steps,
    params: frame.params,
    run: runInfo,
    sites: sitesView,
    secrets: secrets.view,
    ...(locals ?? {}),
  });

  const throwIfCancelled = (): void => {
    if (runAbort.signal.aborted) throw new KilnError('CANCELLED', 'The run was cancelled.');
  };

  // ── one step ──
  async function execStep(step: PlanStep, frame: Frame, ref: StepRef, input: unknown, sources: InputSource[]): Promise<'done' | 'skipped'> {
    throwIfCancelled();
    const atom = ATOMS[step.atom] as unknown as AtomSpec;
    const key = step.local_id ?? step.id;
    const scope = scopeFor(frame, input);

    if (step.when) {
      let pass: unknown;
      try {
        pass = evaluate(parse(step.when), scope);
      } catch (err) {
        const error: StepError = { code: 'PARAM_INVALID', message: `Only when: ${(err as Error).message}` };
        emit({ type: 'step.started', attempt: 1, ...ref });
        emit({ type: 'step.failed', attempts: 1, duration_ms: 0, error, continued: false, ...ref });
        throw new StepFailure(error, { step: ref.step, node: ref.node, atom: ref.atom, attempts: 1 });
      }
      if (!pass) {
        emit({ type: 'step.skipped', reason: `Its condition (${step.when}) was false.`, ...ref });
        return 'skipped';
      }
    }

    const handler = table[step.atom] as Handler<AtomId>;
    const maxAttempts = step.policy.retries + 1;
    for (let attempt = 1; ; attempt++) {
      throwIfCancelled();
      const began = performance.now();
      emit({ type: 'step.started', attempt, ...ref });
      const stepAbort = new AbortController();
      const relay = () => stepAbort.abort();
      runAbort.signal.addEventListener('abort', relay, { once: true });
      const limit = step.policy.timeout_ms;
      const deadline = limit > 0 ? began + limit : null;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const params = renderParams(atom, step, scope);
        const ctx = makeContext(step, ref, frame, input, sources, stepAbort.signal, deadline);
        const work = Promise.resolve().then(() => handler(params as never, ctx));
        work.catch(() => undefined);
        const guard = new Promise<never>((_, reject) => {
          if (limit > 0) {
            timer = setTimeout(() => {
              reject(new KilnError('TIMEOUT', `The step passed its time limit of ${limit} ms.`, { hint: 'Raise the step\u2019s time limit if the page needs longer.' }));
              stepAbort.abort();
            }, limit);
          }
          runAbort.signal.addEventListener('abort', () => reject(new KilnError('CANCELLED', 'The run was cancelled.')), { once: true });
        });
        guard.catch(() => undefined);
        const outputs = ((await Promise.race([work, guard])) ?? {}) as Record<string, unknown>;
        for (const name of Object.keys(outputs)) {
          if (!atom.outputs.some((p) => p.name === name)) throw new KilnError('INTERNAL', `${atom.id} returned an output it does not declare: ${name}.`);
        }
        frame.steps[key] = outputs;
        if (frame.chain) {
          const main = atom.outputs[0]?.name;
          if (main !== undefined && hasOwn(outputs, main)) {
            frame.last = outputs[main];
            frame.hasLast = true;
          }
        }
        await persistStep(ref, outputs);
        emit({ type: 'step.succeeded', attempts: attempt, duration_ms: Math.round(performance.now() - began), outputs: preview(outputs) as Record<string, unknown>, ...ref });
        if (atom.family === 'page' && (plan.settings.step_delay_ms ?? 0) > 0) await sleep(plan.settings.step_delay_ms!, runAbort.signal);
        return 'done';
      } catch (err) {
        if (runAbort.signal.aborted || (err instanceof KilnError && err.code === 'CANCELLED')) throw new KilnError('CANCELLED', 'The run was cancelled.');
        if (err instanceof StepFailure) {
          // A step inside a repeat already reported itself; this step fails with it.
          emit({ type: 'step.failed', attempts: attempt, duration_ms: Math.round(performance.now() - began), error: { ...err.error, message: `${err.where.step}: ${err.error.message}` }, continued: false, ...ref });
          throw err;
        }
        const error = isAbort(err) ? ({ code: 'STEP_FAILED', message: 'The browser closed while the step was running.' } satisfies StepError) : toStepError(err);
        const retryable = !['PARAM_INVALID', 'BLOCKED', 'EXPORT_REFUSED', 'INTERNAL'].includes(error.code);
        if (attempt < maxAttempts && retryable) {
          emit({ type: 'step.retrying', attempt, error, delay_ms: step.policy.retry_delay_ms, ...ref });
          await sleep(step.policy.retry_delay_ms, runAbort.signal);
          continue;
        }
        const continued = step.policy.on_error === 'continue';
        emit({ type: 'step.failed', attempts: attempt, duration_ms: Math.round(performance.now() - began), error, continued, ...ref });
        if (!continued) throw new StepFailure(error, { step: ref.step, node: ref.node, atom: ref.atom, attempts: attempt });
        // Allowed to fail: later steps still run, and read nothing from this one.
        const empty: Record<string, unknown> = {};
        for (const port of atom.outputs) empty[port.name] = undefined;
        frame.steps[key] = empty;
        return 'done';
      } finally {
        if (timer) clearTimeout(timer);
        runAbort.signal.removeEventListener('abort', relay);
      }
    }
  }

  function renderParams(atom: AtomSpec, step: PlanStep, scope: Scope): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [name, f] of Object.entries(atom.params) as [string, Field][]) {
      let value = step.params[name];
      if (!f.deferred) {
        try {
          value = renderValue(value, scope);
        } catch (err) {
          throw new KilnError('PARAM_INVALID', `${f.label}: ${(err as Error).message}`);
        }
      }
      const c = coerce(f, value);
      if (!c.ok) throw new KilnError('PARAM_INVALID', c.message);
      out[name] = c.value;
    }
    return out;
  }

  async function persistStep(ref: StepRef, outputs: Record<string, unknown>): Promise<void> {
    try {
      const dir = join(options.runDir, 'steps');
      await mkdir(dir, { recursive: true });
      const body = redact(JSON.stringify({ step: ref.step, node: ref.node, atom: ref.atom, outputs }, (_k, v) => (v === undefined ? null : v), 2));
      await writeFile(join(dir, `${safeFile(ref.step)}.json`), body);
    } catch {
      // Step files are a convenience for inspection; the event log is the record.
    }
  }

  function makeContext(step: PlanStep, ref: StepRef, frame: Frame, input: unknown, sources: InputSource[], signal: AbortSignal, deadline: number | null): StepContext {
    const remaining = (fallback = 30_000): number => (deadline === null ? fallback : Math.max(1, Math.floor(deadline - performance.now())));
    const ctx: StepContext = {
      step,
      runId,
      input,
      sources,
      signal,
      env,
      origin: options.origin,
      profile,
      selectors,
      fetch: options.fetch ?? fetch,
      run: runInfo,
      remaining,
      page: () => session.page(),
      resolveTarget(target) {
        const resolved = resolveTarget(selectors, profile, target);
        if (!resolved) throw new KilnError('PARAM_INVALID', `"${target}" is not a key in the selector registry.`, { hint: 'Add it in the selector lab, or write a selector instead.' });
        if (resolved.candidates.length === 0) throw new KilnError('PARAM_INVALID', 'The element target is empty.');
        return resolved;
      },
      resolveUrl: (url) => rewriteUrl(selectors, profile, url, options.origin).url,
      async locate(target, opts = {}): Promise<ResolvedElement | null> {
        const resolved = ctx.resolveTarget(target);
        const page = await session.page();
        const budget = opts.optional ? Math.min(remaining(), 2500) : remaining();
        const outcome = await locate(page, { candidates: resolved.candidates, deadline: performance.now() + Math.max(50, budget - 200), state: opts.state ?? 'visible', signal });
        const url = page.url();
        if (outcome.found) {
          emit({
            type: 'selector.resolved',
            key: resolved.key ?? null,
            candidate: outcome.candidate,
            index: outcome.index,
            fallback: outcome.index > 0,
            matches: outcome.count,
            tried: outcome.tried,
            url,
            ...ref,
          });
          return { locator: outcome.locator, count: outcome.count, candidate: outcome.candidate, index: outcome.index, key: resolved.key ?? null };
        }
        if (outcome.invalid.length === resolved.candidates.length) {
          throw new KilnError('PARAM_INVALID', `None of the selectors for ${resolved.key ? `@${resolved.key}` : 'this element'} is valid: ${outcome.invalid.join(' | ')}`);
        }
        if (opts.optional) {
          emit({ type: 'log', level: 'info', message: `Optional element ${resolved.key ? `@${resolved.key}` : resolved.candidates[0]} was not found; continuing.`, step: ref.step, node: ref.node });
          return null;
        }
        const barrier = await detectBarrier(page);
        if (barrier) throw new KilnError('BLOCKED', `${barrier.detail} (${url})`, { barrier: barrier.kind, url, hint: 'Open the site yourself, complete the check, and save the session before running again.' });
        const name = resolved.key ? `the key @${resolved.key}` : 'the selector';
        throw new KilnError('SELECTOR_NOT_FOUND', `No alternative of ${name} matched an element on ${url}. Tried: ${resolved.candidates.join(' | ')}`, {
          key: resolved.key,
          candidates: resolved.candidates,
          url,
          hint: resolved.key ? 'Open the key in the selector lab, test it against the page, and add an alternative that matches.' : 'Check the selector against the page.',
        });
      },
      scope: (locals) => scopeFor(frame, input, locals),
      evaluate: (expression, locals) => evaluate(parse(expression), scopeFor(frame, input, locals)),
      render: (template, locals) => renderValue(template, scopeFor(frame, input, locals)),
      sleep: (ms) => sleep(ms, signal),
      log: (level, message) => emit({ type: 'log', level, message, step: ref.step, node: ref.node }),
      async writeArtifact(spec: ArtifactSpec) {
        const content = typeof spec.content === 'string' ? redact(spec.content) : spec.content;
        const record = await store.write({ ...spec, content }, ref.step, new Date());
        const { absolute_path: _absolute, ...publicRecord } = record;
        artifacts.push(publicRecord);
        emit({ type: 'artifact.created', step: ref.step, node: ref.node, artifact: publicRecord });
        return record;
      },
      runBody: (molecule, bindings, bodyInput, iteration) => runBody(ref, molecule, bindings, bodyInput, iteration, signal),
      readablePath(path) {
        const roots = [options.uploadsDir, join(options.runDir, 'artifacts'), options.vaultDir].filter((r): r is string => Boolean(r));
        for (const root of roots) {
          const candidate = resolve(root, path);
          if (isInside(root, candidate)) return candidate;
        }
        throw new KilnError('PARAM_INVALID', `"${path}" is outside the folders a run may read from.`, { hint: 'Put the file in the uploads folder, or use the path output of an export step.' });
      },
      emit,
      redact,
    };
    return ctx;
  }

  async function runBody(parent: StepRef, moleculeId: string, bindings: Record<string, unknown>, input: unknown, iteration: number, parentSignal: AbortSignal): Promise<BodyResult> {
    const body = plan.bodies[moleculeId];
    if (!body) throw new KilnError('PARAM_INVALID', `The molecule "${moleculeId}" is not part of this plan.`);
    const frame: Frame = { steps: {}, params: bindParams(body.params, bindings, (v) => v), inputs: {}, chain: true, groupInput: input };
    const prefix = `${parent.step}[${iteration}]/`;
    for (const step of body.steps) {
      const ref = refOf(step, prefix, { node: parent.node, group: parent.group ?? parent.node, molecule: body.molecule, iteration });
      // The repeat step itself ran out of time or was stopped: do not start another inner step.
      if (parentSignal.aborted) throw new KilnError('TIMEOUT', 'The repeat step passed its time limit.');
      await execStep(step, frame, ref, chainInput(step, frame), []);
    }
    const outputs: Record<string, unknown> = {};
    for (const o of body.outputs) outputs[o.name] = frame.steps[o.step]?.[o.port];
    return { outputs };
  }

  function chainInput(step: PlanStep, frame: Frame): unknown {
    if (step.input_from) {
      const dot = step.input_from.indexOf('.');
      return frame.steps[step.input_from.slice(0, dot)]?.[step.input_from.slice(dot + 1)];
    }
    return frame.hasLast ? frame.last : frame.groupInput;
  }

  // ── the run ──
  let status: RunStatus = 'succeeded';
  let failure: RunResult['error'];
  const root: Frame = { steps: {}, params: {}, inputs: {}, chain: false };
  const live = new Map<string, boolean>();
  const isLive = (src: { step: string; port: string }): boolean => live.get(src.step) === true && hasOwn(root.steps[src.step], src.port);
  const liveSources = (sources: readonly { step: string; port: string }[]): InputSource[] => sources.filter(isLive).map((s) => ({ ...s, value: root.steps[s.step]![s.port] }));
  const groups = new Map<string, { skipped: boolean; frame?: Frame }>();

  emit({ type: 'run.started', workflow: plan.workflow, profile, selectors_version: selectors.version, steps: plan.steps.length });
  try {
    await mkdir(join(options.runDir, 'artifacts'), { recursive: true });
    root.inputs = prepareInputs(plan, options.inputs ?? {});
    if (profile !== '' && !selectors.profiles[profile]) throw new KilnError('PARAM_INVALID', `The selector registry has no profile named "${profile}".`);

    for (const step of plan.steps) {
      throwIfCancelled();
      const ref = refOf(step);

      if (step.group !== undefined) {
        const group = plan.groups[step.group] as PlanGroup;
        let state = groups.get(group.id);
        if (!state) {
          const sources = liveSources(group.sources);
          if (group.sources.length > 0 && sources.length === 0) {
            state = { skipped: true };
          } else {
            const input = sources[0]?.value;
            try {
              const params = bindParams(group.params, group.bindings, (v) => renderValue(v, scopeFor(root, input)));
              state = { skipped: false, frame: { steps: {}, params, inputs: {}, chain: true, groupInput: input } };
            } catch (err) {
              const error = toStepError(err);
              emit({ type: 'step.started', attempt: 1, ...ref });
              emit({ type: 'step.failed', attempts: 1, duration_ms: 0, error, continued: false, ...ref });
              throw new StepFailure(error, { step: ref.step, node: ref.node, atom: ref.atom, attempts: 1 });
            }
          }
          groups.set(group.id, state);
        }
        if (state.skipped || !state.frame) {
          emit({ type: 'step.skipped', reason: 'Nothing reached this step: every wire into it was skipped.', ...ref });
        } else {
          await execStep(step, state.frame, ref, chainInput(step, state.frame), []);
        }
        if (step.id === group.steps[group.steps.length - 1]) {
          if (state.frame) {
            const outputs: Record<string, unknown> = {};
            for (const o of group.outputs) outputs[o.name] = state.frame.steps[o.step.slice(group.id.length + 1)]?.[o.port];
            root.steps[group.id] = outputs;
            live.set(group.id, true);
          } else {
            live.set(group.id, false);
          }
        }
        continue;
      }

      const sources = liveSources(step.sources);
      if (step.sources.length > 0 && sources.length === 0) {
        emit({ type: 'step.skipped', reason: 'Nothing reached this step: every wire into it was skipped.', ...ref });
        live.set(step.id, false);
        continue;
      }
      const gathers = (ATOMS[step.atom] as unknown as AtomSpec).inputs[0]?.multiple === true;
      const input = gathers ? sources.map((s) => s.value) : sources[0]?.value;
      const outcome = await execStep(step, root, ref, input, sources);
      live.set(step.id, outcome === 'done');
    }
  } catch (err) {
    if (runAbort.signal.aborted || (err instanceof KilnError && err.code === 'CANCELLED')) {
      status = 'cancelled';
      failure = { code: 'CANCELLED', message: 'The run was cancelled.' };
    } else if (err instanceof StepFailure) {
      status = 'failed';
      failure = { ...err.error, ...err.where };
    } else {
      status = 'failed';
      failure = toStepError(err);
      if (failure.code === 'STEP_FAILED') failure.code = 'INTERNAL';
    }
  } finally {
    options.signal?.removeEventListener('abort', onOuterAbort);
    await session.close();
  }

  const finishedAt = new Date();
  for (const rec of records.values()) {
    if (rec.status === 'running') Object.assign(rec, { status: 'failed', error: failure ?? { code: 'CANCELLED', message: 'The run ended while this step was running.' }, finished_at: finishedAt.toISOString() });
  }
  const duration = finishedAt.getTime() - startedAt.getTime();
  emit({ type: 'run.finished', status, duration_ms: duration, ...(failure ? { error: failure } : {}) });

  return {
    status,
    error: failure ? (JSON.parse(redact(JSON.stringify(failure))) as RunResult['error']) : undefined,
    steps: [...records.values()],
    artifacts,
    outputs: secrets.values.length > 0 ? (JSON.parse(redact(JSON.stringify(root.steps, (_k, v) => (v === undefined ? null : v)))) as Record<string, Record<string, unknown>>) : root.steps,
    started_at: startedAt.toISOString(),
    finished_at: finishedAt.toISOString(),
    duration_ms: duration,
    profile,
    session: sessionName,
    selectors_version: selectors.version,
  };
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    if (signal?.aborted) return reject(new KilnError('CANCELLED', 'The run was cancelled.'));
    if (ms <= 0) return resolvePromise();
    const onAbort = () => {
      clearTimeout(timer);
      reject(new KilnError('CANCELLED', 'The run was cancelled.'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolvePromise();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
