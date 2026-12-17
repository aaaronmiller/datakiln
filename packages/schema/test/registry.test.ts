import { describe, expect, test } from 'bun:test';
import { ADAPTERS, ATOMS, ATOM_LIST, FAMILIES, KINDS, type AtomSpec, type Kind, coerce, checkStatic, field, getAtom, isAssignable, registryDocument, registryHash, suggestAdapter } from '../src/index.ts';

const atoms = ATOM_LIST as readonly AtomSpec[];

describe('registry shape (SPEC-001)', () => {
  test('every entry has the listed attributes', () => {
    expect(atoms).toHaveLength(34);
    for (const a of atoms) {
      expect(a.id).toMatch(/^(page|data|flow|ai|io)\.[a-z_]+$/);
      expect(a.id.split('.')[0]).toBe(a.family);
      expect(Number.isInteger(a.version) && a.version >= 1).toBe(true);
      expect(FAMILIES).toContain(a.family);
      expect(a.title.length).toBeGreaterThan(1);
      expect(a.summary.length).toBeGreaterThan(10);
      expect(a.symbol).toMatch(/^[A-Z][a-z]$/);
      expect(a.inputs.map((p) => p.name)).toEqual(['in']);
      for (const p of [...a.inputs, ...a.outputs]) expect(KINDS).toContain(p.kind);
      for (const [name, f] of Object.entries(a.params)) {
        expect(name).toMatch(/^[a-z][a-z0-9_]*$/);
        expect(f.label.length).toBeGreaterThan(0);
        expect(typeof f.type).toBe('string');
        if (f.type === 'enum') expect(f.options!.length).toBeGreaterThan(1);
        if (f.default !== undefined) expect(checkStatic(f, f.default)).toBeNull();
      }
      if (a.primary) expect(Object.keys(a.params)).toContain(a.primary);
    }
  });
  test('identifiers, symbols and numbers are unique', () => {
    expect(new Set(atoms.map((a) => a.id)).size).toBe(atoms.length);
    expect(new Set(atoms.map((a) => a.symbol)).size).toBe(atoms.length);
    expect(atoms.map((a) => a.number)).toEqual(atoms.map((_, i) => i + 1));
  });
  test('the registry document and hash are stable', () => {
    expect(registryDocument().atoms).toHaveLength(34);
    expect(registryHash()).toMatch(/^[0-9a-f]{8}$/);
    expect(registryHash()).toBe(registryHash());
    expect(getAtom('page.goto')?.title).toBe('Open address');
    expect(getAtom('page.unknown')).toBeUndefined();
    expect(getAtom('constructor')).toBeUndefined();
  });
});

describe('required primitives', () => {
  const has = (ids: string[]) => {
    for (const id of ids) expect(Object.keys(ATOMS)).toContain(id);
  };
  test('page primitives (SPEC-003)', () =>
    has(['page.goto', 'page.click', 'page.fill', 'page.press', 'page.wait_for', 'page.extract', 'page.copy', 'page.select', 'page.hover', 'page.scroll', 'page.upload', 'page.screenshot', 'page.assert']));
  test('data primitives (SPEC-004)', () =>
    has(['data.value', 'data.template', 'data.regex', 'data.replace', 'data.clean', 'data.split', 'data.join', 'data.parse_json', 'data.to_text', 'data.eval', 'data.filter', 'data.merge', 'data.html_to_markdown']));
  test('flow primitives (SPEC-005)', () => has(['flow.if', 'flow.each', 'flow.delay', 'flow.fail']));
  test('model and output primitives (SPEC-006)', () => has(['ai.generate', 'io.export', 'io.http', 'io.log']));
  test('no primitive is named after a site or a reference workflow (SPEC-070)', () => {
    const banned = /youtube|gemini|google|transcript|research|perplexity|chatgpt|openai\b/i;
    for (const a of atoms) {
      expect(`${a.id} ${a.title}`).not.toMatch(banned);
      for (const name of Object.keys(a.params)) expect(name).not.toMatch(banned);
    }
  });
  test('no primitive executes operator-supplied program text', () => {
    for (const a of atoms) expect(`${a.id} ${Object.keys(a.params).join(' ')}`).not.toMatch(/script|javascript|code\b|function/i);
  });
});

describe('data kinds (SPEC-012)', () => {
  const yes: [Kind, Kind][] = [
    ['text', 'text'], ['markdown', 'text'], ['html', 'text'], ['url', 'text'], ['number', 'text'], ['boolean', 'text'],
    ['text', 'markdown'], ['list', 'json'], ['number', 'json'], ['boolean', 'json'],
  ];
  const no: [Kind, Kind][] = [
    ['list', 'text'], ['json', 'text'], ['artifact', 'text'], ['text', 'list'], ['text', 'json'], ['text', 'url'], ['text', 'number'],
    ['html', 'markdown'], ['list', 'markdown'], ['json', 'list'], ['text', 'html'], ['text', 'artifact'], ['markdown', 'html'],
  ];
  test('every kind pair has a defined answer', () => {
    for (const from of KINDS) for (const to of KINDS) expect(typeof isAssignable(from, to)).toBe('boolean');
    for (const k of KINDS) {
      expect(isAssignable(k, k)).toBe(true);
      expect(isAssignable(k, 'any')).toBe(true);
      expect(isAssignable('any', k)).toBe(true);
    }
  });
  test.each(yes)('%s flows into %s', (from, to) => expect(isAssignable(from, to)).toBe(true));
  test.each(no)('%s does not flow into %s', (from, to) => expect(isAssignable(from, to)).toBe(false));
  test('every adapter really converts between its kinds', () => {
    for (const ad of ADAPTERS) {
      expect(isAssignable(ad.from, ad.to)).toBe(false);
      const atom = getAtom(ad.atom)!;
      expect(isAssignable(ad.from, atom.inputs[0]!.kind)).toBe(true);
      expect(isAssignable(atom.outputs[0]!.kind, ad.to)).toBe(true);
    }
    expect(suggestAdapter('list', 'text')).toBe('data.join');
    expect(suggestAdapter('text', 'artifact')).toBeNull();
  });
});

describe('fields', () => {
  test('static checks', () => {
    const n = field.number('Count', { min: 1, max: 5 });
    expect(checkStatic(n, 3)).toBeNull();
    expect(checkStatic(n, 9)?.code).toBe('PARAM_TYPE');
    expect(checkStatic(n, '3')?.code).toBe('PARAM_TYPE');
    expect(checkStatic(n, '{{inputs.n}}')).toBeNull();
    expect(checkStatic(field.string('Name', { required: true }), '')?.code).toBe('PARAM_REQUIRED');
    expect(checkStatic(field.oneOf('Mode', ['a', 'b']), 'c')?.code).toBe('PARAM_TYPE');
    expect(checkStatic(field.boolean('Flag'), 'yes')?.code).toBe('PARAM_TYPE');
    expect(checkStatic(field.map('Headers'), { a: 1 })?.code).toBe('PARAM_TYPE');
    expect(checkStatic(field.map('Headers'), { a: 'x' })).toBeNull();
    expect(checkStatic(field.molecule('Molecule'), 3)?.code).toBe('PARAM_TYPE');
  });
  test('run-time coercion', () => {
    expect(coerce(field.number('Count'), '4')).toEqual({ ok: true, value: 4 });
    expect(coerce(field.number('Count', { max: 3 }), 4).ok).toBe(false);
    expect(coerce(field.number('Count'), 'four').ok).toBe(false);
    expect(coerce(field.boolean('Flag'), 'true')).toEqual({ ok: true, value: true });
    expect(coerce(field.string('Name'), 12)).toEqual({ ok: true, value: '12' });
    expect(coerce(field.string('Name'), ['a', 'b'])).toEqual({ ok: true, value: 'a\nb' });
    expect(coerce(field.string('Name', { required: true }), undefined).ok).toBe(false);
    expect(coerce(field.oneOf('Mode', ['a', 'b']), 'z').ok).toBe(false);
    expect(coerce(field.json('Value'), [1])).toEqual({ ok: true, value: [1] });
  });
});
