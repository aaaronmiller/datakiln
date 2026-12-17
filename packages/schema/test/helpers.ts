import { type DocumentContext, type Edge, type Molecule, type Node, type SelectorRegistry, type Workflow, createMolecule, createWorkflow } from '../src/index.ts';

export const selectors: SelectorRegistry = {
  schema: 'datakiln.selectors/v1',
  version: 3,
  sites: {
    shop: {
      name: 'Shop',
      base_url: 'https://shop.example',
      aliases: ['https://www.shop.example'],
      keys: {
        search_box: { description: 'Search field', candidates: ['#q', 'input[name=q]'] },
        results: { description: 'Result rows', candidates: ['.result'] },
      },
    },
  },
  profiles: {
    practice: { name: 'Practice', sites: { shop: { base_url: '{origin}/practice/shop', keys: { results: ['.row'] } } } },
  },
};

export function node(id: string, ref: string, params: Record<string, unknown> = {}, extra: Partial<Node> = {}): Node {
  return { id, kind: 'atom', ref, version: 1, params, position: { x: 0, y: 0 }, ...extra };
}

export function edge(from: string, to: string, port?: string): Edge {
  const [fromNode, fromPort] = from.split('.') as [string, string | undefined];
  return { id: `${fromNode}-${to}`, from: { node: fromNode, port: fromPort ?? port ?? 'value' }, to: { node: to, port: 'in' } };
}

export function workflow(nodes: Node[], edges: Edge[] = [], extra: Partial<Workflow> = {}): Workflow {
  return { ...createWorkflow('test-flow', 'Test flow', '2026-01-01T00:00:00.000Z'), nodes, edges, ...extra };
}

export function molecule(id: string, steps: Molecule['steps'], extra: Partial<Molecule> = {}): Molecule {
  return { ...createMolecule(id, `Molecule ${id}`, '2026-01-01T00:00:00.000Z'), revision: 1, steps, ...extra };
}

export function context(molecules: Molecule[] = []): DocumentContext {
  return { molecules: Object.fromEntries(molecules.map((m) => [m.id, m])), selectors };
}

export const codes = (issues: { code: string }[]): string[] => [...new Set(issues.map((i) => i.code))].sort();
