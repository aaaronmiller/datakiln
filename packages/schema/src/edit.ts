/**
 * Editing helpers for workflow documents. They live beside the document types
 * so any editor (the workbench, a script, a test) changes documents the same way.
 */
import { getAtom } from './atoms.ts';
import { topologicalOrder } from './compile.ts';
import type { Ref } from './dkel.ts';
import { ID_PATTERN, type Workflow } from './documents.ts';
import { mapStrings, rewriteRefs } from './template.ts';
import { clone } from './text.ts';

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** Write a reference path back as source text. */
export function pathText(path: readonly string[]): string {
  return path.map((seg, i) => (i === 0 ? seg : IDENT.test(seg) ? `.${seg}` : `[${JSON.stringify(seg)}]`)).join('');
}

/** The nodes a node can read from: everything that reaches it along the wires. */
export function ancestors(wf: Pick<Workflow, 'edges'>, nodeId: string): Set<string> {
  const incoming = new Map<string, string[]>();
  for (const e of wf.edges) {
    const list = incoming.get(e.to.node) ?? [];
    list.push(e.from.node);
    incoming.set(e.to.node, list);
  }
  const seen = new Set<string>();
  const stack = [...(incoming.get(nodeId) ?? [])];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id) || id === nodeId) continue;
    seen.add(id);
    stack.push(...(incoming.get(id) ?? []));
  }
  return seen;
}

/** True when a wire from `from` to `to` would close a loop. */
export function wouldCycle(wf: Pick<Workflow, 'edges'>, from: string, to: string): boolean {
  return from === to || ancestors(wf, from).has(to);
}

export type RenameResult = { ok: true; workflow: Workflow } | { ok: false; message: string };

/** Give a node a new identifier and rewrite every wire and reference that named the old one. */
export function renameNode(source: Workflow, from: string, to: string): RenameResult {
  if (from === to) return { ok: true, workflow: source };
  if (!ID_PATTERN.test(to)) return { ok: false, message: 'An identifier starts with a letter and uses lower-case letters, digits and underscores.' };
  if (source.nodes.some((n) => n.id === to)) return { ok: false, message: `Another node is already called "${to}".` };
  if (!source.nodes.some((n) => n.id === from)) return { ok: false, message: `There is no node "${from}".` };
  const wf = clone(source);
  const replace = (ref: Ref): string | null => (ref.path[0] === 'steps' && ref.path[1] === from ? pathText(['steps', to, ...ref.path.slice(2)]) : null);
  for (const node of wf.nodes) {
    if (node.id === from) node.id = to;
    const fields = node.kind === 'atom' ? (getAtom(node.ref)?.params ?? {}) : {};
    for (const [name, value] of Object.entries(node.params)) {
      const mode = fields[name]?.type === 'expression' ? 'expression' : 'template';
      node.params[name] = mapStrings(value, (text) => rewriteRefs(text, mode, replace));
    }
  }
  for (const edge of wf.edges) {
    if (edge.from.node === from) edge.from.node = to;
    if (edge.to.node === from) edge.to.node = to;
  }
  return { ok: true, workflow: wf };
}

/** Positions that lay a workflow out left to right by distance from its starting nodes. */
export function layout(wf: Pick<Workflow, 'nodes' | 'edges'>, options: { dx?: number; dy?: number; x?: number; y?: number } = {}): Record<string, { x: number; y: number }> {
  const dx = options.dx ?? 300;
  const dy = options.dy ?? 150;
  const depth = new Map<string, number>();
  const order = topologicalOrder(wf);
  for (const id of order) {
    let d = 0;
    for (const e of wf.edges) if (e.to.node === id && depth.has(e.from.node)) d = Math.max(d, depth.get(e.from.node)! + 1);
    depth.set(id, d);
  }
  const rows = new Map<number, number>();
  const out: Record<string, { x: number; y: number }> = {};
  for (const node of wf.nodes) {
    const d = depth.get(node.id) ?? 0;
    const row = rows.get(d) ?? 0;
    rows.set(d, row + 1);
    out[node.id] = { x: (options.x ?? 80) + d * dx, y: (options.y ?? 80) + row * dy };
  }
  return out;
}

/** True when every node has at most one wire in and one wire out, so the workflow reads as one list. */
export function isSimpleChain(wf: Pick<Workflow, 'nodes' | 'edges'>): boolean {
  const ins = new Map<string, number>();
  const outs = new Map<string, number>();
  for (const e of wf.edges) {
    ins.set(e.to.node, (ins.get(e.to.node) ?? 0) + 1);
    outs.set(e.from.node, (outs.get(e.from.node) ?? 0) + 1);
  }
  if (wf.nodes.some((n) => (ins.get(n.id) ?? 0) > 1 || (outs.get(n.id) ?? 0) > 1)) return false;
  return wf.nodes.filter((n) => (ins.get(n.id) ?? 0) === 0).length <= 1 && wf.edges.length === Math.max(0, wf.nodes.length - 1);
}
