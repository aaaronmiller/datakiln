/**
 * Parameter descriptors. One descriptor drives three things: the type a
 * handler receives, the design-time check, and the control the inspector draws.
 */
import { isPlainObject, toText } from './text.ts';

export type FieldType =
  | 'string'
  | 'text'
  | 'template'
  | 'number'
  | 'boolean'
  | 'enum'
  | 'target'
  | 'expression'
  | 'map'
  | 'json'
  | 'molecule'
  | 'bindings';

export interface Field {
  readonly type: FieldType;
  readonly label: string;
  readonly help?: string;
  readonly required?: boolean;
  readonly default?: unknown;
  readonly options?: readonly string[];
  readonly min?: number;
  readonly max?: number;
  readonly placeholder?: string;
  /** Rendered by the handler (with extra names in scope) rather than before it runs. */
  readonly deferred?: boolean;
  /** Extra names a deferred field may read, for example `item` and `index`. */
  readonly locals?: readonly string[];
  /** Shown under the inspector's "More options" disclosure. */
  readonly advanced?: boolean;
}

/** A field with its value type and presence carried in the type system. */
export interface FieldDef<V = unknown, P extends boolean = boolean> extends Field {
  readonly __value?: V;
  readonly __present?: P;
}

interface Opts<V> {
  help?: string;
  required?: boolean;
  default?: V;
  placeholder?: string;
  advanced?: boolean;
  min?: number;
  max?: number;
  deferred?: boolean;
  locals?: readonly string[];
}

type Present<O> = O extends { required: true }
  ? true
  : O extends { default: infer D }
    ? undefined extends D
      ? false
      : true
    : false;

const make = <V, O>(type: FieldType, label: string, o: O | undefined, extra?: Partial<Field>): FieldDef<V, Present<O>> =>
  ({ type, label, ...(o ?? {}), ...(extra ?? {}) }) as FieldDef<V, Present<O>>;

export const field = {
  string: <const O extends Opts<string>>(label: string, o?: O) => make<string, O>('string', label, o),
  text: <const O extends Opts<string>>(label: string, o?: O) => make<string, O>('text', label, o),
  template: <const O extends Opts<string>>(label: string, o?: O) => make<string, O>('template', label, o),
  target: <const O extends Opts<string>>(label: string, o?: O) => make<string, O>('target', label, o),
  expression: <const O extends Opts<string>>(label: string, o?: O) => make<string, O>('expression', label, { deferred: true, ...(o ?? {}) } as O),
  number: <const O extends Opts<number>>(label: string, o?: O) => make<number, O>('number', label, o),
  boolean: <const O extends Opts<boolean>>(label: string, o?: O) => make<boolean, O>('boolean', label, o),
  oneOf: <const T extends readonly string[], const O extends Opts<T[number]>>(label: string, options: T, o?: O) =>
    make<T[number], O>('enum', label, o, { options }),
  map: <const O extends Opts<Record<string, string>>>(label: string, o?: O) => make<Record<string, string>, O>('map', label, o),
  json: <const O extends Opts<unknown>>(label: string, o?: O) => make<unknown, O>('json', label, o),
  molecule: <const O extends Opts<string>>(label: string, o?: O) => make<string, O>('molecule', label, o),
  bindings: <const O extends Opts<Record<string, unknown>>>(label: string, o?: O) =>
    make<Record<string, unknown>, O>('bindings', label, { deferred: true, ...(o ?? {}) } as O),
};

export type ValueOf<F> = F extends FieldDef<infer V, infer P> ? (P extends true ? V : V | undefined) : never;
export type ResolveParams<P> = { -readonly [K in keyof P]: ValueOf<P[K]> };

export function isTemplate(value: unknown): boolean {
  return typeof value === 'string' && value.includes('{{');
}

export function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

export interface FieldProblem {
  code: 'PARAM_REQUIRED' | 'PARAM_TYPE';
  message: string;
}

const STRINGY: readonly FieldType[] = ['string', 'text', 'template', 'target', 'expression', 'molecule'];

/** Return a copy of `values` with every declared default filled in. */
export function applyDefaults(fields: Readonly<Record<string, Field>>, values: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...values };
  for (const [name, f] of Object.entries(fields)) {
    if (out[name] === undefined && f.default !== undefined) out[name] = f.default;
  }
  return out;
}

/**
 * Design-time check of one value. Values that contain a template are accepted
 * here and checked again after rendering, when their real type is known.
 */
export function checkStatic(f: Field, value: unknown): FieldProblem | null {
  if (isEmpty(value)) {
    return f.required ? { code: 'PARAM_REQUIRED', message: `${f.label} is required.` } : null;
  }
  if (f.type !== 'molecule' && f.type !== 'expression' && isTemplate(value)) return null;
  const wrong = (expected: string): FieldProblem => ({
    code: 'PARAM_TYPE',
    message: `${f.label} must be ${expected}, but it is ${describe(value)}.`,
  });
  switch (f.type) {
    case 'string':
    case 'text':
    case 'template':
    case 'target':
    case 'expression':
    case 'molecule':
      return typeof value === 'string' ? null : wrong('text');
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return wrong('a number');
      if (f.min !== undefined && value < f.min) return wrong(`at least ${f.min}`);
      if (f.max !== undefined && value > f.max) return wrong(`at most ${f.max}`);
      return null;
    }
    case 'boolean':
      return typeof value === 'boolean' ? null : wrong('yes or no');
    case 'enum':
      return typeof value === 'string' && (f.options ?? []).includes(value) ? null : wrong(`one of ${(f.options ?? []).join(', ')}`);
    case 'map':
      if (!isPlainObject(value)) return wrong('a set of name and value pairs');
      return Object.values(value).every((v) => typeof v === 'string') ? null : wrong('a set of name and text pairs');
    case 'bindings':
      return isPlainObject(value) ? null : wrong('a set of name and value pairs');
    case 'json':
      return null;
  }
}

function describe(value: unknown): string {
  if (Array.isArray(value)) return 'a list';
  if (value === null) return 'empty';
  if (typeof value === 'object') return 'a structured value';
  if (typeof value === 'string') return `the text "${value.length > 40 ? `${value.slice(0, 40)}...` : value}"`;
  return `the ${typeof value} ${String(value)}`;
}

export type Coerced = { ok: true; value: unknown } | { ok: false; message: string };

/** Run-time conversion of a rendered value to the type the handler expects. */
export function coerce(f: Field, value: unknown): Coerced {
  const fail = (message: string): Coerced => ({ ok: false, message });
  if (isEmpty(value)) {
    if (f.required) return fail(`${f.label} is required but resolved to nothing.`);
    if (STRINGY.includes(f.type)) return { ok: true, value: value === undefined || value === null ? undefined : '' };
    return { ok: true, value: undefined };
  }
  switch (f.type) {
    case 'string':
    case 'text':
    case 'template':
    case 'target':
    case 'expression':
    case 'molecule':
      return { ok: true, value: toText(value) };
    case 'number': {
      const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;
      if (!Number.isFinite(n)) return fail(`${f.label} must be a number, but it resolved to ${describe(value)}.`);
      if (f.min !== undefined && n < f.min) return fail(`${f.label} must be at least ${f.min}, but it resolved to ${n}.`);
      if (f.max !== undefined && n > f.max) return fail(`${f.label} must be at most ${f.max}, but it resolved to ${n}.`);
      return { ok: true, value: n };
    }
    case 'boolean': {
      if (typeof value === 'boolean') return { ok: true, value };
      if (value === 'true' || value === 'false') return { ok: true, value: value === 'true' };
      return fail(`${f.label} must be yes or no, but it resolved to ${describe(value)}.`);
    }
    case 'enum': {
      const text = toText(value);
      if ((f.options ?? []).includes(text)) return { ok: true, value: text };
      return fail(`${f.label} must be one of ${(f.options ?? []).join(', ')}, but it resolved to "${text}".`);
    }
    case 'map': {
      if (!isPlainObject(value)) return fail(`${f.label} must be a set of name and value pairs.`);
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(value)) out[k] = toText(v);
      return { ok: true, value: out };
    }
    case 'bindings':
      return isPlainObject(value) ? { ok: true, value } : fail(`${f.label} must be a set of name and value pairs.`);
    case 'json':
      return { ok: true, value };
  }
}
