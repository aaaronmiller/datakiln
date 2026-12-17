/** Data primitives: pure transformations of values between page and output steps. */
import { toText } from '@datakiln/schema';
import type { Handler, HandlerTable } from '../context.ts';
import { KilnError } from '../errors.ts';
import { htmlToMarkdown, htmlToText } from '../markdown.ts';
import { asList, parseJson, separatorOf } from './util.ts';

type DataHandlers = Pick<HandlerTable, Extract<keyof HandlerTable, `data.${string}`>>;

const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function pattern(source: string, flags: string): RegExp {
  if (!/^[dgimsuvy]*$/.test(flags)) throw new KilnError('PARAM_INVALID', `"${flags}" contains a flag that patterns do not have.`, { hint: 'Flags are letters such as i (ignore case), m (multi-line) and s (dot matches line breaks).' });
  try {
    return new RegExp(source, flags);
  } catch (err) {
    throw new KilnError('PARAM_INVALID', `The pattern is not valid: ${(err as Error).message}`);
  }
}

const TIME_STAMP = /[\[(]?(?<![\w:.])\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?(?![\w:])[\])]?/g;

const regex: Handler<'data.regex'> = (p) => {
  const text = p.text ?? '';
  const flags = p.flags ?? '';
  const first = pattern(p.pattern, flags.replace(/g/g, '')).exec(text);
  const every = pattern(p.pattern, flags.includes('g') ? flags : `${flags}g`);
  const items: string[] = [];
  for (const match of text.matchAll(every)) {
    const part = match[p.group];
    if (part !== undefined) items.push(part);
    if (items.length >= 10_000) break;
  }
  return { value: first?.[p.group] ?? '', items, matched: first !== null };
};

const replace: Handler<'data.replace'> = (p) => {
  const text = p.text ?? '';
  if (p.find === '') return { value: text };
  const flags = p.flags ?? 'g';
  if (p.regex) return { value: text.replace(pattern(p.find, flags), p.replace_with ?? '') };
  const literal = p.replace_with ?? '';
  return { value: text.replace(pattern(escapeRegex(p.find), flags), () => literal) };
};

const clean: Handler<'data.clean'> = (p) => {
  let text = p.text ?? '';
  if (p.strip_html) text = htmlToText(text);
  text = text.replace(/\r\n?/g, '\n');
  if (p.strip_timestamps) text = text.replace(TIME_STAMP, '');
  if (p.collapse_whitespace) {
    text = text
      .split('\n')
      .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n');
  }
  if (p.dedupe_lines) {
    const kept: string[] = [];
    let previous: string | null = null;
    for (const line of text.split('\n')) {
      const key = line.trim();
      if (key !== '' && key === previous) continue;
      kept.push(line);
      if (key !== '') previous = key;
    }
    text = kept.join('\n');
  }
  if (p.trim) text = text.trim();
  if (p.max_chars > 0 && text.length > p.max_chars) text = text.slice(0, p.max_chars).trimEnd();
  return { value: text };
};

const split: Handler<'data.split'> = (p) => {
  const text = p.text ?? '';
  if (p.separator === '') throw new KilnError('PARAM_INVALID', 'Give a separator to split on.');
  let items = p.regex ? text.split(pattern(p.separator, '')) : text.split(separatorOf(p.separator));
  items = items.map((item) => item ?? '');
  if (p.trim_items) items = items.map((item) => item.trim());
  if (p.drop_empty) items = items.filter((item) => item !== '');
  if (p.limit > 0) items = items.slice(0, p.limit);
  return { items, count: items.length };
};

const join: Handler<'data.join'> = (p, ctx) => {
  const list = asList(p.items);
  const shape = p.item_template ?? '';
  const parts = shape === '' ? list.map((item) => toText(item)) : list.map((item, index) => toText(ctx.render(shape, { item, index })));
  return { value: parts.join(separatorOf(p.separator ?? '\n')) };
};

const parseJsonAtom: Handler<'data.parse_json'> = (p) => {
  const result = parseJson(p.text ?? '', p.lenient);
  if (!result.ok) throw new KilnError('STEP_FAILED', `The text could not be read as JSON: ${result.message}`, { hint: p.lenient ? undefined : 'Turn on "Find JSON inside other text" if the JSON is wrapped in prose.' });
  return { value: result.value };
};

const toTextAtom: Handler<'data.to_text'> = (p) => {
  if (p.format === 'json') return { value: JSON.stringify(p.value ?? null, null, 2) };
  if (p.format === 'lines') return { value: asList(p.value).map((item) => toText(item).replace(/\n/g, ' ')).join('\n') };
  return { value: toText(p.value) };
};

const filter: Handler<'data.filter'> = (p, ctx) => {
  const list = asList(p.items);
  const kept: unknown[] = [];
  for (let index = 0; index < list.length; index++) {
    const item = list[index];
    if (ctx.evaluate(p.where, { item, index })) kept.push(item);
    if (p.limit > 0 && kept.length >= p.limit) break;
  }
  return { items: kept, count: kept.length };
};

const merge: Handler<'data.merge'> = (p, ctx) => {
  const sources = ctx.sources.length > 0 ? ctx.sources : ctx.input === undefined ? [] : [{ step: 'input', port: 'value', value: ctx.input }];
  if (p.mode === 'text') {
    return {
      value: sources
        .map((s) => toText(s.value))
        .filter((part) => part !== '')
        .join(separatorOf(p.separator ?? '\n\n')),
    };
  }
  if (p.mode === 'object') {
    const seen = new Map<string, number>();
    for (const s of sources) seen.set(s.step, (seen.get(s.step) ?? 0) + 1);
    const value: Record<string, unknown> = {};
    for (const s of sources) value[(seen.get(s.step) ?? 0) > 1 ? `${s.step}.${s.port}` : s.step] = s.value ?? null;
    return { value };
  }
  const value: unknown[] = [];
  for (const s of sources) {
    if (Array.isArray(s.value)) value.push(...s.value);
    else if (s.value !== undefined && s.value !== null) value.push(s.value);
  }
  return { value };
};

export const dataHandlers: DataHandlers = {
  'data.value': (p) => ({ value: p.value }),
  'data.template': (p) => ({ value: toText(p.template) }),
  'data.regex': regex,
  'data.replace': replace,
  'data.clean': clean,
  'data.split': split,
  'data.join': join,
  'data.parse_json': parseJsonAtom,
  'data.to_text': toTextAtom,
  'data.eval': (p, ctx) => ({ value: ctx.evaluate(p.expression) }),
  'data.filter': filter,
  'data.merge': merge,
  'data.html_to_markdown': (p) => ({ value: htmlToMarkdown(p.html ?? '') }),
};
