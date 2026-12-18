import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type DocumentContext,
  type Edge,
  type Molecule,
  type Node,
  type Plan,
  type RunEvent,
  type SelectorRegistry,
  type Workflow,
  compileWorkflow,
  createMolecule,
  createWorkflow,
  emptySelectors,
} from '@datakiln/schema';
import { type RunOptions, type RunResult, runPlan } from '../src/index.ts';

export function node(id: string, ref: string, params: Record<string, unknown> = {}, extra: Partial<Node> = {}): Node {
  return { id, kind: 'atom', ref, version: 1, params, position: { x: 0, y: 0 }, ...extra };
}

export function group(id: string, ref: string, params: Record<string, unknown> = {}, extra: Partial<Node> = {}): Node {
  return { id, kind: 'molecule', ref, params, position: { x: 0, y: 0 }, ...extra };
}

/** `edge('a', 'b')` wires the first output named "value"; `edge('a.out', 'b')` names the port. */
export function edge(from: string, to: string): Edge {
  const [fromNode, fromPort] = from.split('.') as [string, string | undefined];
  return { id: `${fromNode}-${fromPort ?? 'value'}-${to}`, from: { node: fromNode, port: fromPort ?? 'value' }, to: { node: to, port: 'in' } };
}

export function workflow(nodes: Node[], edges: Edge[] = [], extra: Partial<Workflow> = {}): Workflow {
  return { ...createWorkflow('test-flow', 'Test flow', '2026-01-01T00:00:00.000Z'), revision: 4, nodes, edges, ...extra };
}

export function molecule(id: string, steps: Molecule['steps'], extra: Partial<Molecule> = {}): Molecule {
  return { ...createMolecule(id, `Molecule ${id}`, '2026-01-01T00:00:00.000Z'), revision: 1, steps, ...extra };
}

export interface Ran {
  result: RunResult;
  events: RunEvent[];
  runDir: string;
  plan: Plan;
  /** Events of one type. */
  of<T extends RunEvent['type']>(type: T): Extract<RunEvent, { type: T }>[];
  status(step: string): string | undefined;
}

export async function run(
  wf: Workflow,
  options: Partial<Omit<RunOptions, 'plan' | 'runDir'>> & { molecules?: Molecule[]; selectors?: SelectorRegistry } = {},
): Promise<Ran> {
  const { molecules = [], selectors = emptySelectors(), ...rest } = options;
  const ctx: DocumentContext = { molecules: Object.fromEntries(molecules.map((m) => [m.id, m])), selectors };
  const compiled = compileWorkflow(wf, ctx);
  if (!compiled.ok) throw new Error(`The test workflow does not compile: ${JSON.stringify(compiled.issues, null, 2)}`);
  const runDir = await mkdtemp(join(tmpdir(), 'dk-run-'));
  const events: RunEvent[] = [];
  const result = await runPlan({
    runId: 'run_test',
    plan: compiled.plan,
    selectors,
    origin: 'http://127.0.0.1:1',
    runDir,
    env: {},
    onEvent: (event) => events.push(event),
    ...rest,
  });
  return {
    result,
    events,
    runDir,
    plan: compiled.plan,
    of: (type) => events.filter((e) => e.type === type) as never,
    status: (step) => result.steps.find((s) => s.step === step)?.status,
  };
}
