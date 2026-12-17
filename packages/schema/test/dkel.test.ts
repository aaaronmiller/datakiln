import { describe, expect, test } from 'bun:test';
import { DKEL_METHODS, DkelError, checkExpression, checkTemplate, collectRefs, evaluateSource, parse, renderTemplate, renderValue, rewriteRefs, templateRefs } from '../src/index.ts';

const scope = {
  input: 'Hello World',
  inputs: { topic: 'kilns', count: 3 },
  steps: { a: { value: 'first', items: ['x', 'yy', 'zzz'] }, b: { value: 42 } },
  item: 'entry',
  index: 2,
};
const ev = (src: string) => evaluateSource(src, scope);

describe('DKEL operators (SPEC-098)', () => {
  test.each([
    ['1 + 2 * 3', 7],
    ['(1 + 2) * 3', 9],
    ['10 / 4', 2.5],
    ['10 % 4', 2],
    ['-inputs.count + 5', 2],
    ['"a" + 1', 'a1'],
    ['1 < 2 && 2 <= 2', true],
    ['3 > 4 || 4 >= 4', true],
    ['"b" > "a"', true],
    ['steps.b.value === 42', true],
    ['steps.b.value !== 42', false],
    ['steps.b.value == 42', true],
    ['!steps.a.value', false],
    ['!!steps.a.value', true],
    ['inputs.count > 2 ? "many" : "few"', 'many'],
    ['null === steps.missing', true],
    ['[1, 2, 3].length', 3],
    ['steps.a.items[0]', 'x'],
    ['steps.a.items[-1]', 'zzz'],
    ['steps["a"].value', 'first'],
    ['steps.nope.value', undefined],
    ['input.length', 11],
  ])('%s', (src, expected) => {
    expect(ev(src)).toEqual(expected as never);
  });

  test('short-circuit returns operands', () => {
    expect(ev('steps.nope.value || "fallback"')).toBe('fallback');
    expect(ev('steps.a.value && steps.b.value')).toBe(42);
  });

  test('every whitelisted method works', () => {
    expect(ev('input.includes("World")')).toBe(true);
    expect(ev('steps.a.items.includes("yy")')).toBe(true);
    expect(ev('input.startsWith("Hello")')).toBe(true);
    expect(ev('input.endsWith("World")')).toBe(true);
    expect(ev('input.slice(0, 5)')).toBe('Hello');
    expect(ev('steps.a.items.slice(1)')).toEqual(['yy', 'zzz']);
    expect(ev('"  pad ".trim()')).toBe('pad');
    expect(ev('input.lower()')).toBe('hello world');
    expect(ev('input.upper()')).toBe('HELLO WORLD');
    expect(ev('steps.a.items.join("-")')).toBe('x-yy-zzz');
    expect(ev('input.split(" ")')).toEqual(['Hello', 'World']);
    expect(ev('input.replace("o", "0")')).toBe('Hell0 W0rld');
    expect(DKEL_METHODS).toHaveLength(10);
  });
});

describe('DKEL rejects what it must (SPEC-098)', () => {
  test.each([
    ['a function call outside the list', 'alert(1)', 'DKEL_FORBIDDEN'],
    ['a method outside the list', 'input.constructor("x")', 'DKEL_FORBIDDEN'],
    ['an unlisted method', 'input.padStart(3)', 'DKEL_FORBIDDEN'],
    ['assignment', 'inputs.topic = 1', 'DKEL_FORBIDDEN'],
    ['an arrow function', '(x) => x', 'DKEL_FORBIDDEN'],
    ['a loop keyword', 'while (true) 1', 'DKEL_FORBIDDEN'],
    ['a statement separator', '1; 2', 'DKEL_FORBIDDEN'],
    ['a prototype walk', 'input.__proto__', 'DKEL_FORBIDDEN'],
    ['a prototype walk by index', 'input["constructor"]', 'DKEL_FORBIDDEN'],
    ['a template literal', '`x`', 'DKEL_FORBIDDEN'],
    ['an unclosed string', '"abc', 'DKEL_SYNTAX'],
    ['a dangling operator', '1 +', 'DKEL_SYNTAX'],
    ['an empty expression', '   ', 'DKEL_SYNTAX'],
  ])('%s', (_name, src, code) => {
    let caught: unknown;
    try {
      parse(src);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(DkelError);
    expect((caught as DkelError).code).toBe(code as DkelError['code']);
  });

  test('nesting deeper than 64 levels fails, 30 levels passes', () => {
    const nest = (n: number) => `${'('.repeat(n)}1${')'.repeat(n)}`;
    expect(parse(nest(30))).toBeDefined();
    expect(() => parse(nest(65))).toThrow(/nested deeper than 64/);
    expect(() => parse(`${'!'.repeat(80)}true`)).toThrow(/nested deeper than 64/);
    expect(() => parse(`${'['.repeat(70)}${']'.repeat(70)}`)).toThrow(/nested deeper than 64/);
  });

  test('reading an unknown root name fails at run time', () => {
    expect(() => evaluateSource('window', scope)).toThrow(/not available/);
  });

  test('dynamic access cannot reach the prototype', () => {
    expect(evaluateSource('steps[inputs.key]', { ...scope, inputs: { key: 'constructor' } })).toBeUndefined();
  });
});

describe('templates', () => {
  test('a single slot keeps its value type', () => {
    expect(renderTemplate('{{steps.a.items}}', scope)).toEqual(['x', 'yy', 'zzz']);
    expect(renderTemplate('{{ steps.b.value }}', scope)).toBe(42);
  });
  test('mixed text renders to text', () => {
    expect(renderTemplate('Topic: {{inputs.topic}} ({{inputs.count}})', scope)).toBe('Topic: kilns (3)');
    expect(renderTemplate('{{steps.a.items}}!', scope)).toBe('x\nyy\nzzz!');
    expect(renderTemplate('no slots', scope)).toBe('no slots');
  });
  test('filters', () => {
    expect(renderTemplate('{{input | upper}}', scope)).toBe('HELLO WORLD');
    expect(renderTemplate('{{input | slug}}', scope)).toBe('hello-world');
    expect(renderTemplate('{{input | urlencode}}', scope)).toBe('Hello%20World');
    expect(renderTemplate('{{steps.a.items | join(", ")}}', scope)).toBe('x, yy, zzz');
    expect(renderTemplate('{{steps.a.items | first}}', scope)).toBe('x');
    expect(renderTemplate('{{steps.a.items | last}}', scope)).toBe('zzz');
    expect(renderTemplate('{{steps.a.items | length}}', scope)).toBe(3);
    expect(renderTemplate('{{steps.nope.value | default("none")}}', scope)).toBe('none');
    expect(renderTemplate('{{input | truncate(6)}}', scope)).toBe('Hello…');
    expect(renderTemplate('{{"12" | number}}', scope)).toBe(12);
    expect(renderTemplate('{{"a\\n\\nb" | lines}}', scope)).toEqual(['a', 'b']);
    expect(renderTemplate('{{inputs | json}}', scope)).toBe('{\n  "topic": "kilns",\n  "count": 3\n}');
    expect(renderTemplate('{{ input | lower | slug }}', scope)).toBe('hello-world');
  });
  test('logical or is not mistaken for a filter', () => {
    expect(renderTemplate('{{ steps.nope.value || "x" | upper }}', scope)).toBe('X');
  });
  test('braces inside quoted text do not close a slot', () => {
    expect(renderTemplate('{{ "}}" + input }}', scope)).toBe('}}Hello World');
  });
  test('syntax problems are reported with a position', () => {
    expect(checkTemplate('Hello {{ inputs.topic')).toEqual({ message: 'A {{ slot is missing its closing }}.', pos: 6 });
    expect(checkTemplate('{{ }}')?.message).toMatch(/empty/);
    expect(checkTemplate('{{ input | shout }}')?.message).toMatch(/not a known filter/);
    expect(checkTemplate('{{ alert(1) }}')?.message).toMatch(/not allowed/);
    expect(checkTemplate('fine {{input}}')).toBeNull();
    expect(checkExpression('a ===')?.message).toMatch(/incomplete/);
  });
  test('renderValue walks nested values', () => {
    expect(renderValue({ a: ['{{inputs.topic}}', 1], b: { c: '{{index}}' } }, scope)).toEqual({ a: ['kilns', 1], b: { c: 2 } });
  });
});

describe('references', () => {
  test('static paths are collected with positions', () => {
    const src = 'steps.a.items[0].name + inputs.topic.length + steps[inputs.key].x';
    const refs = collectRefs(parse(src)).map((r) => r.path.join('.'));
    expect(refs).toEqual(['steps.a.items', 'inputs.topic.length', 'steps', 'inputs.key']);
  });
  test('template references cover filters arguments', () => {
    expect(templateRefs('A {{ steps.x.value | default(inputs.d) }} B {{ input }}').map((r) => r.path.join('.'))).toEqual(['steps.x.value', 'inputs.d', 'input']);
  });
  test('rewriteRefs replaces exact spans', () => {
    const out = rewriteRefs('Go {{ inputs.topic | upper }} and {{steps.q.value}} and {{ steps.keep.value }}', 'template', (ref) =>
      ref.path[0] === 'inputs' ? 'params.topic' : ref.path[1] === 'q' ? 'params.q_value' : null,
    );
    expect(out).toBe('Go {{ params.topic | upper }} and {{params.q_value}} and {{ steps.keep.value }}');
    expect(rewriteRefs('inputs.a + inputs.b', 'expression', (r) => `params.${r.path[1]}`)).toBe('params.a + params.b');
  });
});
