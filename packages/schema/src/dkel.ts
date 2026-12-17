/**
 * DKEL: the DataKiln expression language.
 *
 * A small, side-effect-free language for conditions and template slots. It has
 * literals, names, member and index access, a fixed list of methods, unary and
 * binary operators and a conditional. It has no assignment, no loops and no
 * way to call anything outside the method list.
 */
import { isPlainObject, toText } from './text.ts';

export const DKEL_MAX_DEPTH = 64;
export const DKEL_MAX_LENGTH = 10_000;

export const DKEL_METHODS = [
  'includes',
  'startsWith',
  'endsWith',
  'slice',
  'trim',
  'lower',
  'upper',
  'join',
  'split',
  'replace',
] as const;
export type DkelMethod = (typeof DKEL_METHODS)[number];

export class DkelError extends Error {
  readonly code: 'DKEL_SYNTAX' | 'DKEL_DEPTH' | 'DKEL_FORBIDDEN' | 'DKEL_RUNTIME';
  readonly pos: number;
  constructor(code: DkelError['code'], message: string, pos = 0) {
    super(message);
    this.name = 'DkelError';
    this.code = code;
    this.pos = pos;
  }
}

export type Ast =
  | { t: 'lit'; v: string | number | boolean | null; s: number; e: number }
  | { t: 'id'; name: string; s: number; e: number }
  | { t: 'mem'; obj: Ast; prop: string; s: number; e: number }
  | { t: 'idx'; obj: Ast; index: Ast; s: number; e: number }
  | { t: 'call'; obj: Ast; method: DkelMethod; args: Ast[]; s: number; e: number }
  | { t: 'un'; op: '!' | '-'; arg: Ast; s: number; e: number }
  | { t: 'bin'; op: string; l: Ast; r: Ast; s: number; e: number }
  | { t: 'cond'; c: Ast; a: Ast; b: Ast; s: number; e: number }
  | { t: 'arr'; items: Ast[]; s: number; e: number };

interface Token {
  k: 'num' | 'str' | 'id' | 'op' | 'end';
  v: string;
  n?: number;
  s: number;
  e: number;
}

const OPS = ['===', '!==', '==', '!=', '<=', '>=', '&&', '||', '(', ')', '[', ']', '.', ',', '?', ':', '!', '-', '+', '*', '/', '%', '<', '>', '|'];

function tokenize(src: string): Token[] {
  if (src.length > DKEL_MAX_LENGTH) throw new DkelError('DKEL_SYNTAX', `Expression is longer than ${DKEL_MAX_LENGTH} characters.`, 0);
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i))!;
      out.push({ k: 'num', v: m[0], n: Number(m[0]), s: i, e: i + m[0].length });
      i += m[0].length;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      let value = '';
      let closed = false;
      while (j < src.length) {
        const d = src[j]!;
        if (d === '\\') {
          const n = src[j + 1];
          if (n === undefined) break;
          value += n === 'n' ? '\n' : n === 't' ? '\t' : n === 'r' ? '\r' : n;
          j += 2;
          continue;
        }
        if (d === c) {
          closed = true;
          j++;
          break;
        }
        value += d;
        j++;
      }
      if (!closed) throw new DkelError('DKEL_SYNTAX', 'Text literal is missing its closing quote.', i);
      out.push({ k: 'str', v: value, s: i, e: j });
      i = j;
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      const m = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(src.slice(i))!;
      out.push({ k: 'id', v: m[0], s: i, e: i + m[0].length });
      i += m[0].length;
      continue;
    }
    if (c === '=' && src[i + 1] === '>') throw new DkelError('DKEL_FORBIDDEN', 'Functions cannot be defined in an expression.', i);
    const op = OPS.find((o) => src.startsWith(o, i));
    if (op) {
      out.push({ k: 'op', v: op, s: i, e: i + op.length });
      i += op.length;
      continue;
    }
    if (c === '=') throw new DkelError('DKEL_FORBIDDEN', 'Assignment is not allowed in an expression. Use === to compare.', i);
    if (c === ';' || c === '{' || c === '}' || c === '`') {
      throw new DkelError('DKEL_FORBIDDEN', `The character ${c} is not allowed in an expression.`, i);
    }
    throw new DkelError('DKEL_SYNTAX', `Unexpected character ${c}.`, i);
  }
  out.push({ k: 'end', v: '', s: src.length, e: src.length });
  return out;
}

const FORBIDDEN_NAMES = new Set(['__proto__', 'constructor', 'prototype']);
const KEYWORDS = new Set(['function', 'new', 'while', 'for', 'do', 'var', 'let', 'const', 'delete', 'typeof', 'void', 'await', 'yield', 'this', 'class', 'import', 'return', 'throw']);

/** Recursive-descent parser. `stopAtPipe` lets the template parser read filters. */
export class Parser {
  private readonly toks: Token[];
  private p = 0;
  private depth = 0;

  constructor(
    private readonly src: string,
    private readonly stopAtPipe = false,
  ) {
    this.toks = tokenize(src);
  }

  private peek(): Token {
    return this.toks[this.p]!;
  }
  private next(): Token {
    return this.toks[this.p++]!;
  }
  private isOp(v: string): boolean {
    const t = this.peek();
    return t.k === 'op' && t.v === v;
  }
  private eat(v: string): boolean {
    if (this.isOp(v)) {
      this.p++;
      return true;
    }
    return false;
  }
  private expect(v: string): Token {
    const t = this.peek();
    if (!this.isOp(v)) throw new DkelError('DKEL_SYNTAX', `Expected ${v} but found ${t.k === 'end' ? 'the end of the expression' : t.v}.`, t.s);
    return this.next();
  }
  private enter(pos: number): void {
    if (++this.depth > DKEL_MAX_DEPTH) throw new DkelError('DKEL_DEPTH', `Expression is nested deeper than ${DKEL_MAX_DEPTH} levels.`, pos);
  }
  private leave(): void {
    this.depth--;
  }

  atEnd(): boolean {
    return this.peek().k === 'end';
  }
  atPipe(): boolean {
    return this.isOp('|');
  }
  eatPipe(): boolean {
    return this.eat('|');
  }
  position(): number {
    return this.peek().s;
  }

  /** Parse a whole expression and require that nothing follows it. */
  parseAll(): Ast {
    const ast = this.parseExpr();
    const t = this.peek();
    if (t.k !== 'end') {
      if (t.k === 'op' && t.v === '|') throw new DkelError('DKEL_SYNTAX', 'A single | is only allowed for filters inside {{ }}.', t.s);
      throw new DkelError('DKEL_SYNTAX', `Unexpected ${t.v} after the expression.`, t.s);
    }
    return ast;
  }

  parseExpr(): Ast {
    this.enter(this.peek().s);
    const c = this.parseBinary(0);
    let out = c;
    if (this.eat('?')) {
      const a = this.parseExpr();
      this.expect(':');
      const b = this.parseExpr();
      out = { t: 'cond', c, a, b, s: c.s, e: b.e };
    }
    this.leave();
    return out;
  }

  /** Read `name` or `name(arg, ...)` after a pipe. */
  parseFilter(): { name: string; args: Ast[]; s: number } {
    const t = this.next();
    if (t.k !== 'id') throw new DkelError('DKEL_SYNTAX', 'Expected a filter name after |.', t.s);
    const args: Ast[] = [];
    if (this.eat('(')) {
      if (!this.isOp(')')) {
        do args.push(this.parseExpr());
        while (this.eat(','));
      }
      this.expect(')');
    }
    return { name: t.v, args, s: t.s };
  }

  private static readonly LEVELS: readonly (readonly string[])[] = [
    ['||'],
    ['&&'],
    ['===', '!==', '==', '!='],
    ['<', '<=', '>', '>='],
    ['+', '-'],
    ['*', '/', '%'],
  ];

  private parseBinary(level: number): Ast {
    if (level >= Parser.LEVELS.length) return this.parseUnary();
    const ops = Parser.LEVELS[level]!;
    let left = this.parseBinary(level + 1);
    for (;;) {
      const t = this.peek();
      if (t.k !== 'op' || !ops.includes(t.v)) break;
      this.next();
      const right = this.parseBinary(level + 1);
      left = { t: 'bin', op: t.v === '==' ? '===' : t.v === '!=' ? '!==' : t.v, l: left, r: right, s: left.s, e: right.e };
    }
    return left;
  }

  private parseUnary(): Ast {
    const t = this.peek();
    if (t.k === 'op' && (t.v === '!' || t.v === '-')) {
      this.next();
      this.enter(t.s);
      const arg = this.parseUnary();
      this.leave();
      return { t: 'un', op: t.v, arg, s: t.s, e: arg.e };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): Ast {
    let node = this.parsePrimary();
    for (;;) {
      if (this.eat('.')) {
        const t = this.next();
        if (t.k !== 'id') throw new DkelError('DKEL_SYNTAX', 'Expected a name after the dot.', t.s);
        if (FORBIDDEN_NAMES.has(t.v)) throw new DkelError('DKEL_FORBIDDEN', `The name ${t.v} cannot be read.`, t.s);
        if (this.isOp('(')) {
          if (!(DKEL_METHODS as readonly string[]).includes(t.v)) {
            throw new DkelError('DKEL_FORBIDDEN', `${t.v}() is not an allowed method. Allowed: ${DKEL_METHODS.join(', ')}.`, t.s);
          }
          this.next();
          this.enter(t.s);
          const args: Ast[] = [];
          if (!this.isOp(')')) {
            do args.push(this.parseExpr());
            while (this.eat(','));
          }
          const close = this.expect(')');
          this.leave();
          node = { t: 'call', obj: node, method: t.v as DkelMethod, args, s: node.s, e: close.e };
        } else {
          node = { t: 'mem', obj: node, prop: t.v, s: node.s, e: t.e };
        }
        continue;
      }
      if (this.isOp('[')) {
        const open = this.next();
        this.enter(open.s);
        const index = this.parseExpr();
        const close = this.expect(']');
        this.leave();
        if (index.t === 'lit' && typeof index.v === 'string' && FORBIDDEN_NAMES.has(index.v)) {
          throw new DkelError('DKEL_FORBIDDEN', `The name ${index.v} cannot be read.`, index.s);
        }
        node = { t: 'idx', obj: node, index, s: node.s, e: close.e };
        continue;
      }
      if (this.isOp('(')) {
        throw new DkelError('DKEL_FORBIDDEN', `Calling functions is not allowed. Allowed methods: ${DKEL_METHODS.join(', ')}.`, this.peek().s);
      }
      break;
    }
    return node;
  }

  private parsePrimary(): Ast {
    const t = this.next();
    if (t.k === 'num') return { t: 'lit', v: t.n!, s: t.s, e: t.e };
    if (t.k === 'str') return { t: 'lit', v: t.v, s: t.s, e: t.e };
    if (t.k === 'id') {
      if (t.v === 'true') return { t: 'lit', v: true, s: t.s, e: t.e };
      if (t.v === 'false') return { t: 'lit', v: false, s: t.s, e: t.e };
      if (t.v === 'null' || t.v === 'undefined') return { t: 'lit', v: null, s: t.s, e: t.e };
      if (KEYWORDS.has(t.v)) throw new DkelError('DKEL_FORBIDDEN', `The keyword ${t.v} is not allowed in an expression.`, t.s);
      if (FORBIDDEN_NAMES.has(t.v)) throw new DkelError('DKEL_FORBIDDEN', `The name ${t.v} cannot be read.`, t.s);
      return { t: 'id', name: t.v, s: t.s, e: t.e };
    }
    if (t.k === 'op' && t.v === '(') {
      this.enter(t.s);
      const inner = this.parseExpr();
      this.expect(')');
      this.leave();
      return inner;
    }
    if (t.k === 'op' && t.v === '[') {
      this.enter(t.s);
      const items: Ast[] = [];
      if (!this.isOp(']')) {
        do items.push(this.parseExpr());
        while (this.eat(','));
      }
      const close = this.expect(']');
      this.leave();
      return { t: 'arr', items, s: t.s, e: close.e };
    }
    if (t.k === 'end') throw new DkelError('DKEL_SYNTAX', 'The expression is incomplete.', t.s);
    throw new DkelError('DKEL_SYNTAX', `Unexpected ${t.v}.`, t.s);
  }
}

export function parse(src: string): Ast {
  if (src.trim() === '') throw new DkelError('DKEL_SYNTAX', 'The expression is empty.', 0);
  return new Parser(src).parseAll();
}

export type Scope = Readonly<Record<string, unknown>>;

function own(obj: Record<string, unknown>, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}

function member(target: unknown, key: string | number): unknown {
  if (target === null || target === undefined) return undefined;
  if (typeof key === 'string' && FORBIDDEN_NAMES.has(key)) return undefined;
  if (typeof target === 'string' || Array.isArray(target)) {
    if (key === 'length') return target.length;
    const n = typeof key === 'number' ? key : /^-?\d+$/.test(key) ? Number(key) : Number.NaN;
    if (Number.isInteger(n)) return target[n < 0 ? target.length + n : n];
    return undefined;
  }
  if (isPlainObject(target)) return own(target, String(key));
  return undefined;
}

function num(value: unknown, pos: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : typeof value === 'boolean' ? Number(value) : Number.NaN;
  if (Number.isNaN(n)) throw new DkelError('DKEL_RUNTIME', `Expected a number but found ${describe(value)}.`, pos);
  return n;
}

function describe(value: unknown): string {
  if (value === null || value === undefined) return 'nothing';
  if (Array.isArray(value)) return 'a list';
  if (typeof value === 'object') return 'a structured value';
  return `${typeof value} ${JSON.stringify(value)}`;
}

function callMethod(target: unknown, method: DkelMethod, args: unknown[], pos: number): unknown {
  const needString = (): string => {
    if (typeof target !== 'string') throw new DkelError('DKEL_RUNTIME', `${method}() needs text but was used on ${describe(target)}.`, pos);
    return target;
  };
  switch (method) {
    case 'includes':
      if (Array.isArray(target)) return target.includes(args[0]);
      return needString().includes(toText(args[0]));
    case 'startsWith':
      return needString().startsWith(toText(args[0]));
    case 'endsWith':
      return needString().endsWith(toText(args[0]));
    case 'slice': {
      if (typeof target !== 'string' && !Array.isArray(target)) {
        throw new DkelError('DKEL_RUNTIME', `slice() needs text or a list but was used on ${describe(target)}.`, pos);
      }
      const a = args[0] === undefined ? 0 : num(args[0], pos);
      const b = args[1] === undefined ? undefined : num(args[1], pos);
      return target.slice(a, b);
    }
    case 'trim':
      return needString().trim();
    case 'lower':
      return needString().toLowerCase();
    case 'upper':
      return needString().toUpperCase();
    case 'join':
      if (!Array.isArray(target)) throw new DkelError('DKEL_RUNTIME', `join() needs a list but was used on ${describe(target)}.`, pos);
      return target.map((v) => toText(v)).join(args[0] === undefined ? ', ' : toText(args[0]));
    case 'split':
      return needString().split(toText(args[0] ?? '\n'));
    case 'replace':
      return needString().split(toText(args[0])).join(toText(args[1]));
  }
}

/** Evaluate a parsed expression. Reading a name the scope does not have is an error. */
export function evaluate(ast: Ast, scope: Scope): unknown {
  switch (ast.t) {
    case 'lit':
      return ast.v;
    case 'id':
      if (!Object.prototype.hasOwnProperty.call(scope, ast.name)) {
        throw new DkelError('DKEL_RUNTIME', `The name ${ast.name} is not available here.`, ast.s);
      }
      return scope[ast.name];
    case 'mem':
      return member(evaluate(ast.obj, scope), ast.prop);
    case 'idx': {
      const target = evaluate(ast.obj, scope);
      const key = evaluate(ast.index, scope);
      if (typeof key !== 'string' && typeof key !== 'number') return undefined;
      return member(target, key);
    }
    case 'call':
      return callMethod(
        evaluate(ast.obj, scope),
        ast.method,
        ast.args.map((a) => evaluate(a, scope)),
        ast.s,
      );
    case 'un': {
      const v = evaluate(ast.arg, scope);
      return ast.op === '!' ? !v : -num(v, ast.s);
    }
    case 'cond':
      return evaluate(ast.c, scope) ? evaluate(ast.a, scope) : evaluate(ast.b, scope);
    case 'arr':
      return ast.items.map((i) => evaluate(i, scope));
    case 'bin': {
      if (ast.op === '&&') {
        const l = evaluate(ast.l, scope);
        return l ? evaluate(ast.r, scope) : l;
      }
      if (ast.op === '||') {
        const l = evaluate(ast.l, scope);
        return l ? l : evaluate(ast.r, scope);
      }
      const l = evaluate(ast.l, scope);
      const r = evaluate(ast.r, scope);
      switch (ast.op) {
        case '===':
          return l === r || (l == null && r == null);
        case '!==':
          return !(l === r || (l == null && r == null));
        case '+':
          return typeof l === 'string' || typeof r === 'string' ? toText(l) + toText(r) : num(l, ast.s) + num(r, ast.s);
        case '-':
          return num(l, ast.s) - num(r, ast.s);
        case '*':
          return num(l, ast.s) * num(r, ast.s);
        case '/':
          return num(l, ast.s) / num(r, ast.s);
        case '%':
          return num(l, ast.s) % num(r, ast.s);
        case '<':
        case '<=':
        case '>':
        case '>=': {
          const both = typeof l === 'string' && typeof r === 'string';
          const a = both ? l : num(l, ast.s);
          const b = both ? r : num(r, ast.s);
          return ast.op === '<' ? a < b : ast.op === '<=' ? a <= b : ast.op === '>' ? a > b : a >= b;
        }
      }
      throw new DkelError('DKEL_RUNTIME', `Unknown operator ${ast.op}.`, ast.s);
    }
  }
}

export function evaluateSource(src: string, scope: Scope): unknown {
  return evaluate(parse(src), scope);
}

/** A name an expression reads, with the longest statically known path. */
export interface Ref {
  path: string[];
  s: number;
  e: number;
}

/** List every name read by an expression, with source positions. */
export function collectRefs(ast: Ast, out: Ref[] = []): Ref[] {
  const chain = (node: Ast): Ref | null => {
    if (node.t === 'id') return { path: [node.name], s: node.s, e: node.e };
    if (node.t === 'mem') {
      const base = chain(node.obj);
      return base && base.e === node.obj.e ? { path: [...base.path, node.prop], s: base.s, e: node.e } : base;
    }
    if (node.t === 'idx') {
      const base = chain(node.obj);
      if (base && base.e === node.obj.e && node.index.t === 'lit' && typeof node.index.v === 'string') {
        return { path: [...base.path, node.index.v], s: base.s, e: node.e };
      }
      return base;
    }
    return null;
  };
  const visit = (node: Ast): void => {
    switch (node.t) {
      case 'lit':
        return;
      case 'id':
      case 'mem':
      case 'idx': {
        const ref = chain(node);
        if (ref) out.push(ref);
        // Dynamic parts below the static prefix still need visiting.
        let cur: Ast = node;
        while (cur.t === 'mem' || cur.t === 'idx') {
          if (cur.t === 'idx' && !(cur.index.t === 'lit')) visit(cur.index);
          cur = cur.obj;
        }
        if (cur.t !== 'id') visit(cur);
        return;
      }
      case 'call':
        visit(node.obj);
        node.args.forEach(visit);
        return;
      case 'un':
        visit(node.arg);
        return;
      case 'bin':
        visit(node.l);
        visit(node.r);
        return;
      case 'cond':
        visit(node.c);
        visit(node.a);
        visit(node.b);
        return;
      case 'arr':
        node.items.forEach(visit);
        return;
    }
  };
  visit(ast);
  return out;
}
