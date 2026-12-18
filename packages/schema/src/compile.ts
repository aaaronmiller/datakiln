/**
 * Compilation: a workflow becomes a flat, ordered plan of primitive
 * invocations. The executor runs plans and nothing else.
 */
import { type AtomId, type AtomSpec, getAtom, registryHash } from './atoms.ts';
import {
  type DocumentContext,
  type Molecule,
  type Plan,
  type PlanBody,
  type PlanGroup,
  type PlanStep,
  type Policy,
  type ResolvedOutput,
  type Source,
  type Workflow,
  type WorkflowSettings,
  createWorkflow,
  splitRef,
} from './documents.ts';
import { applyDefaults } from './fields.ts';
import { clone } from './text.ts';
import { type Issue, hasErrors, validateMolecule, validateWorkflow } from './validate.ts';

export const DEFAULT_TIMEOUT_MS = 30_000;

export type CompileResult = { ok: true; plan: Plan; issues: Issue[] } | { ok: false; issues: Issue[] };

function resolvePolicy(policy: Policy | undefined, atom: AtomSpec, settings: WorkflowSettings): Required<Policy> {
  return {
    retries: policy?.retries ?? 0,
    retry_delay_ms: policy?.retry_delay_ms ?? 500,
    timeout_ms: policy?.timeout_ms ?? atom.default_timeout_ms ?? settings.default_timeout_ms ?? DEFAULT_TIMEOUT_MS,
    on_error: policy?.on_error ?? 'fail',
  };
}

function moleculeOutputsResolved(mol: Molecule, prefix: string): ResolvedOutput[] {
  if (mol.outputs.length > 0) {
    return mol.outputs.map((o) => {
      const [step, port] = splitRef(o.from);
      return { name: o.name, step: prefix + step, port };
    });
  }
  const last = mol.steps[mol.steps.length - 1];
  const port = last ? getAtom(last.atom)?.outputs[0]?.name : undefined;
  return last && port ? [{ name: 'out', step: prefix + last.id, port }] : [];
}

function moleculeSteps(mol: Molecule, settings: WorkflowSettings, node: string, group: string | undefined, prefix: string): PlanStep[] {
  return mol.steps.map((s) => {
    const atom = getAtom(s.atom)!;
    const step: PlanStep = {
      id: prefix + s.id,
      node,
      molecule: mol.id,
      local_id: s.id,
      atom: atom.id as AtomId,
      atom_version: atom.version,
      label: s.label || atom.title,
      params: applyDefaults(atom.params, clone(s.params ?? {})),
      sources: [],
      policy: resolvePolicy(s.policy, atom, settings),
    };
    if (group !== undefined) step.group = group;
    if (s.when) step.when = s.when;
    if (s.input_from) step.input_from = s.input_from;
    return step;
  });
}

/** Compile every molecule that a repeat step names, following nested repeats. */
function collectBodies(steps: PlanStep[], ctx: DocumentContext, settings: WorkflowSettings, bodies: Record<string, PlanBody>): void {
  for (const step of steps) {
    if (step.atom !== 'flow.each') continue;
    const id = step.params.molecule;
    if (typeof id !== 'string' || bodies[id]) continue;
    const mol = ctx.molecules[id];
    if (!mol) continue;
    const body: PlanBody = {
      molecule: mol.id,
      molecule_name: mol.name,
      molecule_revision: mol.revision,
      params: clone(mol.params),
      steps: moleculeSteps(mol, settings, '', undefined, ''),
      outputs: moleculeOutputsResolved(mol, ''),
    };
    bodies[id] = body;
    collectBodies(body.steps, ctx, settings, bodies);
  }
}

/** Order node identifiers so every wire points forward; ties keep document order. */
export function topologicalOrder(wf: Pick<Workflow, 'nodes' | 'edges'>): string[] {
  const index = new Map(wf.nodes.map((n, i) => [n.id, i]));
  const indegree = new Map<string, number>(wf.nodes.map((n) => [n.id, 0]));
  const next = new Map<string, string[]>(wf.nodes.map((n) => [n.id, []]));
  for (const e of wf.edges) {
    if (!index.has(e.from.node) || !index.has(e.to.node)) continue;
    indegree.set(e.to.node, (indegree.get(e.to.node) ?? 0) + 1);
    next.get(e.from.node)!.push(e.to.node);
  }
  const ready = wf.nodes.filter((n) => indegree.get(n.id) === 0).map((n) => n.id);
  const out: string[] = [];
  while (ready.length > 0) {
    ready.sort((a, b) => index.get(a)! - index.get(b)!);
    const id = ready.shift()!;
    out.push(id);
    for (const t of next.get(id) ?? []) {
      const d = (indegree.get(t) ?? 0) - 1;
      indegree.set(t, d);
      if (d === 0) ready.push(t);
    }
  }
  return out;
}

/** Validate a workflow and, if it has no errors, derive its plan. */
export function compileWorkflow(wf: Workflow, ctx: DocumentContext): CompileResult {
  const issues = validateWorkflow(wf, ctx);
  if (hasErrors(issues)) return { ok: false, issues };
  const settings = wf.settings ?? {};
  const byId = new Map(wf.nodes.map((n) => [n.id, n]));
  const steps: PlanStep[] = [];
  const groups: Record<string, PlanGroup> = {};

  for (const nodeId of topologicalOrder(wf)) {
    const node = byId.get(nodeId)!;
    const sources: Source[] = wf.edges.filter((e) => e.to.node === nodeId).map((e) => ({ step: e.from.node, port: e.from.port }));
    if (node.kind === 'atom') {
      const atom = getAtom(node.ref)!;
      steps.push({
        id: node.id,
        node: node.id,
        atom: atom.id as AtomId,
        atom_version: atom.version,
        label: node.label || atom.title,
        params: applyDefaults(atom.params, clone(node.params ?? {})),
        sources,
        policy: resolvePolicy(node.policy, atom, settings),
      });
      continue;
    }
    const mol = ctx.molecules[node.ref]!;
    const inner = moleculeSteps(mol, settings, node.id, node.id, `${node.id}/`);
    groups[node.id] = {
      id: node.id,
      node: node.id,
      molecule: mol.id,
      molecule_name: mol.name,
      molecule_revision: mol.revision,
      label: node.label || mol.name,
      bindings: clone(node.params ?? {}),
      params: clone(mol.params),
      sources,
      steps: inner.map((s) => s.id),
      outputs: moleculeOutputsResolved(mol, `${node.id}/`),
    };
    steps.push(...inner);
  }

  const bodies: Record<string, PlanBody> = {};
  collectBodies(steps, ctx, settings, bodies);

  const plan: Plan = {
    schema: 'datakiln.plan/v1',
    workflow: { id: wf.id, name: wf.name, revision: wf.revision },
    registry_hash: registryHash(),
    inputs: clone(wf.inputs),
    settings: clone(settings),
    steps,
    groups,
    bodies,
  };
  return { ok: true, plan, issues };
}

/** The primitive sequence of a plan: what will run, in order. */
export function planSequence(plan: Plan): AtomId[] {
  return plan.steps.map((s) => s.atom);
}

/**
 * A one-node workflow that runs a single molecule, so a molecule can be
 * tested on its own. Each molecule parameter becomes a workflow input.
 */
export function workflowForMolecule(mol: Molecule): Workflow {
  const wf = createWorkflow(`try-${mol.id}`.slice(0, 64), `Try: ${mol.name}`);
  wf.description = `Runs the molecule "${mol.name}" on its own.`;
  wf.inputs = [
    { name: 'input', label: 'Incoming value', kind: mol.input_kind ?? 'any', description: 'Arrives at the first step as its incoming value.', multiline: true },
    ...mol.params.map((p) => ({
      name: `p_${p.name}`,
      label: p.label || p.name,
      kind: (p.type === 'number' ? 'number' : p.type === 'boolean' ? 'boolean' : p.type === 'json' ? 'any' : 'text') as Workflow['inputs'][number]['kind'],
      required: p.required,
      default: p.default,
      description: p.help,
    })),
  ];
  wf.nodes = [
    { id: 'incoming', kind: 'atom', ref: 'data.eval', version: 1, params: { expression: 'inputs.input' }, position: { x: 80, y: 120 }, label: 'Incoming value' },
    { id: 'molecule', kind: 'molecule', ref: mol.id, params: Object.fromEntries(mol.params.map((p) => [p.name, `{{inputs.p_${p.name}}}`])), position: { x: 380, y: 120 } },
  ];
  wf.edges = [{ id: 'e1', from: { node: 'incoming', port: 'value' }, to: { node: 'molecule', port: 'in' } }];
  if (mol.site) wf.tags = [mol.site];
  return wf;
}

export { validateMolecule };
