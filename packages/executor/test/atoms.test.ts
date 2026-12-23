import { describe, expect, test } from 'bun:test';
import { practiceAnswer } from '../src/index.ts';
import { edge, node, run, workflow } from './helpers.ts';

/** Run one primitive with an optional incoming value and return its outputs. */
async function one(ref: string, params: Record<string, unknown>, input?: unknown, options: Parameters<typeof run>[1] = {}) {
  const nodes = input === undefined ? [node('it', ref, params)] : [node('src', 'data.value', { value: input }), node('it', ref, params)];
  const ran = await run(workflow(nodes, input === undefined ? [] : [edge('src', 'it')]), options);
  return { ran, out: ran.result.outputs.it ?? {}, error: ran.result.error };
}

describe('data primitives', () => {
  test('regex returns the first match, every match and whether it matched', async () => {
    const { out } = await one('data.regex', { pattern: 'v=([\\w-]{11})', group: 1 }, 'https://x.test/watch?v=dQw4w9WgXcQ&t=1 and v=abcdefghijk');
    expect(out).toEqual({ value: 'dQw4w9WgXcQ', items: ['dQw4w9WgXcQ', 'abcdefghijk'], matched: true });
    expect((await one('data.regex', { pattern: 'zzz' }, 'abc')).out).toEqual({ value: '', items: [], matched: false });
    expect((await one('data.regex', { pattern: '(' }, 'abc')).error?.code).toBe('PARAM_INVALID');
  });

  test('replace works literally and by pattern', async () => {
    expect((await one('data.replace', { find: 'a.c', replace_with: '$1' }, 'a.c abc a.c')).out.value).toBe('$1 abc $1');
    expect((await one('data.replace', { find: '(\\d+)', replace_with: '<$1>', regex: true }, 'a1 b22')).out.value).toBe('a<1> b<22>');
  });

  test('clean tidies transcript text', async () => {
    const raw = '  0:00\n hello    there \n\n\n\n[0:05] hello there\nhello there\n1:02:03 the   end  ';
    const { out } = await one('data.clean', { strip_timestamps: true, dedupe_lines: true }, raw);
    expect(out.value).toBe('hello there\n\nthe end');
    expect((await one('data.clean', { strip_html: true }, '<p>One <b>two</b></p><p>three</p>')).out.value).toBe('One two\n\nthree');
    expect((await one('data.clean', { max_chars: 5 }, 'abcdefghij')).out.value).toBe('abcde');
  });

  test('split and join are inverses with a typed separator', async () => {
    expect((await one('data.split', { separator: ',' }, 'a, b,,c')).out).toEqual({ items: ['a', 'b', 'c'], count: 3 });
    expect((await one('data.split', { separator: '\\n', limit: 2 }, 'a\nb\nc')).out.items).toEqual(['a', 'b']);
    expect((await one('data.join', { separator: ' | ' }, ['a', 'b'])).out.value).toBe('a | b');
    expect((await one('data.join', { separator: '\\n', item_template: '{{index + 1}}. {{item | upper}}' }, ['a', 'b'])).out.value).toBe('1. A\n2. B');
  });

  test('parse_json reads JSON wrapped in prose or a fence', async () => {
    expect((await one('data.parse_json', {}, 'Sure! ```json\n{"a": [1, 2]}\n``` done')).out.value).toEqual({ a: [1, 2] });
    expect((await one('data.parse_json', {}, 'The list is ["x", "y"] as asked.')).out.value).toEqual(['x', 'y']);
    expect((await one('data.parse_json', { lenient: false }, 'nope {"a":1}')).error?.code).toBe('STEP_FAILED');
  });

  test('filter, to_text, eval and merge', async () => {
    expect((await one('data.filter', { where: 'item.length > 2 && index > 0', limit: 1 }, ['aaa', 'bb', 'ccc', 'ddd'])).out).toEqual({ items: ['ccc'], count: 1 });
    expect((await one('data.to_text', { format: 'lines' }, ['a', 1, true])).out.value).toBe('a\n1\ntrue');
    expect((await one('data.to_text', { format: 'json' }, { a: 1 })).out.value).toBe('{\n  "a": 1\n}');
    expect((await one('data.eval', { expression: 'input.slice(1, 3).join("-")' }, ['a', 'b', 'c'])).out.value).toBe('b-c');
    const wf = workflow(
      [node('a', 'data.value', { value: ['x'] }), node('b', 'data.value', { value: 'y' }), node('list', 'data.merge', { mode: 'list' }), node('obj', 'data.merge', { mode: 'object' })],
      [edge('a', 'list'), edge('b', 'list'), edge('a', 'obj'), edge('b', 'obj')],
    );
    const ran = await run(wf);
    expect(ran.result.outputs.list?.value).toEqual(['x', 'y']);
    expect(ran.result.outputs.obj?.value).toEqual({ a: ['x'], b: 'y' });
  });

  test('html_to_markdown keeps structure', async () => {
    const html = '<h2>Title</h2><p>Some <strong>bold</strong> and <a href="https://e.test/x">a link</a>.</p><ul><li>one</li><li>two</li></ul>';
    expect((await one('data.html_to_markdown', {}, html)).out.value).toBe('## Title\n\nSome **bold** and [a link](https://e.test/x).\n\n- one\n- two');
  });
});

describe('ai.generate', () => {
  test('the practice provider answers deterministically and can return JSON', async () => {
    const prompt = 'Summarise the transcript.\n\nKilns fire ceramics at high temperature. Glazes melt in kilns and seal ceramics. Temperature control decides how glazes behave.';
    const first = await one('ai.generate', { provider: 'practice', prompt });
    const again = await one('ai.generate', { provider: 'practice', prompt });
    expect(first.out.text).toBe(again.out.text);
    expect(first.out.text).toContain('## Follow-up questions');
    expect(first.out.usage).toMatchObject({ provider: 'practice' });
    const asJson = await one('ai.generate', { provider: 'practice', prompt, json: true });
    expect((asJson.out.json as { questions: string[] }).questions).toHaveLength(3);
    expect(practiceAnswer(prompt).text).toBe(first.out.text as string);
  });

  test('a provider without a key fails with a provider error and a hint, and makes no request', async () => {
    let called = false;
    const fake = (async () => { called = true; return new Response('{}'); }) as unknown as typeof fetch;
    const { error } = await one('ai.generate', { provider: 'gemini', prompt: 'hi' }, undefined, { fetch: fake });
    expect(error).toMatchObject({ code: 'PROVIDER_ERROR' });
    expect(error?.hint).toContain('GEMINI_API_KEY');
    expect(called).toBe(false);
  });

  test('gemini sends the key in a header and reads the answer', async () => {
    const seen: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      seen.push({ url, headers: new Headers(init.headers), body: JSON.parse(String(init.body)) as Record<string, unknown> });
      return Response.json({ candidates: [{ content: { parts: [{ text: '{"ok": true}' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 4 } });
    }) as unknown as typeof fetch;
    const { out, ran } = await one('ai.generate', { provider: 'gemini', prompt: 'hi', system: 'be brief', json: true, temperature: 0.2 }, undefined, { fetch: fake, env: { GEMINI_API_KEY: 'EXAMPLE_FAKE_API_KEY' } });
    expect(out.json).toEqual({ ok: true });
    expect(out.usage).toMatchObject({ provider: 'gemini', input_tokens: 3, output_tokens: 4 });
    expect(seen[0]?.url).toContain(':generateContent');
    expect(seen[0]?.url).not.toContain('EXAMPLE_FAKE_API_KEY');
    expect(seen[0]?.headers.get('x-goog-api-key')).toBe('EXAMPLE_FAKE_API_KEY');
    expect(seen[0]?.body.generationConfig).toMatchObject({ temperature: 0.2, responseMimeType: 'application/json' });
    expect(JSON.stringify(ran.events)).not.toContain('EXAMPLE_FAKE_API_KEY');
  });

  test('openai_compatible posts chat completions to the configured service', async () => {
    const seen: { url: string; auth: string | null; body: Record<string, unknown> }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      seen.push({ url, auth: new Headers(init.headers).get('authorization'), body: JSON.parse(String(init.body)) as Record<string, unknown> });
      return Response.json({ model: 'local-1', choices: [{ message: { content: 'pong' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
    }) as unknown as typeof fetch;
    const { out } = await one('ai.generate', { provider: 'openai_compatible', prompt: 'ping', model: 'local-1', base_url: 'http://localhost:11434/v1/' }, undefined, { fetch: fake });
    expect(out.text).toBe('pong');
    expect(seen[0]).toMatchObject({ url: 'http://localhost:11434/v1/chat/completions', auth: null });
    expect((await one('ai.generate', { provider: 'openai_compatible', prompt: 'ping' }, undefined, { fetch: fake })).error?.code).toBe('PARAM_INVALID');
  });

  test('anthropic goes through the official client and reads the streamed answer', async () => {
    const seen: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
    const sse = (events: Record<string, unknown>[]): string => events.map((e) => `event: ${String(e.type)}\ndata: ${JSON.stringify(e)}\n\n`).join('');
    const fake = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      seen.push({ url, headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      const body = sse([
        { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 12, output_tokens: 0 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hello from ' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Claude' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } },
        { type: 'message_stop' },
      ]);
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
    }) as unknown as typeof fetch;
    const { out, error, ran } = await one('ai.generate', { provider: 'anthropic', prompt: 'hi', system: 'be brief', temperature: 0.5 }, undefined, { fetch: fake, env: { ANTHROPIC_API_KEY: 'sk-ant-test-0001' } });
    expect(error).toBeUndefined();
    expect(out.text).toBe('Hello from Claude');
    expect(out.usage).toMatchObject({ provider: 'anthropic', model: 'claude-opus-5-5', input_tokens: 12, output_tokens: 5, stop_reason: 'end_turn' });
    expect(seen[0]?.url).toContain('/v1/messages');
    expect(`${seen[0]?.headers.get('x-api-key') ?? ''} ${seen[0]?.headers.get('authorization') ?? ''}`).toContain('sk-ant-test-0001');
    expect(seen[0]?.body).toMatchObject({ model: 'claude-opus-5-5', system: 'be brief', stream: true, fallbacks: 'default' });
    expect(seen[0]?.body).not.toHaveProperty('temperature');
    expect(JSON.stringify(ran.events)).not.toContain('sk-ant-test-0001');
  });
});

describe('io.http', () => {
  test('sends the request and parses a JSON answer; an error status fails the step', async () => {
    const fake = (async (url: string, init: RequestInit) => {
      if (url.endsWith('/missing')) return new Response('gone', { status: 404 });
      return Response.json({ echo: JSON.parse(String(init.body)), method: init.method, type: new Headers(init.headers).get('content-type') });
    }) as unknown as typeof fetch;
    const ok = await one('io.http', { method: 'POST', url: 'https://api.test/echo', body: '{"a":1}', headers: { 'X-Token': '{{secrets.T}}' } }, undefined, { fetch: fake, env: { DATAKILN_SECRET_T: 'hush-hush-1' } });
    expect(ok.out).toMatchObject({ status: 200, body: { echo: { a: 1 }, method: 'POST', type: 'application/json' } });
    expect(JSON.stringify(ok.ran.events)).not.toContain('hush-hush-1');
    const bad = await one('io.http', { url: 'https://api.test/missing' }, undefined, { fetch: fake });
    expect(bad.error?.code).toBe('STEP_FAILED');
    const tolerated = await one('io.http', { url: 'https://api.test/missing', fail_on_error_status: false }, undefined, { fetch: fake });
    expect(tolerated.out).toMatchObject({ status: 404, body: 'gone' });
  });
});
