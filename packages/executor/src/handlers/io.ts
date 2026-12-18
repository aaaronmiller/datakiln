/** Output primitives: files, HTTP requests and log lines. */
import { GENERATOR, toText } from '@datakiln/schema';
import type { ArtifactSpec, Handler, HandlerTable } from '../context.ts';
import { KilnError } from '../errors.ts';
import { fileStem } from './util.ts';

type IoHandlers = Pick<HandlerTable, Extract<keyof HandlerTable, `io.${string}`>>;

const FORMATS: Record<'md_yaml' | 'md' | 'txt' | 'json' | 'html', { ext: string; kind: ArtifactSpec['kind'] }> = {
  md_yaml: { ext: 'md', kind: 'markdown' },
  md: { ext: 'md', kind: 'markdown' },
  txt: { ext: 'txt', kind: 'text' },
  json: { ext: 'json', kind: 'json' },
  html: { ext: 'html', kind: 'html' },
};

const RESERVED = new Set(['title', 'created', 'run_id', 'workflow_id', 'workflow_name', 'workflow_revision', 'selector_profile', 'selector_registry_version', 'generator', 'generator_version', 'tags']);

/** A scalar as YAML. Double-quoted JSON strings are valid YAML strings. */
function yamlScalar(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return String(value);
  return JSON.stringify(toText(value));
}

/** The metadata block that opens an exported Markdown file. */
export function frontMatter(fields: { title: string; created: string; run: Readonly<Record<string, unknown>>; tags: string[]; extra: Record<string, unknown> }): string {
  const lines = [
    `title: ${yamlScalar(fields.title)}`,
    `created: ${yamlScalar(fields.created)}`,
    `run_id: ${yamlScalar(fields.run.id)}`,
    `workflow_id: ${yamlScalar(fields.run.workflow_id)}`,
    `workflow_name: ${yamlScalar(fields.run.workflow_name)}`,
    `workflow_revision: ${yamlScalar(fields.run.workflow_revision)}`,
    `selector_profile: ${yamlScalar(fields.run.profile || 'default')}`,
    `selector_registry_version: ${yamlScalar(fields.run.selectors_version)}`,
    `generator: ${yamlScalar(GENERATOR.name)}`,
    `generator_version: ${yamlScalar(GENERATOR.version)}`,
    fields.tags.length > 0 ? `tags:\n${fields.tags.map((tag) => `  - ${yamlScalar(tag)}`).join('\n')}` : 'tags: []',
  ];
  for (const [rawKey, value] of Object.entries(fields.extra)) {
    const key = rawKey
      .trim()
      .replace(/[^A-Za-z0-9_-]+/g, '_')
      .replace(/^[^A-Za-z_]+/, '');
    if (key === '' || RESERVED.has(key)) continue;
    lines.push(`${key}: ${yamlScalar(value)}`);
  }
  return `---\n${lines.join('\n')}\n---\n`;
}

const exportFile: Handler<'io.export'> = async (p, ctx) => {
  const format = FORMATS[p.format];
  let content = p.content ?? '';
  const stem = fileStem(p.name.replace(new RegExp(`\\.${format.ext}$`, 'i'), ''), 'export');
  const title = (p.title ?? '').trim() || p.name.trim() || 'Export';
  const tags = (p.tags ?? '')
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean);

  if (p.format === 'md_yaml') {
    const block = frontMatter({ title, created: new Date().toISOString(), run: ctx.run, tags, extra: p.metadata ?? {} });
    content = `${block}\n${content.replace(/^\s+/, '')}`;
    if (!content.endsWith('\n')) content += '\n';
  } else if (p.format === 'json') {
    try {
      content = `${JSON.stringify(JSON.parse(content), null, 2)}\n`;
    } catch {
      content = `${JSON.stringify(content)}\n`;
    }
  } else if (!content.endsWith('\n')) {
    content += '\n';
  }

  const record = await ctx.writeArtifact({
    name: `${stem}.${format.ext}`,
    kind: format.kind,
    content,
    folder: (p.folder ?? '').trim(),
    title,
    toVault: p.to_vault,
    vaultFolder: (p.vault_folder ?? '').trim(),
  });
  const artifact: Record<string, unknown> = { name: record.name, kind: record.kind, path: record.path, bytes: record.bytes, title };
  if (record.vault_path) artifact.vault_path = record.vault_path;
  return { artifact, path: record.path };
};

const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

const http: Handler<'io.http'> = async (p, ctx) => {
  const url = p.url.trim();
  if (!/^https?:\/\//i.test(url)) throw new KilnError('PARAM_INVALID', `"${ctx.redact(url)}" is not a web address.`, { hint: 'Addresses start with https:// or http://.' });
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(p.headers ?? {})) {
    if (name.trim() !== '') headers[name.trim()] = toText(value);
  }
  const init: RequestInit = { method: p.method, headers, signal: ctx.signal, redirect: 'follow' };
  const body = p.body ?? '';
  if (p.method !== 'GET' && body !== '') {
    init.body = body;
    const hasType = Object.keys(headers).some((name) => name.toLowerCase() === 'content-type');
    if (!hasType) headers['content-type'] = /^\s*[[{]/.test(body) ? 'application/json' : 'text/plain; charset=utf-8';
  }
  let response: Response;
  try {
    response = await ctx.fetch(url, init);
  } catch (err) {
    if (ctx.signal.aborted) throw new KilnError('TIMEOUT', `The request to ${ctx.redact(url)} did not finish in time.`);
    throw new KilnError('STEP_FAILED', `Could not reach ${ctx.redact(url)}: ${(err as Error).message}`);
  }
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (declared > MAX_RESPONSE_BYTES) throw new KilnError('STEP_FAILED', `The response is larger than ${MAX_RESPONSE_BYTES / 1024 / 1024} MB.`);
  const text = await response.text();
  if (text.length > MAX_RESPONSE_BYTES) throw new KilnError('STEP_FAILED', `The response is larger than ${MAX_RESPONSE_BYTES / 1024 / 1024} MB.`);
  const responseHeaders: Record<string, string> = {};
  response.headers.forEach((value, name) => {
    responseHeaders[name] = value;
  });
  if (p.fail_on_error_status && response.status >= 400) {
    throw new KilnError('STEP_FAILED', `${ctx.redact(url)} answered with status ${response.status}: ${text.slice(0, 300)}`, { url: ctx.redact(url) });
  }
  let parsed: unknown = text;
  const type = response.headers.get('content-type') ?? '';
  if (p.response === 'json' || (p.response === 'auto' && /[/+]json/i.test(type))) {
    try {
      parsed = text === '' ? null : JSON.parse(text);
    } catch (err) {
      if (p.response === 'json') throw new KilnError('STEP_FAILED', `The response is not JSON: ${(err as Error).message}`);
    }
  }
  return { body: parsed, status: response.status, headers: responseHeaders };
};

export const ioHandlers: IoHandlers = {
  'io.export': exportFile,
  'io.http': http,
  'io.log': (p, ctx) => {
    ctx.log(p.level, toText(p.message));
    return { out: ctx.input };
  },
};
