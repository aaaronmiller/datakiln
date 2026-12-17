import { describe, expect, test } from 'bun:test';
import { type Workflow, chainOrder, compileWorkflow, deepEqual, formula, fuseChain, parseTarget, planSequence, resolveTarget, rewriteUrl, siteBaseUrl, topologicalOrder, uniqueId, validateMolecule, validateWorkflow, workflowForMolecule, createNode } from '../src/index.ts';
import { context, edge, molecule, node, selectors, workflow } from './helpers.ts';

const ask = molecule(
  'ask',
  [
    { id: 'type', atom: 'page.fill', atom_version: 1, params: { target: '@shop.search_box', value: '{{params.term}}' } },
    { id: 'send', atom: 'page.press', atom_version: 1, params: { key: 'Enter' }, when: 'params.term.length > 0' },
    { id: 'read', atom: 'page.extract', atom_version: 1, params: { target: '@shop.results', all: true }, policy: { timeout_ms: 5000 } },
  ],
  { params: [{ name: 'term', label: 'Term', type: 'text', required: true }], outputs: [{ name: 'rows', from: 'read.items' }] },
);
const asMolecule = (id: string, ref: string, params: Record<string, unknown>) => ({ ...node(id, ref, params), kind: 'molecule' as const, version: undefined });

describe('plan derivation (SPEC-015)', () => {
  const ctx = context([ask]);
  const wf = workflow(
    [
      node('save', 'io.export', { name: 'rows' }),
      node('goto', 'page.goto', { url: '{{inputs.url}}' }),
      asMolecule('search', 'ask', { term: '{{inputs.term}}' }),
      node('join', 'data.join', {}),
    ],
    [edge('goto.url', 'search'), edge('search.rows', 'join'), edge('join.value', 'save')],
    { inputs: [{ name: 'url', label: 'Address', kind: 'url' }, { name: 'term', label: 'Term', kind: 'text' }], revision: 4 },
  );

  test('the plan holds only registry primitives, in wire order, with the group expanded', () => {
    const result = compileWorkflow(wf, ctx);
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    const plan = result.plan;
    expect(planSequence(plan)).toEqual(['page.goto', 'page.fill', 'page.press', 'page.extract', 'data.join', 'io.export']);
    expect(plan.steps.map((s) => s.id)).toEqual(['goto', 'search/type', 'search/send', 'search/read', 'join', 'save']);
    expect(plan.steps.every((s) => !('kind' in s))).toBe(true);
    const at = (id: string) => plan.steps.findIndex((s) => s.node === id);
    for (const e of wf.edges) expect(at(e.from.node)).toBeLessThan(at(e.to.node));
    expect(plan.workflow).toEqual({ id: 'test-flow', name: 'Test flow', revision: 4 });
    expect(plan.registry_hash).toMatch(/^[0-9a-f]{8}$/);
  });
  test('inner steps are attributed to their group (SPEC-021)', () => {
    const result = compileWorkflow(wf, ctx);
    if (!result.ok) throw new Error('compile failed');
    const inner = result.plan.steps.filter((s) => s.group === 'search');
    expect(inner.map((s) => s.local_id)).toEqual(['type', 'send', 'read']);
    expect(inner.every((s) => s.molecule === 'ask')).toBe(true);
    expect(result.plan.groups.search).toMatchObject({ molecule: 'ask', molecule_revision: 1, bindings: { term: '{{inputs.term}}' }, steps: ['search/type', 'search/send', 'search/read'], outputs: [{ name: 'rows', step: 'search/read', port: 'items' }], sources: [{ step: 'goto', port: 'url' }] });
    expect(inner[1]!.when).toBe('params.term.length > 0');
  });
  test('defaults and policies are resolved', () => {
    const result = compileWorkflow(wf, ctx);
    if (!result.ok) throw new Error('compile failed');
    const byId = Object.fromEntries(result.plan.steps.map((s) => [s.id, s]));
    expect(byId.goto!.params).toEqual({ url: '{{inputs.url}}', wait_until: 'load' });
    expect(byId.join!.params.items).toBe('{{input}}');
    expect(byId.goto!.policy).toEqual({ retries: 0, retry_delay_ms: 500, timeout_ms: 30000, on_error: 'fail' });
    expect(byId['search/read']!.policy.timeout_ms).toBe(5000);
    expect(byId.join!.sources).toEqual([{ step: 'search', port: 'rows' }]);
  });
  test('a workflow with errors yields issues and no plan', () => {
    const broken = { ...wf, nodes: [...wf.nodes, node('extra', 'page.goto', {})] };
    const result = compileWorkflow(broken, ctx);
    expect(result.ok).toBe(false);
    expect(result.issues.map((i) => i.code)).toContain('PARAM_REQUIRED');
  });
  test('ties keep document order', () => {
    const flat = workflow([node('b', 'io.log', { message: 'b' }), node('a', 'io.log', { message: 'a' }), node('c', 'io.log', { message: 'c' })], [edge('a.out', 'c')]);
    expect(topologicalOrder(flat)).toEqual(['b', 'a', 'c']);
  });
  test('reordering a group\u2019s steps changes the next plan (SPEC-024)', () => {
    const swapped = { ...ask, revision: 2, steps: [ask.steps[0]!, ask.steps[2]!, ask.steps[1]!] };
    const result = compileWorkflow(wf, context([swapped]));
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(planSequence(result.plan)).toEqual(['page.goto', 'page.fill', 'page.extract', 'page.press', 'data.join', 'io.export']);
    expect(result.plan.groups.search!.molecule_revision).toBe(2);
  });
  test('a repeat step carries its molecule as a body (SPEC-025)', () => {
    const each = workflow([node('v', 'data.value', { value: ['a', 'b'] }), node('each', 'flow.each', { molecule: 'ask', bindings: { term: '{{item}}' }, max_items: 3 })], [edge('v.value', 'each')]);
    const result = compileWorkflow(each, ctx);
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(planSequence(result.plan)).toEqual(['data.value', 'flow.each']);
    expect(result.plan.bodies.ask!.steps.map((s) => s.id)).toEqual(['type', 'send', 'read']);
    expect(result.plan.bodies.ask!.outputs).toEqual([{ name: 'rows', step: 'read', port: 'items' }]);
    expect(result.plan.steps[1]!.policy.timeout_ms).toBe(0);
  });
  test('a molecule can be tried alone (SPEC-023)', () => {
    const solo = workflowForMolecule(ask);
    expect(validateWorkflow(solo, ctx)).toEqual([]);
    const result = compileWorkflow(solo, ctx);
    if (!result.ok) throw new Error('compile failed');
    expect(planSequence(result.plan)).toEqual(['data.value', 'page.fill', 'page.press', 'page.extract']);
    expect(solo.inputs.map((i) => i.name)).toEqual(['input', 'p_term']);
  });
});

describe('export and import (SPEC-013)', () => {
  test('a document survives a round trip through JSON text', () => {
    const wf = workflow([node('a', 'data.value', { value: { nested: [1, 'two', null] } }, { position: { x: 12.5, y: -40 }, label: 'Seed', policy: { retries: 2 }, notes: 'n' }), node('b', 'io.log')], [edge('a.value', 'b')], {
      inputs: [{ name: 'q', label: 'Q', kind: 'text', default: 'x', source: 'selection' }],
      settings: { profile: 'practice', session: 'main', default_timeout_ms: 1000 },
      tags: ['t'],
    });
    const back = JSON.parse(JSON.stringify(wf)) as Workflow;
    expect(back).toEqual(wf);
    expect(deepEqual(back, wf)).toBe(true);
  });
});

describe('fuse a chain into a group (SPEC-022)', () => {
  const ctx = context();
  const wf = workflow(
    [
      node('seed', 'data.value', { value: 'kiln, clay' }),
      node('open', 'page.goto', { url: '{{inputs.url}}/search?q={{steps.seed.value | urlencode}}' }),
      node('type', 'page.fill', { target: '@shop.search_box', value: '{{inputs.term | trim}}' }),
      node('read', 'page.extract', { target: '@shop.results', all: true }),
      node('keep', 'data.filter', { where: 'item.includes(inputs.term)' }),
      node('join', 'data.join', { item_template: '- {{item}}' }),
      node('save', 'io.export', { name: 'out', title: '{{steps.read.count}} rows for {{inputs.term}}' }),
    ],
    [edge('seed.value', 'open'), edge('open.url', 'type'), edge('type.out', 'read'), edge('read.items', 'keep'), edge('keep.items', 'join'), edge('join.value', 'save')],
    { inputs: [{ name: 'url', label: 'Address', kind: 'url' }, { name: 'term', label: 'Term', kind: 'text' }] },
  );
  const chain = ['read', 'open', 'keep', 'type'];

  test('the chain is put in wire order', () => {
    expect(chainOrder(wf, chain)).toEqual({ ok: true, order: ['open', 'type', 'read', 'keep'] });
  });
  test('the plan keeps the same primitive sequence and parameters', () => {
    const before = compileWorkflow(wf, ctx);
    const fused = fuseChain(wf, chain, ctx, { id: 'search-shop', name: 'Search shop' });
    if (!before.ok || !fused.ok) throw new Error(JSON.stringify(fused));
    const after = compileWorkflow(fused.workflow, context([{ ...fused.molecule, revision: 1 }]));
    if (!after.ok) throw new Error(JSON.stringify(after.issues));
    expect(planSequence(after.plan)).toEqual(planSequence(before.plan));
    expect(validateMolecule(fused.molecule, ctx)).toEqual([]);
    expect(fused.workflow.nodes.map((n) => n.id)).toEqual(['seed', 'search_shop', 'join', 'save']);
    expect(fused.workflow.nodes[1]).toMatchObject({ kind: 'molecule', ref: 'search-shop' });
  });
  test('values from outside the chain become group parameters', () => {
    const fused = fuseChain(wf, chain, ctx, { id: 'search-shop', name: 'Search shop' });
    if (!fused.ok) throw new Error(fused.message);
    expect(fused.molecule.params.map((p) => p.name)).toEqual(['url', 'seed_value', 'term']);
    expect(fused.workflow.nodes[1]!.params).toEqual({ url: '{{inputs.url}}', seed_value: '{{steps.seed.value}}', term: '{{inputs.term}}' });
    const steps = Object.fromEntries(fused.molecule.steps.map((s) => [s.id, s]));
    expect(steps.open!.params.url).toBe('{{params.url}}/search?q={{params.seed_value | urlencode}}');
    expect(steps.type!.params.value).toBe('{{params.term | trim}}');
    expect(steps.keep!.params.where).toBe('item.includes(params.term)');
    expect(steps.keep!.input_from).toBe('read.items');
    expect(steps.type!.input_from).toBeUndefined();
  });
  test('wires and references that left the chain now use the group\u2019s outputs', () => {
    const fused = fuseChain(wf, chain, ctx, { id: 'search-shop', name: 'Search shop' });
    if (!fused.ok) throw new Error(fused.message);
    expect(fused.molecule.outputs).toEqual([{ name: 'items', from: 'keep.items' }, { name: 'read_count', from: 'read.count' }]);
    expect(fused.workflow.edges.map((e) => `${e.from.node}.${e.from.port}>${e.to.node}`)).toEqual(['seed.value>search_shop', 'search_shop.items>join', 'join.value>save']);
    expect(fused.workflow.nodes[3]!.params.title).toBe('{{steps.search_shop.read_count}} rows for {{inputs.term}}');
    expect(wf.nodes).toHaveLength(7);
  });
  test('selections that are not a straight chain are refused with a reason', () => {
    const refuse = (ids: string[]) => {
      const r = fuseChain(wf, ids, ctx, { id: 'x', name: 'X' });
      return r.ok ? '' : r.message;
    };
    expect(refuse([])).toMatch(/at least one/);
    expect(refuse(['open', 'read'])).toMatch(/not connected/);
    expect(refuse(['seed', 'open', 'ghost'])).toMatch(/no node/);
    const fork = workflow([node('a', 'data.value', { value: 1 }), node('b', 'io.log'), node('c', 'io.log'), node('d', 'io.log')], [edge('a.value', 'b'), edge('b.out', 'c'), edge('b.out', 'd')]);
    const r = fuseChain(fork, ['a', 'b', 'c'], ctx, { id: 'x', name: 'X' });
    expect(r.ok ? '' : r.message).toMatch(/Only the last node/);
    const branch = workflow([node('a', 'data.value', { value: 1 }), node('i', 'flow.if', { condition: 'input' })], [edge('a.value', 'i')]);
    const r2 = fuseChain(branch, ['a', 'i'], ctx, { id: 'x', name: 'X' });
    expect(r2.ok ? '' : r2.message).toMatch(/Branch/);
  });
});

describe('document helpers', () => {
  test('targets, sites and profiles', () => {
    expect(parseTarget('@shop.search_box')).toEqual({ kind: 'key', site: 'shop', key: 'search_box' });
    expect(parseTarget('#a || .b')).toEqual({ kind: 'raw', candidates: ['#a', '.b'] });
    expect(resolveTarget(selectors, undefined, '@shop.results')).toEqual({ key: 'shop.results', site: 'shop', candidates: ['.result'] });
    expect(resolveTarget(selectors, 'practice', '@shop.results')!.candidates).toEqual(['.row']);
    expect(resolveTarget(selectors, 'practice', '@shop.search_box')!.candidates).toEqual(['#q', 'input[name=q]']);
    expect(resolveTarget(selectors, undefined, '@shop.nothing')).toBeNull();
    expect(siteBaseUrl(selectors, 'practice', 'shop', 'http://127.0.0.1:4777')).toBe('http://127.0.0.1:4777/practice/shop');
    expect(siteBaseUrl(selectors, undefined, 'shop', 'http://x')).toBe('https://shop.example');
  });
  test('addresses under a site follow the profile (SPEC-053)', () => {
    const o = 'http://127.0.0.1:4777';
    expect(rewriteUrl(selectors, 'practice', 'https://shop.example/item?id=3', o)).toEqual({ url: `${o}/practice/shop/item?id=3`, site: 'shop' });
    expect(rewriteUrl(selectors, 'practice', 'https://www.shop.example/item', o).url).toBe(`${o}/practice/shop/item`);
    expect(rewriteUrl(selectors, undefined, 'https://shop.example/item', o).url).toBe('https://shop.example/item');
    expect(rewriteUrl(selectors, 'practice', 'https://shop.example.evil.test/', o)).toEqual({ url: 'https://shop.example.evil.test/' });
    expect(rewriteUrl(selectors, 'practice', 'https://other.example/', o)).toEqual({ url: 'https://other.example/' });
  });
  test('identifiers, formula and new nodes', () => {
    expect(uniqueId('goto', ['goto', 'goto_2'])).toBe('goto_3');
    expect(uniqueId('9 Lives!', [])).toBe('lives');
    expect(formula(ask)).toBe('Fi\u00b7Pr\u00b7Ex');
    const wf = workflow([node('fill', 'page.fill', { target: '#a' })]);
    const created = createNode(wf, 'atom', 'page.fill', { x: 5, y: 6 }, context());
    expect(created).toMatchObject({ id: 'fill_2', kind: 'atom', ref: 'page.fill', version: 1, position: { x: 5, y: 6 } });
    expect(created.params).toMatchObject({ value: '{{input}}', mode: 'fill' });
  });
});
