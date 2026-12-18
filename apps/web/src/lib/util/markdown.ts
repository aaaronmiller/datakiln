/** Renders Markdown documents for reading. Output is sanitised: artifact text comes from other sites. */
import DOMPurify from 'dompurify';
import { marked } from 'marked';

export interface ParsedDocument {
  /** Metadata block fields, in order. */
  meta: [string, string][];
  body: string;
}

/** Split a leading `---` metadata block from the rest of a document. */
export function splitFrontMatter(text: string): ParsedDocument {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!match) return { meta: [], body: text };
  const meta: [string, string][] = [];
  for (const line of match[1]!.split(/\r?\n/)) {
    const at = line.indexOf(':');
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && meta.length > 0) {
      const last = meta[meta.length - 1]!;
      last[1] = last[1] === '' ? unquote(item[1]!) : `${last[1]}, ${unquote(item[1]!)}`;
      continue;
    }
    if (at <= 0 || /^\s/.test(line)) {
      if (meta.length > 0 && line.trim() !== '') meta[meta.length - 1]![1] += ` ${line.trim()}`;
      continue;
    }
    meta.push([line.slice(0, at).trim(), unquote(line.slice(at + 1).trim())]);
  }
  return { meta, body: text.slice(match[0].length) };
}

function unquote(value: string): string {
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    try {
      return String(JSON.parse(value));
    } catch {
      return value.slice(1, -1);
    }
  }
  return value;
}

export function renderMarkdown(markdown: string): string {
  const html = marked.parse(markdown, { async: false, gfm: true, breaks: false });
  return DOMPurify.sanitize(html, { USE_PROFILES: { html: true }, FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe'], FORBID_ATTR: ['style', 'onerror', 'onclick'] });
}
