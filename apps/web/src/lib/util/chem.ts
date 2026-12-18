/** How a node, step or molecule is drawn as an element tile. */
import { type DocumentContext, type Family, type Node, formula, getAtom } from '@datakiln/schema';

export interface Tile {
  symbol: string;
  number?: number;
  family: Family | 'molecule';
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
  if (!atom) return { symbol: '??', family: 'flow', title: `Unknown primitive ${atomId}` };
  return { symbol: atom.symbol, number: atom.number, family: atom.family, title: atom.title };
}

export function nodeTile(node: Pick<Node, 'kind' | 'ref'>, ctx: DocumentContext): Tile {
  if (node.kind === 'atom') return atomTile(node.ref);
  const molecule = ctx.molecules[node.ref];
  if (!molecule) return { symbol: '??', family: 'molecule', title: `Unknown molecule ${node.ref}` };
  return { symbol: moleculeSymbol(molecule.name), family: 'molecule', title: molecule.name };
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
