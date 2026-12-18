/**
 * Data kinds carried by ports, and the rules for joining them.
 */

export const KINDS = ['any', 'text', 'markdown', 'html', 'url', 'json', 'list', 'number', 'boolean', 'artifact'] as const;
export type Kind = (typeof KINDS)[number];

export interface Port {
  readonly name: string;
  readonly kind: Kind;
  readonly description?: string;
  /** An input that gathers every incoming wire into a list. */
  readonly multiple?: boolean;
}

export function isKind(value: unknown): value is Kind {
  return typeof value === 'string' && (KINDS as readonly string[]).includes(value);
}

/** Kinds that read as text without losing anything. */
const TEXT_LIKE: readonly Kind[] = ['markdown', 'html', 'url', 'number', 'boolean'];
/** Kinds that are already structured values. */
const JSON_LIKE: readonly Kind[] = ['list', 'number', 'boolean'];

/** True when a value of kind `from` may flow into a port of kind `to` unchanged. */
export function isAssignable(from: Kind, to: Kind): boolean {
  if (from === to || from === 'any' || to === 'any') return true;
  if (to === 'text') return TEXT_LIKE.includes(from);
  if (to === 'markdown') return from === 'text';
  if (to === 'json') return JSON_LIKE.includes(from);
  return false;
}

export const KIND_LABEL: Record<Kind, string> = {
  any: 'Any value',
  text: 'Text',
  markdown: 'Markdown',
  html: 'HTML',
  url: 'Address',
  json: 'Structured value',
  list: 'List',
  number: 'Number',
  boolean: 'Yes or no',
  artifact: 'File',
};
