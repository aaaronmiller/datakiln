/**
 * Folding run events into a run record. The service uses it to answer for a
 * run that is still going, and the workbench uses it to draw one live, so both
 * show the same state for the same events.
 */
import type { Plan } from './documents.ts';
import type { RunEvent, RunRecord, StepRecord } from './events.ts';

/** Every step of a plan as a waiting record, in plan order. */
export function planSteps(plan: Pick<Plan, 'steps'>): StepRecord[] {
  return plan.steps.map((step) => {
    const rec: StepRecord = { step: step.id, node: step.node, atom: step.atom, label: step.label, status: 'waiting', attempts: 0 };
    if (step.group !== undefined) rec.group = step.group;
    if (step.molecule !== undefined) rec.molecule = step.molecule;
    return rec;
  });
}

function stepFor(record: RunRecord, event: Extract<RunEvent, { step: string; atom: unknown }>): StepRecord {
  let rec = record.steps.find((s) => s.step === event.step);
  if (!rec) {
    rec = { step: event.step, node: event.node, atom: event.atom, label: event.label, status: 'waiting', attempts: 0 };
    if (event.group !== undefined) rec.group = event.group;
    if (event.molecule !== undefined) rec.molecule = event.molecule;
    if (event.iteration !== undefined) rec.iteration = event.iteration;
    // Steps of a repeat appear as they run: keep them after their parent and earlier entries.
    let at = record.steps.length;
    const parent = event.step.slice(0, event.step.indexOf('['));
    if (event.step.includes('[') && parent !== '') {
      const last = record.steps.findLastIndex((s) => s.step === parent || s.step.startsWith(`${parent}[`));
      if (last !== -1) at = last + 1;
    }
    record.steps.splice(at, 0, rec);
  }
  return rec;
}

/** Apply one event to a record, in place. Events must arrive in sequence order. */
export function applyEvent(record: RunRecord, event: RunEvent): RunRecord {
  switch (event.type) {
    case 'run.started':
      record.status = 'running';
      record.started_at = event.ts;
      record.profile = event.profile;
      record.selectors_version = event.selectors_version;
      break;
    case 'step.started': {
      const rec = stepFor(record, event);
      rec.status = 'running';
      rec.attempts = event.attempt;
      rec.started_at ??= event.ts;
      delete rec.error;
      break;
    }
    case 'step.succeeded': {
      const rec = stepFor(record, event);
      Object.assign(rec, { status: 'succeeded', attempts: event.attempts, finished_at: event.ts, duration_ms: event.duration_ms, outputs: event.outputs });
      delete rec.error;
      break;
    }
    case 'step.failed': {
      const rec = stepFor(record, event);
      Object.assign(rec, { status: 'failed', attempts: event.attempts, finished_at: event.ts, duration_ms: event.duration_ms, error: event.error });
      break;
    }
    case 'step.skipped': {
      const rec = stepFor(record, event);
      Object.assign(rec, { status: 'skipped', reason: event.reason, finished_at: event.ts });
      break;
    }
    case 'artifact.created':
      if (!record.artifacts.some((a) => a.path === event.artifact.path)) record.artifacts.push(event.artifact);
      break;
    case 'run.finished':
      record.status = event.status;
      record.finished_at = event.ts;
      record.duration_ms = event.duration_ms;
      if (event.error) record.error = event.error;
      for (const rec of record.steps) {
        if (rec.status === 'running') Object.assign(rec, { status: 'failed', finished_at: event.ts, error: event.error ?? { code: 'CANCELLED', message: 'The run ended while this step was running.' } });
      }
      break;
    default:
      break;
  }
  return record;
}

/** The state of each workflow node, folded from its steps, for colouring a canvas. */
export function nodeStates(steps: readonly StepRecord[]): Record<string, StepRecord['status']> {
  const byNode = new Map<string, StepRecord[]>();
  for (const step of steps) {
    const list = byNode.get(step.node) ?? [];
    list.push(step);
    byNode.set(step.node, list);
  }
  const out: Record<string, StepRecord['status']> = {};
  for (const [node, list] of byNode) {
    if (list.some((s) => s.status === 'running')) out[node] = 'running';
    else if (list.some((s) => s.status === 'failed')) out[node] = 'failed';
    else if (list.every((s) => s.status === 'skipped')) out[node] = 'skipped';
    else if (list.every((s) => s.status === 'succeeded' || s.status === 'skipped')) out[node] = 'succeeded';
    else if (list.some((s) => s.status === 'succeeded')) out[node] = 'running';
    else out[node] = 'waiting';
  }
  return out;
}
