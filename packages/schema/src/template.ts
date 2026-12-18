/**
 * Templates: text with `{{ expression | filter }}` slots.
 *
 * A template that is exactly one slot keeps the slot's value as it is (a list
 * stays a list). Any other template renders to text.
 */
import { type Ast, DkelError, Parser, type Ref, type Scope, collectRefs, evaluate, parse } from './dkel.ts';
import { isPlainObject, slugify, toText } from './text.ts';

export const FILTERS = [
  'json',
  'text',
  'trim',
  'lower',
  'upper',
  'slug',
  'urlencode',
  'first',
  'last',
  'join',
  'lines',
  'length',
  'number',
  'default',
  'truncate',
] as const;
export type FilterName = (typeof FILTERS)[number];

export interface FilterCall {
  name: FilterName;
  args: Ast[];
}

export type Part =
  | { t: 'text'; value: string }
  | { t: 'slot'; ast: Ast; filters: FilterCall[]; /** Offset of the expression text in the template. */ offset: number; s: number; e: number };

/** Find the `}}` that closes a slot, ignoring braces inside quoted text. */
function findClose(src: string, from: number): number {
  let quote: string | null = null;
  for (let i = from; i < src.length; i++) {
    const c = src[i]!;
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if (c === '}' && src[i + 1] === '}') return i;
  }
  return -1;
}

export function parseTemplate(src: string): Part[] {
  const parts: Part[] = [];
  let i = 0;
  while (i < src.length) {
    const open = src.indexOf('{{', i);
    if (open === -1) {
      parts.push({ t: 'text', value: src.slice(i) });
      break;
    }
    if (open > i) parts.push({ t: 'text', value: src.slice(i, open) });
    const close = findClose(src, open + 2);
    if (close === -1) throw new DkelError('DKEL_SYNTAX', 'A {{ slot is missing its closing }}.', open);
    const inner = src.slice(open + 2, close);
    const offset = open + 2;
    if (inner.trim() === '') throw new DkelError('DKEL_SYNTAX', 'A {{ }} slot is empty.', open);
    try {
      const parser = new Parser(inner, true);
      const ast = parser.parseExpr();
      const filters: FilterCall[] = [];
      while (parser.eatPipe()) {
        const f = parser.parseFilter();
        if (!(FILTERS as readonly string[]).includes(f.name)) {
          throw new DkelError('DKEL_FORBIDDEN', `${f.name} is not a known filter. Known filters: ${FILTERS.join(', ')}.`, f.s);
        }
        filters.push({ name: f.name as FilterName, args: f.args });
      }
      if (!parser.atEnd()) throw new DkelError('DKEL_SYNTAX', 'Unexpected text after the expression in a {{ }} slot.', parser.position());
      parts.push({ t: 'slot', ast, filters, offset, s: open, e: close + 2 });
    } catch (err) {
      if (err instanceof DkelError) throw new DkelError(err.code, err.message, err.pos + offset);
      throw err;
    }
    i = close + 2;
  }
  return parts;
}

function applyFilter(value: unknown, filter: FilterCall, scope: Scope): unknown {
  const args = filter.args.map((a) => evaluate(a, scope));
  switch (filter.name) {
    case 'json':
      return JSON.stringify(value ?? null, null, 2);
    case 'text':
      return toText(value);
    case 'trim':
      return toText(value).trim();
    case 'lower':
      return toText(value).toLowerCase();
    case 'upper':
      return toText(value).toUpperCase();
    case 'slug':
      return slugify(toText(value), typeof args[0] === 'number' ? args[0] : 80);
    case 'urlencode':
      return encodeURIComponent(toText(value));
    case 'first':
      return Array.isArray(value) || typeof value === 'string' ? value[0] : value;
    case 'last':
      return Array.isArray(value) || typeof value === 'string' ? value[value.length - 1] : value;
    case 'join':
      return Array.isArray(value) ? value.map((v) => toText(v)).join(args[0] === undefined ? '\n' : toText(args[0])) : toText(value);
    case 'lines':
      return toText(value)
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l !== '');
    case 'length':
      if (Array.isArray(value) || typeof value === 'string') return value.length;
      return isPlainObject(value) ? Object.keys(value).length : 0;
    case 'number': {
      const n = Number(toText(value).trim());
      if (Number.isNaN(n)) throw new DkelError('DKEL_RUNTIME', `The number filter received "${toText(value).slice(0, 40)}", which is not a number.`);
      return n;
    }
    case 'default':
      return value === undefined || value === null || value === '' ? args[0] : value;
    case 'truncate': {
      const max = typeof args[0] === 'number' ? args[0] : 200;
      const text = toText(value);
      return text.length > max ? `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…` : text;
    }
  }
}

function renderParts(parts: Part[], scope: Scope): unknown {
  const slotValue = (p: Extract<Part, { t: 'slot' }>): unknown => p.filters.reduce((v, f) => applyFilter(v, f, scope), evaluate(p.ast, scope));
  const only = parts.length === 1 ? parts[0] : undefined;
  if (only && only.t === 'slot') return slotValue(only);
  let out = '';
  for (const p of parts) out += p.t === 'text' ? p.value : toText(slotValue(p));
  return out;
}

/** Render a template. Returns the raw slot value when the template is a single slot. */
export function renderTemplate(src: string, scope: Scope): unknown {
  if (!src.includes('{{')) return src;
  return renderParts(parseTemplate(src), scope);
}

/** Render every template found anywhere inside a value. */
export function renderValue(value: unknown, scope: Scope): unknown {
  if (typeof value === 'string') return renderTemplate(value, scope);
  if (Array.isArray(value)) return value.map((v) => renderValue(v, scope));
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = renderValue(v, scope);
    return out;
  }
  return value;
}

/** A reference with its position in the surrounding text. */
export interface LocatedRef extends Ref {
  /** Dotted location of the text inside the parameter value, for nested values. */
  where: string;
}

/** List the names a template reads. Positions are offsets in the template text. */
export function templateRefs(src: string): Ref[] {
  const refs: Ref[] = [];
  for (const p of parseTemplate(src)) {
    if (p.t !== 'slot') continue;
    const local: Ref[] = [];
    collectRefs(p.ast, local);
    for (const f of p.filters) for (const a of f.args) collectRefs(a, local);
    for (const r of local) refs.push({ path: r.path, s: r.s + p.offset, e: r.e + p.offset });
  }
  return refs;
}

export function expressionRefs(src: string): Ref[] {
  return collectRefs(parse(src));
}

export interface TextProblem {
  message: string;
  pos: number;
}

/** Check template syntax without evaluating it. */
export function checkTemplate(src: string): TextProblem | null {
  try {
    parseTemplate(src);
    return null;
  } catch (err) {
    if (err instanceof DkelError) return { message: err.message, pos: err.pos };
    throw err;
  }
}

export function checkExpression(src: string): TextProblem | null {
  try {
    parse(src);
    return null;
  } catch (err) {
    if (err instanceof DkelError) return { message: err.message, pos: err.pos };
    throw err;
  }
}

/** Visit every string inside a value, with a dotted location. */
export function walkStrings(value: unknown, visit: (text: string, where: string) => void, where = ''): void {
  if (typeof value === 'string') visit(value, where);
  else if (Array.isArray(value)) value.forEach((v, i) => walkStrings(v, visit, `${where}[${i}]`));
  else if (isPlainObject(value)) for (const [k, v] of Object.entries(value)) walkStrings(v, visit, where ? `${where}.${k}` : k);
}

/** Rewrite every string inside a value. */
export function mapStrings(value: unknown, fn: (text: string) => string): unknown {
  if (typeof value === 'string') return fn(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn));
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = mapStrings(v, fn);
    return out;
  }
  return value;
}

/**
 * Replace references in a template or expression. `replace` receives each
 * reference and returns new source text for it, or null to leave it alone.
 */
export function rewriteRefs(src: string, mode: 'template' | 'expression', replace: (ref: Ref) => string | null): string {
  let refs: Ref[];
  try {
    refs = mode === 'template' ? templateRefs(src) : expressionRefs(src);
  } catch {
    return src;
  }
  // Decide replacements in reading order, then splice from the end so positions stay valid.
  const edits = [...refs].sort((a, b) => a.s - b.s).map((ref) => ({ ref, next: replace(ref) }));
  let out = src;
  for (const { ref, next } of edits.reverse()) {
    if (next !== null) out = out.slice(0, ref.s) + next + out.slice(ref.e);
  }
  return out;
}
