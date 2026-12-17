import { describe, expect, test } from 'bun:test';
import { type Workflow, compileWorkflow, hasErrors, validateMolecule, validateSelectors, validateWorkflow } from '../src/index.ts';
import { codes, context, edge, molecule, node, selectors, workflow } from './helpers.ts';

const ctx = context();
const find = (wf: Workflow, code: string, c = ctx) => validateWorkflow(wf, c).filter((i) => i.code === code);

describe('a valid workflow', () => {
  test('has no issues', () => {
    const wf = workflow(
      [
        node('goto', 'page.goto', { url: '{{inputs.url}}' }),
        node('fill', 'page.fill', { target: '@shop.search_box', value: '{{inputs.term}}' }),
        node('read', 'page.extract', { target: '@shop.results', all: true }),
        node('join', 'data.join', { separator: ', ' }),
        node('save', 'io.export', { name: 'results-{{inputs.term | slug}}', title: 'Found {{steps.read.count}}' }),
      ],
      [edge('goto.url', 'fill'), edge('fill.out', 'read'), edge('read.items', 'join'), edge('join.value', 'save')],
      { inputs: [{ name: 'url', label: 'Address', kind: 'url' }, { name: 'term', label: 'Term', kind: 'text' }] },
    );
    expect(validateWorkflow(wf, ctx)).toEqual([]);
  });
});

describe('each issue kind has a code and a location (SPEC-011)', () => {
  test('unknown primitive', () => {
    const [i] = find(workflow([node('a', 'page.teleport')]), 'UNKNOWN_ATOM');
    expect(i).toMatchObject({ node: 'a', path: 'nodes[a]', severity: 'error' });
  });
  test('unknown group', () => {
    const [i] = find(workflow([{ ...node('m', 'missing-molecule'), kind: 'molecule' }]), 'UNKNOWN_MOLECULE');
    expect(i).toMatchObject({ node: 'm', path: 'nodes[m]' });
  });
  test('missing required parameter', () => {
    const [i] = find(workflow([node('goto', 'page.goto', {})]), 'PARAM_REQUIRED');
    expect(i).toMatchObject({ node: 'goto', param: 'url', path: 'nodes[goto].params.url' });
  });
  test('parameter of the wrong type', () => {
    const [i] = find(workflow([node('wait', 'flow.delay', { ms: 'soon' })]), 'PARAM_TYPE');
    expect(i).toMatchObject({ node: 'wait', param: 'ms' });
    expect(find(workflow([node('goto', 'page.goto', { url: 'https://x.example', wait_until: 'whenever' })]), 'PARAM_TYPE')).toHaveLength(1);
  });
  test('undeclared parameter', () => {
    const [i] = find(workflow([node('goto', 'page.goto', { url: 'https://x.example', stealth: true })]), 'PARAM_UNKNOWN');
    expect(i).toMatchObject({ node: 'goto', param: 'stealth' });
  });
  test('unknown port', () => {
    const wf = workflow([node('a', 'data.value', { value: 'x' }), node('b', 'io.log')], [edge('a.nope', 'b')]);
    expect(find(wf, 'UNKNOWN_PORT')[0]).toMatchObject({ edge: 'a-b', node: 'a' });
    const wf2 = workflow([node('a', 'data.value', { value: 'x' }), node('b', 'io.log')], [{ id: 'e', from: { node: 'a', port: 'value' }, to: { node: 'b', port: 'side' } }]);
    expect(find(wf2, 'UNKNOWN_PORT')[0]).toMatchObject({ edge: 'e', node: 'b' });
  });
  test('incompatible port kinds, with a named converter (SPEC-012)', () => {
    const wf = workflow([node('a', 'data.value', { value: 'a,b' }), node('split', 'data.split', { separator: ',' }), node('rx', 'data.regex', { pattern: 'a' })], [edge('a.value', 'split'), edge('split.items', 'rx')]);
    const [i] = find(wf, 'KIND_MISMATCH');
    expect(i).toMatchObject({ edge: 'split-rx', node: 'rx', adapter: 'data.join' });
    expect(i!.message).toContain('a list');
    expect(i!.hint).toContain('data.join');
    expect(compileWorkflow(wf, ctx).ok).toBe(false);
  });
  test('a cycle', () => {
    const wf = workflow([node('a', 'io.log', { message: 'a' }), node('b', 'io.log', { message: 'b' }), node('c', 'io.log', { message: 'c' })], [edge('a.out', 'b'), edge('b.out', 'c'), edge('c.out', 'a')]);
    const [i] = find(wf, 'CYCLE');
    expect(i!.message).toContain('a \u2192 b \u2192 c');
    const self = workflow([node('a', 'io.log', { message: 'a' })], [edge('a.out', 'a')]);
    expect(find(self, 'CYCLE')).toHaveLength(1);
  });
  test('duplicate identifiers', () => {
    expect(find(workflow([node('a', 'io.log', { message: 'x' }), node('a', 'io.log', { message: 'y' })]), 'DUPLICATE_ID')[0]).toMatchObject({ node: 'a' });
    const wf = workflow([node('a', 'data.value', { value: 1 }), node('b', 'io.log')], [edge('a.value', 'b'), edge('a.value', 'b')]);
    expect(find(wf, 'DUPLICATE_ID')[0]).toMatchObject({ edge: 'a-b' });
    expect(find(workflow([node('a', 'io.log', { message: 'x' })], [], { inputs: [{ name: 'q', label: 'Q', kind: 'text' }, { name: 'q', label: 'Q2', kind: 'text' }] }), 'DUPLICATE_ID')).toHaveLength(1);
  });
  test('an edge with a missing end', () => {
    const [i] = find(workflow([node('a', 'data.value', { value: 1 })], [edge('a.value', 'ghost')]), 'EDGE_DANGLING');
    expect(i).toMatchObject({ edge: 'a-ghost' });
    expect(i!.message).toContain('ghost');
  });
  test('a reference to an undeclared workflow input', () => {
    const [i] = find(workflow([node('goto', 'page.goto', { url: '{{inputs.address}}' })]), 'REF_UNKNOWN_INPUT');
    expect(i).toMatchObject({ node: 'goto', param: 'url' });
  });
  test('a reference to a step that is not upstream', () => {
    const wf = workflow([node('a', 'data.value', { value: 1 }), node('b', 'io.log', { message: '{{steps.c.value}}' }), node('c', 'data.value', { value: 2 })], [edge('a.value', 'b'), edge('b.out', 'c')]);
    expect(find(wf, 'REF_NOT_UPSTREAM')[0]).toMatchObject({ node: 'b', param: 'message' });
    const unrelated = workflow([node('a', 'data.value', { value: 1 }), node('b', 'io.log', { message: '{{steps.a.value}}' })]);
    expect(find(unrelated, 'REF_NOT_UPSTREAM')).toHaveLength(1);
  });
  test('a reference to a step or port that does not exist', () => {
    const wf = workflow([node('a', 'data.value', { value: 1 }), node('b', 'io.log', { message: '{{steps.zz.value}} {{steps.a.nope}}' })], [edge('a.value', 'b')]);
    expect(codes(validateWorkflow(wf, ctx))).toEqual(['REF_UNKNOWN_PORT', 'REF_UNKNOWN_STEP']);
  });
  test('an unknown key and an unknown site', () => {
    expect(find(workflow([node('c', 'page.click', { target: '@shop.checkout' })]), 'UNKNOWN_KEY')[0]).toMatchObject({ node: 'c', param: 'target' });
    expect(find(workflow([node('c', 'page.click', { target: '@bank.login' })]), 'UNKNOWN_SITE')).toHaveLength(1);
    expect(find(workflow([node('c', 'page.click', { target: '@shop' })]), 'UNKNOWN_KEY')).toHaveLength(1);
    expect(find(workflow([node('c', 'page.goto', { url: '{{sites.bank.base_url}}/x' })]), 'UNKNOWN_SITE')).toHaveLength(1);
    expect(validateWorkflow(workflow([node('c', 'page.click', { target: 'button.buy || #buy' })]), ctx)).toEqual([]);
  });
  test('a primitive version the registry does not offer (SPEC-016)', () => {
    const wf = workflow([node('a', 'io.log', { message: 'x' }, { version: 7 })]);
    expect(find(wf, 'VERSION_UNAVAILABLE')[0]).toMatchObject({ node: 'a' });
    expect(compileWorkflow(wf, ctx).ok).toBe(false);
  });
  test('template and expression syntax', () => {
    expect(find(workflow([node('a', 'io.log', { message: 'Hi {{ inputs.' })]), 'TEMPLATE_SYNTAX')).toHaveLength(1);
    expect(find(workflow([node('a', 'data.eval', { expression: 'alert(1)' })]), 'TEMPLATE_SYNTAX')).toHaveLength(1);
  });
  test('reading the incoming value with nothing connected', () => {
    expect(find(workflow([node('a', 'data.clean', {})]), 'INPUT_UNCONNECTED')[0]).toMatchObject({ node: 'a', param: 'text' });
  });
  test('names that cannot be read', () => {
    expect(find(workflow([node('a', 'io.log', { message: '{{window.location}}' })]), 'REF_UNKNOWN')).toHaveLength(1);
    expect(find(workflow([node('a', 'io.log', { message: '{{item}}' })]), 'REF_SCOPE')).toHaveLength(1);
    expect(find(workflow([node('a', 'io.log', { message: '{{params.x}}' })]), 'REF_SCOPE')).toHaveLength(1);
    expect(find(workflow([node('a', 'io.log', { message: '{{run.nope}}' })]), 'REF_UNKNOWN')).toHaveLength(1);
    expect(validateWorkflow(workflow([node('a', 'io.log', { message: '{{run.id}} {{run.date}} {{secrets.TOKEN}}' })]), ctx)).toEqual([]);
  });
  test('policy, identifiers, inputs and shape', () => {
    expect(find(workflow([node('a', 'io.log', { message: 'x' }, { policy: { retries: 99 } })]), 'POLICY_INVALID')).toHaveLength(1);
    expect(find(workflow([node('Bad-Id', 'io.log', { message: 'x' })]), 'INVALID_ID')).toHaveLength(1);
    expect(find(workflow([node('a', 'io.log', { message: 'x' })], [], { inputs: [{ name: 'q', label: 'Q', kind: 'blob' as never }] }), 'INPUT_INVALID')).toHaveLength(1);
    expect(find({ schema: 'something/else' } as never, 'SCHEMA')).toHaveLength(1);
    expect(find(workflow([]), 'EMPTY')).toHaveLength(1);
    expect(find(workflow([node('a', 'io.log', { message: 'x' })], [], { settings: { profile: 'nowhere' } }), 'UNKNOWN_SITE')).toHaveLength(1);
  });
  test('filter and join fields may read item and index', () => {
    const wf = workflow(
      [node('v', 'data.value', { value: ['a', 'bb'] }), node('f', 'data.filter', { where: 'item.length > index' }), node('j', 'data.join', { item_template: '{{index + 1}}. {{item}}' })],
      [edge('v.value', 'f'), edge('f.items', 'j')],
    );
    expect(validateWorkflow(wf, ctx)).toEqual([]);
  });
});

describe('molecules', () => {
  const ask = molecule(
    'ask',
    [
      { id: 'type', atom: 'page.fill', atom_version: 1, params: { target: '@shop.search_box', value: '{{params.term}}' } },
      { id: 'send', atom: 'page.press', atom_version: 1, params: { key: 'Enter' } },
      { id: 'read', atom: 'page.extract', atom_version: 1, params: { target: '@shop.results', all: true } },
    ],
    { params: [{ name: 'term', label: 'Term', type: 'text', required: true }], outputs: [{ name: 'rows', from: 'read.items' }, { name: 'text', from: 'read.value' }] },
  );

  test('a valid molecule has no issues', () => {
    expect(validateMolecule(ask, context([ask]))).toEqual([]);
  });
  test('a molecule node is checked against the molecule\u2019s parameters and outputs', () => {
    const c = context([ask]);
    const good = workflow([{ ...node('m', 'ask', { term: 'kiln' }), kind: 'molecule', version: undefined }, node('j', 'data.join')], [edge('m.rows', 'j')]);
    expect(validateWorkflow(good, c)).toEqual([]);
    const missing = workflow([{ ...node('m', 'ask', {}), kind: 'molecule', version: undefined }]);
    expect(find(missing, 'PARAM_REQUIRED', c)[0]).toMatchObject({ node: 'm', param: 'term' });
    const badPort = workflow([{ ...node('m', 'ask', { term: 'x' }), kind: 'molecule', version: undefined }, node('j', 'data.join')], [edge('m.out', 'j')]);
    expect(find(badPort, 'UNKNOWN_PORT', c)).toHaveLength(1);
    const kind = workflow([{ ...node('m', 'ask', { term: 'x' }), kind: 'molecule', version: undefined }, node('j', 'data.join')], [edge('m.text', 'j')]);
    expect(find(kind, 'KIND_MISMATCH', c)[0]).toMatchObject({ adapter: 'data.split' });
  });
  test('molecule problems', () => {
    const c = context([ask]);
    const bad = (steps: typeof ask.steps, extra = {}) => codes(validateMolecule(molecule('bad', steps, extra), c));
    expect(bad([{ id: 'a', atom: 'page.goto', atom_version: 1, params: { url: '{{inputs.url}}' } }])).toEqual(['REF_SCOPE']);
    expect(bad([{ id: 'a', atom: 'io.log', atom_version: 1, params: { message: '{{params.nope}}' } }])).toEqual(['REF_UNKNOWN_PARAM']);
    expect(bad([{ id: 'a', atom: 'io.log', atom_version: 1, params: { message: '{{steps.b.out}}' } }, { id: 'b', atom: 'io.log', atom_version: 1, params: {} }])).toEqual(['REF_NOT_UPSTREAM']);
    expect(bad([{ id: 'a', atom: 'flow.if', atom_version: 1, params: { condition: 'true' } }])).toEqual(['ATOM_NOT_ALLOWED']);
    expect(bad([{ id: 'a', atom: 'io.log', atom_version: 1, params: {} }, { id: 'a', atom: 'io.log', atom_version: 1, params: {} }])).toEqual(['DUPLICATE_ID']);
    expect(bad([{ id: 'a', atom: 'io.log', atom_version: 2, params: {} }])).toEqual(['VERSION_UNAVAILABLE']);
    expect(bad([{ id: 'a', atom: 'io.log', atom_version: 1, params: {}, when: 'steps.a.' }])).toEqual(['TEMPLATE_SYNTAX']);
    expect(bad([{ id: 'a', atom: 'io.log', atom_version: 1, params: {}, input_from: 'zz.out' }])).toEqual(['REF_UNKNOWN_STEP']);
    expect(bad([{ id: 'a', atom: 'io.log', atom_version: 1, params: {} }], { outputs: [{ name: 'x', from: 'a.nope' }] })).toEqual(['OUTPUT_INVALID']);
    expect(bad([])).toEqual(['EMPTY']);
    expect(bad([{ id: 'a', atom: 'page.click', atom_version: 1, params: { target: '@shop.nothing' } }])).toEqual(['UNKNOWN_KEY']);
  });
  test('repeat checks its molecule and bindings, and refuses endless nesting', () => {
    const c = context([ask]);
    const ok = workflow([node('v', 'data.value', { value: ['a', 'b'] }), node('each', 'flow.each', { molecule: 'ask', bindings: { term: '{{item}} #{{index}}' } })], [edge('v.value', 'each')]);
    expect(validateWorkflow(ok, c)).toEqual([]);
    const unbound = workflow([node('v', 'data.value', { value: ['a'] }), node('each', 'flow.each', { molecule: 'ask', bindings: {} })], [edge('v.value', 'each')]);
    expect(find(unbound, 'PARAM_REQUIRED', c)[0]).toMatchObject({ node: 'each', param: 'bindings', path: 'nodes[each].params.bindings.term' });
    const extra = workflow([node('v', 'data.value', { value: ['a'] }), node('each', 'flow.each', { molecule: 'ask', bindings: { term: 'x', colour: 'red' } })], [edge('v.value', 'each')]);
    expect(find(extra, 'PARAM_UNKNOWN', c)).toHaveLength(1);
    const ghost = workflow([node('v', 'data.value', { value: ['a'] }), node('each', 'flow.each', { molecule: 'ghost' })], [edge('v.value', 'each')]);
    expect(find(ghost, 'UNKNOWN_MOLECULE', c)).toHaveLength(1);
    const loop = molecule('loop', [{ id: 'again', atom: 'flow.each', atom_version: 1, params: { molecule: 'loop' } }]);
    expect(codes(validateMolecule(loop, context([loop])))).toEqual(['MOLECULE_RECURSION']);
  });
  test('a workflow that uses a broken molecule says so', () => {
    const broken = molecule('broken', [{ id: 'a', atom: 'page.goto', atom_version: 1, params: {} }]);
    const wf = workflow([{ ...node('m', 'broken'), kind: 'molecule', version: undefined }]);
    expect(find(wf, 'MOLECULE_INVALID', context([broken]))).toHaveLength(1);
  });
});

describe('selector registry', () => {
  test('the fixture is valid', () => expect(validateSelectors(selectors)).toEqual([]));
  test('problems are reported', () => {
    const bad = structuredClone(selectors);
    bad.sites.shop!.keys.results!.candidates = [];
    bad.sites.shop!.base_url = 'shop';
    bad.profiles.practice!.sites.bank = { base_url: 'x' };
    const found = codes(validateSelectors(bad));
    expect(found).toContain('SCHEMA');
    expect(found).toContain('UNKNOWN_SITE');
    expect(hasErrors(validateSelectors(bad))).toBe(true);
    const bad2 = structuredClone(selectors);
    bad2.profiles.practice!.sites.shop!.keys = { nothing: ['.x'] };
    expect(codes(validateSelectors(bad2))).toEqual(['UNKNOWN_KEY']);
  });
});
