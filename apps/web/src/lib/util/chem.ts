/** How a node, step or molecule is drawn as an element tile. */
import { type AtomId, type DocumentContext, type Molecule, type Node, type StepStatus, formula, getAtom } from '@datakiln/schema';
import { brief } from './format.ts';

/** What a step does. It is what a step's colour says. */
export const DOES = ['open', 'act', 'wait', 'read', 'control', 'shape', 'ask', 'save'] as const;
export type Does = (typeof DOES)[number];

export const DOES_LABEL: Record<Does, string> = {
  open: 'Open',
  act: 'Act',
  wait: 'Wait',
  read: 'Read',
  control: 'Control',
  shape: 'Reshape',
  ask: 'Ask AI',
  save: 'Save',
};

const ATOM_DOES: Record<AtomId, Does> = {
  'page.goto': 'open',
  'page.click': 'act',
  'page.fill': 'act',
  'page.press': 'act',
  'page.select': 'act',
  'page.hover': 'act',
  'page.scroll': 'act',
  'page.upload': 'act',
  'page.wait_for': 'wait',
  'page.extract': 'read',
  'page.copy': 'read',
  'page.screenshot': 'read',
  'page.assert': 'control',
  'data.value': 'shape',
  'data.template': 'shape',
  'data.regex': 'shape',
  'data.replace': 'shape',
  'data.clean': 'shape',
  'data.split': 'shape',
  'data.join': 'shape',
  'data.parse_json': 'shape',
  'data.to_text': 'shape',
  'data.eval': 'shape',
  'data.filter': 'shape',
  'data.merge': 'shape',
  'data.html_to_markdown': 'shape',
  'flow.if': 'control',
  'flow.each': 'control',
  'flow.delay': 'wait',
  'flow.fail': 'control',
  'ai.generate': 'ask',
  'io.export': 'save',
  'io.http': 'open',
  'io.log': 'save',
};

export function atomDoes(atomId: string): Does {
  return (ATOM_DOES as Record<string, Does>)[atomId] ?? 'control';
}

export interface Tile {
  symbol: string;
  number?: number;
  /** A molecule does several things, so it takes no colour of its own. */
  does: Does | 'molecule';
  title: string;
}

/** Two letters for a molecule, taken from the first letters of its name. */
export function moleculeSymbol(name: string): string {
  const words = name.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const letters = words.length >= 2 ? words[0]![0]! + words[1]![0]! : (words[0] ?? 'Mo').slice(0, 2);
  return letters[0]!.toUpperCase() + (letters[1] ?? '').toLowerCase();
}

export function atomTile(atomId: string): Tile {
  const atom = getAtom(atomId);
  if (!atom) return { symbol: '??', does: 'control', title: `Unknown primitive ${atomId}` };
  return { symbol: atom.symbol, number: atom.number, does: atomDoes(atom.id), title: atom.title };
}

export function nodeTile(node: Pick<Node, 'kind' | 'ref'>, ctx: DocumentContext): Tile {
  if (node.kind === 'atom') return atomTile(node.ref);
  const molecule = ctx.molecules[node.ref];
  if (!molecule) return { symbol: '??', does: 'molecule', title: `Unknown molecule ${node.ref}` };
  return { symbol: moleculeSymbol(molecule.name), does: 'molecule', title: molecule.name };
}

/** One step inside a molecule, as the canvas draws it. */
export interface Cell extends Tile {
  id: string;
  /** The step's main setting, or its primitive when it has none. */
  detail: string;
  /** The condition the step runs under, when it has one. */
  conditional?: string;
  state?: StepStatus;
}

/** The steps of a molecule node, with each one's state in the run being watched. */
export function moleculeCells(nodeId: string, steps: Molecule['steps'], states: Record<string, StepStatus>): Cell[] {
  return steps.map((step) => {
    const tile = atomTile(step.atom);
    const primary = getAtom(step.atom)?.primary;
    const value = primary ? step.params[primary] : undefined;
    const cell: Cell = { ...tile, id: step.id, title: step.label ?? tile.title, detail: value === undefined || value === '' ? step.atom : brief(value, 48) };
    if (step.when) cell.conditional = step.when;
    const state = states[`${nodeId}/${step.id}`];
    if (state) cell.state = state;
    return cell;
  });
}

/** The formula of a whole workflow: each node's symbol in plan order. */
export function workflowFormula(nodes: readonly Pick<Node, 'id' | 'kind' | 'ref'>[], order: readonly string[], ctx: DocumentContext): string {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return order
    .map((id) => byId.get(id))
    .filter((n): n is Pick<Node, 'id' | 'kind' | 'ref'> => n !== undefined)
    .map((n) => (n.kind === 'atom' ? (getAtom(n.ref)?.symbol ?? '??') : `(${ctx.molecules[n.ref] ? formula(ctx.molecules[n.ref]!) : '??'})`))
    .join('\u00b7');
}
