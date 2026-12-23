import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SelectorRegistry } from '@datakiln/schema';
import { BrowserHost, probe } from '../src/index.ts';
import { edge, node, run, workflow } from './helpers.ts';

const page = (title: string, body: string): Response =>
  new Response(`<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`, { headers: { 'content-type': 'text/html; charset=utf-8' } });

const PAGES: Record<string, () => Response> = {
  '/form': () =>
    page(
      'Form',
      `<input id="q" aria-label="Query"><button id="go" disabled>Go</button><div id="out"></div><div id="count">0</div>
       <div id="editor" contenteditable="true"></div><select id="pick"><option value="a">Alpha</option><option value="b">Beta</option></select>
       <script>
         let n = 0;
         q.addEventListener('input', () => { go.disabled = q.value === ''; });
         go.addEventListener('click', () => { n += 1; out.textContent = 'You asked: ' + q.value; count.textContent = String(n); });
       </script>`,
    ),
  '/results': () => page('Results', `<ul><li class="new-result">first</li><li class="new-result">second</li><li class="new-result"> </li></ul><a id="more" href="/form">More</a>`),
  '/challenge': () => page('Just a moment...', `<form id="challenge-form"><p>Checking your browser before accessing the site.</p></form>`),
  '/copy': () => page('Copy', `<article id="answer"><h2>Answer</h2><p>Copied <em>exactly</em>.</p></article><button id="copy">Copy</button><script>copy.addEventListener('click', () => navigator.clipboard.writeText('# Answer\\n\\nCopied *exactly*.'));</script>`),
  '/stream': () =>
    page(
      'Stream',
      `<div id="answer"></div><div id="busy">working</div><script>
        const words = 'the answer arrives a few words at a time and then stops'.split(' '); let i = 0;
        const t = setInterval(() => { answer.textContent += (i ? ' ' : '') + words[i++]; if (i >= words.length) { clearInterval(t); busy.remove(); } }, 60);
      </script>`,
    ),
  '/remember': () => page('Remember', `<div id="who"></div><script>if (!localStorage.getItem('who')) { localStorage.setItem('who', 'first visit'); who.textContent = 'new'; } else { who.textContent = 'returning'; }</script>`),
  '/shop/form': () => page('Practice shop', `<input class="practice-q"><div class="row">practice row</div>`),
};

let server: ReturnType<typeof Bun.serve>;
let origin = '';
const host = new BrowserHost({ headless: true });

beforeAll(() => {
  server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (req) => PAGES[new URL(req.url).pathname]?.() ?? new Response('not found', { status: 404 }) });
  origin = `http://127.0.0.1:${server.port}`;
});
afterAll(async () => {
  await host.close();
  await server.stop(true);
});

const registry = (): SelectorRegistry => ({
  schema: 'datakiln.selectors/v1',
  version: 7,
  sites: {
    demo: {
      name: 'Demo',
      base_url: origin,
      keys: {
        query: { description: 'Query field', candidates: ['#q'] },
        result_rows: { description: 'Result rows', candidates: ['.old-result', '.new-result'] },
        nothing: { description: 'Never present', candidates: ['.ghost-a', '.ghost-b'] },
      },
    },
    shop: { name: 'Shop', base_url: 'https://shop.example', keys: { search: { description: 'Search', candidates: ['#real-search'] }, rows: { description: 'Rows', candidates: ['.real-row'] } } },
  },
  profiles: { practice: { name: 'Practice', sites: { shop: { base_url: '{origin}/shop', keys: { search: ['.practice-q'], rows: ['.row'] } } } } },
});

const go = (path: string) => node('open', 'page.goto', { url: `${origin}${path}` });
const opts = () => ({ selectors: registry(), host, origin });

describe('page primitives on a live page', () => {
  test('SPEC-031: one page serves every step, so each step sees the state the last one made', async () => {
    const wf = workflow(
      [
        go('/form'),
        node('type', 'page.fill', { target: '@demo.query', value: 'kilns' }),
        node('ready', 'page.wait_for', { target: '#go', state: 'enabled' }),
        node('press', 'page.click', { target: '#go' }),
        node('again', 'page.click', { target: '#go' }),
        node('read', 'page.extract', { target: '#out' }),
        node('clicks', 'page.extract', { target: '#count' }),
        node('pick', 'page.select', { target: '#pick', option: 'Beta' }),
        node('edit', 'page.fill', { target: '#editor', value: 'rich text' }),
        node('more', 'page.fill', { target: '#editor', value: ' and more', mode: 'append' }),
        node('edited', 'page.extract', { target: '#editor' }),
        node('check', 'page.assert', { target: '#out', state: 'contains_text', expected: 'kilns' }),
        node('shot', 'page.screenshot', { name: 'form' }),
      ],
      [edge('open.url', 'type'), edge('type.out', 'ready'), edge('ready.out', 'press'), edge('press.out', 'again'), edge('again.out', 'read'), edge('read', 'clicks'), edge('clicks', 'pick'), edge('pick.out', 'edit'), edge('edit.out', 'more'), edge('more.out', 'edited'), edge('edited', 'check'), edge('check.out', 'shot')],
    );
    const ran = await run(wf, opts());
    expect(ran.result.error).toBeUndefined();
    expect(ran.result.outputs.open).toMatchObject({ title: 'Form', status: 200 });
    expect(ran.result.outputs.read?.value).toBe('You asked: kilns');
    expect(ran.result.outputs.clicks?.value).toBe('2');
    expect(ran.result.outputs.pick?.selected).toBe('b');
    expect(ran.result.outputs.edited?.value).toBe('rich text and more');
    expect(ran.result.artifacts.map((a) => [a.name, a.kind])).toEqual([['form.png', 'image']]);
    const resolved = ran.of('selector.resolved').find((e) => e.step === 'type');
    expect(resolved).toMatchObject({ key: 'demo.query', candidate: '#q', index: 0, fallback: false, matches: 1 });
  }, 30_000);

  test('SPEC-051: when the first alternative matches nothing the next one is used and the fallback is recorded', async () => {
    const wf = workflow([go('/results'), node('rows', 'page.extract', { target: '@demo.result_rows', all: true }), node('link', 'page.extract', { target: '#more', what: 'attribute', attribute: 'href' })], [edge('open.url', 'rows'), edge('rows', 'link')]);
    const ran = await run(wf, opts());
    expect(ran.result.error).toBeUndefined();
    expect(ran.result.outputs.rows).toEqual({ value: 'first\nsecond', items: ['first', 'second'], count: 2 });
    expect(ran.result.outputs.link?.value).toBe(`${origin}/form`);
    expect(ran.of('selector.resolved')[0]).toMatchObject({ key: 'demo.result_rows', candidate: '.new-result', index: 1, fallback: true, matches: 3, tried: ['.old-result'] });
  }, 30_000);

  test('SPEC-052: when no alternative matches, the failure names the key, every alternative and the address', async () => {
    const wf = workflow([go('/results'), node('miss', 'page.click', { target: '@demo.nothing' }, { policy: { timeout_ms: 1500 } })], [edge('open.url', 'miss')]);
    const ran = await run(wf, opts());
    expect(ran.result.status).toBe('failed');
    expect(ran.result.error).toMatchObject({ code: 'SELECTOR_NOT_FOUND', key: 'demo.nothing', candidates: ['.ghost-a', '.ghost-b'], url: `${origin}/results`, step: 'miss' });
    expect(ran.result.error?.message).toContain('@demo.nothing');
    expect(ran.result.error?.message).toContain('.ghost-a | .ghost-b');
    expect(ran.result.error?.message).toContain(`${origin}/results`);
  }, 30_000);

  test('a wall clock that steps back during a step does not turn a missing element into a timeout', async () => {
    // WSL and NTP both move the wall clock, so time limits are measured on a clock that cannot move.
    const wf = workflow([go('/results'), node('miss', 'page.click', { target: '@demo.nothing' }, { policy: { timeout_ms: 1500 } })], [edge('open.url', 'miss')]);
    const wall = Date.now;
    let move: ReturnType<typeof setTimeout> | undefined;
    try {
      const ran = await run(wf, {
        ...opts(),
        onEvent: (event) => {
          if (event.type === 'step.started' && event.step === 'miss') move = setTimeout(() => (Date.now = () => wall() - 5000), 300);
        },
      });
      expect(ran.result.error?.code).toBe('SELECTOR_NOT_FOUND');
    } finally {
      clearTimeout(move);
      Date.now = wall;
    }
  }, 30_000);

  test('an optional element that is absent does not fail the step', async () => {
    const wf = workflow([go('/results'), node('maybe', 'page.click', { target: '.consent-banner button', optional: true })], [edge('open.url', 'maybe')]);
    const ran = await run(wf, opts());
    expect(ran.result.status).toBe('succeeded');
    expect(ran.result.outputs.maybe?.found).toBe(false);
  }, 30_000);

  test('SPEC-034: a wait that outlasts its limit ends as a timeout that names the element', async () => {
    const wf = workflow([go('/results'), node('wait', 'page.wait_for', { target: '@demo.nothing' }, { policy: { timeout_ms: 500 } })], [edge('open.url', 'wait')]);
    const began = Date.now();
    const ran = await run(wf, opts());
    expect(ran.result.error).toMatchObject({ code: 'TIMEOUT', step: 'wait' });
    expect(ran.result.error?.message).toContain('@demo.nothing');
    expect(ran.of('step.failed')[0]?.duration_ms).toBeLessThan(2000);
    expect(Date.now() - began).toBeLessThan(15_000);
  }, 30_000);

  test('waits for a streamed answer to settle, then copies it through the page', async () => {
    const wf = workflow(
      [go('/stream'), node('gone', 'page.wait_for', { target: '#busy', state: 'hidden' }), node('settled', 'page.wait_for', { target: '#answer', state: 'stable', stable_ms: 300 }), node('read', 'page.extract', { target: '#answer' })],
      [edge('open.url', 'gone'), edge('gone.out', 'settled'), edge('settled.out', 'read')],
    );
    const ran = await run(wf, opts());
    expect(ran.result.error).toBeUndefined();
    expect(ran.result.outputs.read?.value).toBe('the answer arrives a few words at a time and then stops');

    const copy = workflow([go('/copy'), node('copy', 'page.copy', { target: '#copy' }), node('md', 'page.extract', { target: '#answer', what: 'markdown' })], [edge('open.url', 'copy'), edge('copy', 'md')]);
    const copied = await run(copy, opts());
    expect(copied.result.error).toBeUndefined();
    expect(copied.result.outputs.copy).toEqual({ value: '# Answer\n\nCopied *exactly*.', found: true });
    expect(copied.result.outputs.md?.value).toBe('## Answer\n\nCopied *exactly*.');
  }, 30_000);

  test('SPEC-037: an access barrier fails the step as blocked, names its kind, and nothing more is tried', async () => {
    const wf = workflow([go('/challenge'), node('next', 'page.click', { target: '#challenge-form' })], [edge('open.url', 'next')], {});
    const ran = await run(wf, opts());
    expect(ran.result.status).toBe('failed');
    expect(ran.result.error).toMatchObject({ code: 'BLOCKED', barrier: 'challenge', step: 'open', attempts: 1 });
    expect(ran.status('next')).toBe('waiting');
    const retried = await run(workflow([{ ...go('/challenge'), policy: { retries: 3 } }]), opts());
    expect(retried.of('step.retrying')).toHaveLength(0);
  }, 30_000);

  test('SPEC-036: a page step cannot succeed without a live page', async () => {
    const ran = await run(workflow([node('open', 'page.goto', { url: 'http://127.0.0.1:9/' }, { policy: { timeout_ms: 5000 } })]), opts());
    expect(ran.result.status).toBe('failed');
    expect(ran.result.error?.code).toBe('NAVIGATION_FAILED');
    expect(ran.status('open')).toBe('failed');
  }, 30_000);

  test('SPEC-053: another profile resolves addresses and keys differently for the same workflow', async () => {
    const wf = workflow(
      [node('open', 'page.goto', { url: '{{sites.shop.base_url}}/form' }), node('type', 'page.fill', { target: '@shop.search', value: 'x' }), node('rows', 'page.extract', { target: '@shop.rows' })],
      [edge('open.url', 'type'), edge('type.out', 'rows')],
    );
    const ran = await run(wf, { ...opts(), profile: 'practice' });
    expect(ran.result.error).toBeUndefined();
    expect(ran.result.outputs.open?.url).toBe(`${origin}/shop/form`);
    expect(ran.result.outputs.rows?.value).toBe('practice row');
    expect(ran.result.profile).toBe('practice');
    expect(ran.result.selectors_version).toBe(7);
    const literal = workflow([node('open', 'page.goto', { url: 'https://shop.example/form' })]);
    expect((await run(literal, { ...opts(), profile: 'practice' })).result.outputs.open?.url).toBe(`${origin}/shop/form`);
  }, 30_000);

  test('SPEC-041: a named session keeps its state between runs; a fresh one does not', async () => {
    const sessionsDir = await mkdtemp(join(tmpdir(), 'dk-sessions-'));
    const wf = workflow([go('/remember'), node('who', 'page.extract', { target: '#who' })], [edge('open.url', 'who')]);
    const first = await run(wf, { ...opts(), sessionsDir, session: 'keep' });
    const second = await run(wf, { ...opts(), sessionsDir, session: 'keep' });
    const fresh = await run(wf, { ...opts(), sessionsDir });
    expect(first.result.outputs.who?.value).toBe('new');
    expect(second.result.outputs.who?.value).toBe('returning');
    expect(second.result.session).toBe('keep');
    expect(fresh.result.outputs.who?.value).toBe('new');
  }, 60_000);

  test('SPEC-054: probing reports the matches of each alternative', async () => {
    const browser = await host.get();
    const context = await browser.newContext();
    const tab = await context.newPage();
    await tab.goto(`${origin}/results`);
    expect(await probe(tab, ['.old-result', '.new-result', 'li >>> bad('])).toMatchObject([
      { candidate: '.old-result', count: 0, visible: 0 },
      { candidate: '.new-result', count: 3 },
      { candidate: 'li >>> bad(', count: 0 },
    ]);
    await context.close();
  }, 30_000);

  test('SPEC-095: a secret typed into a page does not appear in the record', async () => {
    const wf = workflow([go('/form'), node('type', 'page.fill', { target: '#q', value: '{{secrets.PASS}}' }), node('read', 'page.extract', { target: '#q', what: 'value' })], [edge('open.url', 'type'), edge('type.out', 'read')]);
    const ran = await run(wf, { ...opts(), env: { DATAKILN_SECRET_PASS: 'correct-horse-battery' } });
    expect(ran.result.error).toBeUndefined();
    expect(JSON.stringify([ran.events, ran.result])).not.toContain('correct-horse-battery');
    expect(await readFile(join(ran.runDir, 'steps', 'read.json'), 'utf8')).toContain('[redacted]');
  }, 30_000);
});
