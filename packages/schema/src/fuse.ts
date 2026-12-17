/**
 * Fuse: turn a straight chain of primitive nodes into a molecule and replace
 * the chain with one node. Values the chain read from outside become molecule
 * parameters, so the plan runs the same primitives with the same values.
 */
import { getAtom } from './atoms.ts';
import { type DocumentContext, type Edge, type Molecule, type MoleculeOutput, type MoleculeStep, type Node, type ParamDecl, type Workflow, createMolecule, uniqueId } from './documents.ts';
import type { Ref } from './dkel.ts';
import { mapStrings, rewriteRefs } from './template.ts';
import { clone } from './text.ts';

export type FuseResult = { ok: true; workflow: Workflow; molecule: Molecule; node: string } | { ok: false; message: string };

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function pathText(path: string[]): string {
  return path.map((seg, i) => (i === 0 ? seg : IDENT.test(seg) ? `.${seg}` : `[${JSON.stringify(seg)}]`)).join('');
}

/** Put the chosen nodes in wire order, or explain why they are not a straight chain. */
export function chainOrder(wf: Workflow, ids: readonly string[]): { ok: true; order: string[] } | { ok: false; message: string } {
  const chosen = new Set(ids);
  if (chosen.size === 0) return { ok: false, message: 'Select at least one node to fuse.' };
  for (const id of chosen) {
    const node = wf.nodes.find((n) => n.id === id);
    if (!node) return { ok: false, message: `There is no node "${id}".` };
    if (node.kind !== 'atom') return { ok: false, message: `"${id}" is already a molecule. Only primitive nodes can be fused.` };
    if (node.ref === 'flow.if') return { ok: false, message: 'A Branch node cannot be part of a molecule, because a molecule is a straight sequence.' };
  }
  const inner = wf.edges.filter((e) => chosen.has(e.from.node) && chosen.has(e.to.node));
  const nextOf = new Map<string, string>();
  const prevOf = new Map<string, string>();
  for (const e of inner) {
    if (nextOf.has(e.from.node) || prevOf.has(e.to.node)) return { ok: false, message: 'The selected nodes branch or merge. Select a straight chain.' };
    nextOf.set(e.from.node, e.to.node);
    prevOf.set(e.to.node, e.from.node);
  }
  const heads = [...chosen].filter((id) => !prevOf.has(id));
  if (heads.length !== 1 || inner.length !== chosen.size - 1) return { ok: false, message: 'The selected nodes are not connected in one straight chain.' };
  const order: string[] = [];
  for (let cur: string | undefined = heads[0]; cur !== undefined; cur = nextOf.get(cur)) order.push(cur);
  if (order.length !== chosen.size) return { ok: false, message: 'The selected nodes are not connected in one straight chain.' };
  const head = order[0]!;
  const tail = order[order.length - 1]!;
  for (const e of wf.edges) {
    const fromIn = chosen.has(e.from.node);
    const toIn = chosen.has(e.to.node);
    if (toIn && !fromIn && e.to.node !== head) return { ok: false, message: `"${e.to.node}" receives a wire from outside the selection. Only the first node of the chain may.` };
    if (fromIn && !toIn && e.from.node !== tail) return { ok: false, message: `"${e.from.node}" sends a wire outside the selection. Only the last node of the chain may.` };
  }
  return { ok: true, order };
}

export interface FuseOptions {
  id: string;
  name: string;
  description?: string;
  now?: string;
}

export function fuseChain(source: Workflow, ids: readonly string[], ctx: DocumentContext, options: FuseOptions): FuseResult {
  const ordered = chainOrder(source, ids);
  if (!ordered.ok) return ordered;
  if (ctx.molecules[options.id]) return { ok: false, message: `A molecule with the identifier "${options.id}" already exists.` };
  const wf = clone(source);
  const order = ordered.order;
  const chosen = new Set(order);
  const byId = new Map(wf.nodes.map((n) => [n.id, n]));
  const head = byId.get(order[0]!)!;
  const tail = byId.get(order[order.length - 1]!)!;
  const groupNodeId = uniqueId(options.id.replace(/-/g, '_'), wf.nodes.filter((n) => !chosen.has(n.id)).map((n) => n.id));

  const params: ParamDecl[] = [];
  const bindings: Record<string, unknown> = {};
  const lifted = new Map<string, string>();
  const lift = (prefix: string[], textual: boolean): string => {
    const key = prefix.join('.');
    const existing = lifted.get(key);
    if (existing) return existing;
    const base = prefix[0] === 'inputs' ? prefix[1]! : prefix.slice(1).join('_');
    const name = uniqueId(base, params.map((p) => p.name));
    params.push({ name, label: prefix[0] === 'inputs' ? `Input ${prefix[1]}` : `${prefix[1]} ${prefix[2] ?? ''}`.trim(), type: textual ? 'text' : 'json', required: false });
    bindings[name] = `{{${pathText(prefix)}}}`;
    lifted.set(key, name);
    return name;
  };

  const steps: MoleculeStep[] = order.map((id, i) => {
    const node = byId.get(id)!;
    const atom = getAtom(node.ref)!;
    const stepParams: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(node.params ?? {})) {
      const f = atom.params[name];
      const textual = !f || ['string', 'text', 'template', 'target'].includes(f.type);
      const replace = (ref: Ref): string | null => {
        const [root, a] = ref.path;
        if (root === 'inputs' && a !== undefined) return pathText(['params', lift(ref.path.slice(0, 2), textual), ...ref.path.slice(2)]);
        if (root === 'steps' && a !== undefined && !chosen.has(a)) {
          const depth = ref.path.length >= 3 ? 3 : 2;
          return pathText(['params', lift(ref.path.slice(0, depth), textual), ...ref.path.slice(depth)]);
        }
        return null;
      };
      stepParams[name] = f?.type === 'expression' && typeof value === 'string' ? rewriteRefs(value, 'expression', replace) : mapStrings(value, (text) => (text.includes('{{') ? rewriteRefs(text, 'template', replace) : text));
    }
    const step: MoleculeStep = { id: node.id, atom: node.ref, atom_version: node.version ?? atom.version, params: stepParams };
    if (node.label) step.label = node.label;
    if (node.policy) step.policy = clone(node.policy);
    if (i > 0) {
      const wire = wf.edges.find((e) => e.to.node === id && e.from.node === order[i - 1])!;
      const prevAtom = getAtom(byId.get(order[i - 1]!)!.ref)!;
      if (wire.from.port !== prevAtom.outputs[0]?.name) step.input_from = `${wire.from.node}.${wire.from.port}`;
    }
    return step;
  });

  // Outputs: every port of the chain that the rest of the workflow uses.
  const outputs: MoleculeOutput[] = [];
  const outputName = (node: string, port: string): string => {
    const from = `${node}.${port}`;
    const existing = outputs.find((o) => o.from === from);
    if (existing) return existing.name;
    const preferred = node === tail.id ? port : `${node}_${port}`;
    const name = uniqueId(preferred, outputs.map((o) => o.name));
    outputs.push({ name, from });
    return name;
  };

  const edges: Edge[] = [];
  for (const e of wf.edges) {
    const fromIn = chosen.has(e.from.node);
    const toIn = chosen.has(e.to.node);
    if (fromIn && toIn) continue;
    if (toIn) edges.push({ ...e, to: { node: groupNodeId, port: 'in' } });
    else if (fromIn) edges.push({ ...e, from: { node: groupNodeId, port: outputName(e.from.node, e.from.port) } });
    else edges.push(e);
  }

  // References from outside the chain to steps inside it now read the molecule's outputs.
  for (const node of wf.nodes) {
    if (chosen.has(node.id)) continue;
    const fields = node.kind === 'atom' ? getAtom(node.ref)?.params : undefined;
    const replace = (ref: Ref): string | null => {
      const [root, a, b] = ref.path;
      if (root !== 'steps' || a === undefined || !chosen.has(a)) return null;
      if (b === undefined) return null;
      return pathText(['steps', groupNodeId, outputName(a, b), ...ref.path.slice(3)]);
    };
    for (const [name, value] of Object.entries(node.params ?? {})) {
      node.params[name] = fields?.[name]?.type === 'expression' && typeof value === 'string' ? rewriteRefs(value, 'expression', replace) : mapStrings(value, (text) => (text.includes('{{') ? rewriteRefs(text, 'template', replace) : text));
    }
  }

  const molecule = createMolecule(options.id, options.name, options.now);
  molecule.description = options.description ?? '';
  molecule.params = params;
  molecule.steps = steps;
  molecule.outputs = outputs;

  const groupNode: Node = { id: groupNodeId, kind: 'molecule', ref: molecule.id, params: bindings, position: { ...head.position } };
  const headIndex = wf.nodes.findIndex((n) => n.id === head.id);
  wf.nodes = wf.nodes.flatMap((n, i) => (i === headIndex ? [groupNode] : chosen.has(n.id) ? [] : [n]));
  wf.edges = edges;
  return { ok: true, workflow: wf, molecule, node: groupNodeId };
}
