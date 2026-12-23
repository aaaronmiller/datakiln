/** SPEC-080 to SPEC-089: what the workbench itself must do, checked in a real browser against the built app. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { ATOMS, type AtomSpec, type Molecule, type RunRecord, type Workflow, createWorkflow } from '@datakiln/schema';
import type { Page } from 'playwright';
import { type Workbench, openWorkbench } from './support.ts';

let bench: Workbench;
let page: Page;
let origin: string;

async function post<T>(path: string, body: unknown, method = 'POST'): Promise<T> {
  const response = await fetch(`${origin}/api/v1${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}: ${await response.text()}`);
  return (await response.json()) as T;
}

async function runToEnd(request: unknown): Promise<RunRecord> {
  const { run } = await post<{ run: RunRecord }>('/runs', request);
  return bench.service.runs.wait(run.id);
}

async function newWorkflow(): Promise<string> {
  await page.goto(`${origin}/workflows`);
  await page.locator('[data-new-workflow]').first().click();
  await page.waitForURL(/\/workflows\/[^/]+$/);
  await page.locator('#wf-name').waitFor();
  return decodeURIComponent(new URL(page.url()).pathname.split('/').at(-1)!);
}

async function deselect(): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Escape');
}

const nodeIds = (): Promise<string[]> => page.locator('[data-node]').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-node') ?? ''));
const edgeCount = (): Promise<number> => page.locator('g.wire[data-edge]').count();

/** Press Tab until the focused element matches, as a keyboard user would. */
async function tabTo(selector: string, limit = 400): Promise<void> {
  for (let i = 0; i < limit; i++) {
    if (await page.evaluate((s) => document.activeElement?.matches(s) ?? false, selector)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached ${selector}`);
}

beforeAll(async () => {
  bench = await openWorkbench({ dialogs: 'dismiss' });
  page = bench.page;
  origin = bench.service.origin;
});

afterAll(async () => {
  await bench?.dispose();
});

describe('the assembler', () => {
  test('SPEC-080: add from the catalogue, connect, see issues, remove an edge and a node, all on one screen', async () => {
    await newWorkflow();
    const address = page.url();
    await page.locator('[data-add="atom:page.goto"]').click();
    await deselect();
    await page.locator('[data-add="molecule:youtube-open-transcript"]').click();
    await deselect();
    const [first, second] = await nodeIds();
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(await edgeCount()).toBe(0);

    // Both steps lack a required value, and the issue count says so without a save or a reload.
    await expect(page.locator('#drawer-tab-issues').textContent()).resolves.toMatch(/[1-9]/);

    // Connect by dragging from an output port of the first step onto the second.
    const port = (await page.locator(`[data-node="${first}"] [data-port]`).first().boundingBox())!;
    const target = (await page.locator(`[data-node="${second}"] button.body`).boundingBox())!;
    await page.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 8 });
    await page.mouse.up();
    expect(await edgeCount()).toBe(1);

    // Remove the edge, then a node.
    // A wire turns corners to reach the next row, so click a point that lies on it.
    const on = await page.locator('g.wire[data-edge] .wire-hit').first().evaluate((path) => {
      const line = path as SVGPathElement;
      const point = line.getPointAtLength(line.getTotalLength() / 2).matrixTransform(line.getScreenCTM()!);
      return { x: point.x, y: point.y };
    });
    await page.mouse.click(on.x, on.y);
    await page.keyboard.press('Delete');
    expect(await edgeCount()).toBe(0);
    await page.locator(`[data-node="${second}"] button.body`).click();
    await page.keyboard.press('Delete');
    expect(await nodeIds()).toEqual([first!]);
    expect(page.url()).toBe(address);
  }, 60_000);

  test('SPEC-081: the inspector shows exactly the controls the registry declares, each with a label', async () => {
    await newWorkflow();
    const atoms = Object.values(ATOMS) as AtomSpec[];
    expect(atoms.length).toBeGreaterThanOrEqual(30);
    for (const atom of atoms) {
      await deselect();
      await page.locator(`[data-add="atom:${atom.id}"]`).click();
      const inspector = page.locator('[data-inspect]');
      await inspector.waitFor();
      const shown = await inspector.locator('[data-param]').evaluateAll((controls) =>
        controls.map((c) => ({ name: c.getAttribute('data-param') ?? '', label: (c.querySelector('label, legend, .field-label')?.textContent ?? '').trim() })).filter((c) => !c.name.includes('.')),
      );
      expect({ atom: atom.id, params: shown.map((c) => c.name).sort() }).toEqual({ atom: atom.id, params: Object.keys(atom.params).sort() });
      for (const control of shown) expect({ atom: atom.id, param: control.name, labelled: control.label.length > 0 }).toEqual({ atom: atom.id, param: control.name, labelled: true });
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.keyboard.press('Delete');
    }
    // A molecule node shows one control per parameter the molecule declares.
    const { molecule } = await bench.api<{ molecule: Molecule }>('/molecules/youtube-open-transcript');
    await deselect();
    await page.locator('[data-add="molecule:youtube-open-transcript"]').click();
    const names = await page.locator('[data-inspect] [data-param]').evaluateAll((controls) => controls.map((c) => c.getAttribute('data-param')));
    expect(names.sort()).toEqual(molecule.params.map((p) => p.name).sort());
  }, 180_000);

  test('SPEC-084: a workflow is built, configured, reordered, saved and offered for running with the keyboard alone', async () => {
    const id = await newWorkflow();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

    // Add a step from the catalogue search, then configure it: reach its parameter by tabbing and type.
    await page.keyboard.press('/');
    await page.keyboard.type('value');
    await page.keyboard.press('Enter');
    await tabTo('[data-inspect] [data-param] textarea, [data-inspect] [data-param] input');
    await page.keyboard.type('typed with the keyboard');

    // Two more steps. Each is wired to the step selected before it, so the three form a chain.
    await tabTo('button');
    await page.keyboard.press('/');
    await page.keyboard.type('tidy text');
    await page.keyboard.press('Enter');
    await page.keyboard.type('template');
    await page.keyboard.press('Enter');
    await tabTo('[data-inspect] [data-param] textarea, [data-inspect] [data-param] input');
    await page.keyboard.type('Result: {{input}}');
    expect((await nodeIds()).length).toBe(3);
    expect(await edgeCount()).toBe(2);

    // The ordered outline is the alternative to the canvas. Reach its switch and a row by tabbing.
    await tabTo('[data-view="script"]', 600);
    await page.keyboard.press('Enter');
    await tabTo('[data-row] button.row');
    const rows = (): Promise<(string | null)[]> => page.locator('[data-row]').evaluateAll((list) => list.map((r) => r.getAttribute('data-row')));
    const before = await rows();
    expect(before.length).toBe(3);
    // Select with the arrows, reorder with Alt and the arrows.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    expect(await page.locator('[data-row] button.row[aria-pressed="true"]').count()).toBe(1);
    await page.keyboard.press('Alt+ArrowUp');
    expect(await rows()).toEqual([before[0]!, before[2]!, before[1]!]);

    // Save and ask to run.
    await page.keyboard.press('Control+s');
    await page.locator('.saved[data-dirty="false"]').waitFor();
    const { workflow, issues } = await bench.api<{ workflow: Workflow; issues: { severity: string }[] }>(`/workflows/${id}`);
    expect(workflow.nodes.length).toBe(3);
    expect(JSON.stringify(workflow.nodes)).toContain('typed with the keyboard');
    expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
    await page.keyboard.press('Control+Enter');
    await page.locator('[data-run-start]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('[data-run-start]').waitFor({ state: 'hidden' });

    // Remove the focused step.
    await tabTo('[data-row] button.row');
    await page.keyboard.press('Delete');
    expect(await page.locator('[data-row]').count()).toBe(2);
  }, 90_000);

  test('SPEC-089: with fifty steps open, a selection and a move show within 100 milliseconds', async () => {
    const doc = createWorkflow('fifty-steps', 'Fifty steps');
    for (let i = 0; i < 50; i++) {
      doc.nodes.push({ id: `s${i}`, kind: 'atom', ref: 'data.template', version: 1, params: { template: `step ${i} {{input}}` }, position: { x: 80 + (i % 10) * 300, y: 80 + Math.floor(i / 10) * 140 } });
      if (i > 0) doc.edges.push({ id: `e${i}`, from: { node: `s${i - 1}`, port: 'value' }, to: { node: `s${i}`, port: 'in' } });
    }
    await post('/workflows', doc);
    await page.goto(`${origin}/workflows/fifty-steps`);
    // The workbench remembers the last view; this measurement is about the canvas.
    await page.locator('[data-view="canvas"]').click();
    await page.locator('[data-node="s49"]').waitFor({ state: 'attached' });
    expect(await page.locator('[data-node]').count()).toBe(50);

    const measure = () => page.evaluate(async () => {
      const untilChange = (target: Node, act: () => void): Promise<number> =>
        new Promise((resolve) => {
          const started = performance.now();
          const observer = new MutationObserver(() => {
            observer.disconnect();
            requestAnimationFrame(() => resolve(performance.now() - started));
          });
          observer.observe(target, { subtree: true, attributes: true, childList: true });
          act();
        });
      const surface = document.querySelector('[data-node]')!.parentElement!;
      const select: number[] = [];
      const move: number[] = [];
      for (let i = 0; i < 6; i++) {
        select.push(await untilChange(surface, () => window.dispatchEvent(new KeyboardEvent('keydown', { key: ']', bubbles: true }))));
        const body = document.querySelector<HTMLElement>('[data-node] button.body[aria-pressed="true"]')!;
        move.push(await untilChange(surface, () => body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))));
      }
      return { select, move };
    });
    // Wrapped, the arrow keys walk from step to step. Placed by hand, they move the step itself.
    const wrapping = page.getByRole('button', { name: 'Wrap steps to the window' });
    const wrapped = await measure();
    await wrapping.click();
    const placed = await measure();
    await wrapping.click();
    for (const timings of [wrapped, placed]) {
      expect(Math.max(...timings.select)).toBeLessThan(100);
      expect(Math.max(...timings.move)).toBeLessThan(100);
    }
  }, 60_000);

  test('a step the browser brings into view pans the canvas, leaving the canvas tools where they are', async () => {
    await page.goto(`${origin}/workflows/transcript-to-research`);
    await page.locator('[data-view="canvas"]').click();
    const first = page.locator('[data-node]').first();
    await first.waitFor();
    const canvas = page.locator('.canvas');
    const box = await canvas.boundingBox();
    if (!box) throw new Error('The canvas is not on screen.');
    // Push every step far off to the right, then bring one back the way focus or a search would.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(-4000, -1500);
    await page.waitForFunction(() => { const n = document.querySelector('[data-node]'); const c = document.querySelector('.canvas'); return !!n && !!c && n.getBoundingClientRect().left > c.getBoundingClientRect().right; });
    await first.evaluate((node) => node.scrollIntoView({ block: 'center', inline: 'center' }));
    await page.waitForFunction(() => { const c = document.querySelector('.canvas'); return !!c && c.scrollLeft === 0 && c.scrollTop === 0; });
    const after = await page.evaluate(() => {
      const c = document.querySelector('.canvas')!.getBoundingClientRect();
      const n = document.querySelector('[data-node]')!.getBoundingClientRect();
      const t = document.querySelector('.canvas .tools')!.getBoundingClientRect();
      return { nodeInside: n.left >= c.left && n.right <= c.right && n.top >= c.top && n.bottom <= c.bottom, toolsInside: t.left >= c.left && t.right <= c.right && t.bottom <= c.bottom };
    });
    expect(after).toEqual({ nodeInside: true, toolsInside: true });
  }, 60_000);
});

describe('runs, overview and navigation', () => {
  let failed: RunRecord;

  test('SPEC-085: a run that fails on an unmatched key shows the key, what was tried and a way to repair it', async () => {
    const doc = createWorkflow('unmatched-key', 'Unmatched key');
    doc.nodes.push(
      { id: 'open', kind: 'atom', ref: 'page.goto', version: 1, params: { url: `${origin}/practice` }, position: { x: 80, y: 80 } },
      { id: 'press', kind: 'atom', ref: 'page.click', version: 1, params: { target: '@youtube.show_transcript' }, policy: { timeout_ms: 1500 }, position: { x: 380, y: 80 } },
    );
    doc.edges.push({ id: 'e1', from: { node: 'open', port: 'url' }, to: { node: 'press', port: 'in' } });
    await post('/workflows', doc);
    failed = await runToEnd({ workflow_id: 'unmatched-key', inputs: {}, profile: 'practice', session: '' });
    expect(failed.status).toBe('failed');
    expect(failed.error?.code).toBe('SELECTOR_NOT_FOUND');

    await page.goto(`${origin}/runs/${failed.id}`);
    const repair = page.locator('a.repair');
    await repair.waitFor();
    const text = await page.locator('main').innerText();
    expect(text).toContain('youtube.show_transcript');
    const { registry } = await bench.api<{ registry: { sites: Record<string, { keys: Record<string, { candidates: string[] }> }> } }>('/selectors');
    const tried = registry.sites.youtube!.keys.show_transcript!.candidates;
    for (const candidate of tried) expect(text).toContain(candidate);

    await repair.click();
    await page.waitForURL(/\/selectors\?key=/);
    await page.locator('[data-key="youtube.show_transcript"][aria-pressed="true"]').waitFor();
  }, 90_000);

  test('SPEC-063: a run shows its files, renders a Markdown document with its metadata set apart, and downloads the file', async () => {
    const run = await runToEnd({ workflow_id: 'youtube-transcript-analysis', inputs: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', provider: 'practice' }, profile: 'practice' });
    expect(run.status).toBe('succeeded');
    const documents = run.artifacts.filter((a) => a.name.endsWith('.md'));
    expect(documents.length).toBe(2);

    await page.goto(`${origin}/runs/${run.id}`);
    const main = page.locator('main');
    for (const document of documents) await main.getByText(document.name.split('/').at(-1)!, { exact: true }).first().waitFor();

    // The document is rendered: its headings are headings, not pound signs.
    const prose = page.locator('.prose');
    await prose.waitFor();
    expect(await prose.locator('h2').allTextContents()).toEqual(expect.arrayContaining(['Summary', 'Key points', 'Follow-up questions']));
    expect(await prose.innerText()).not.toContain('## ');
    // Its metadata block is shown as named fields beside the body, not as raw text.
    const meta = page.locator('dl.meta');
    const fields = await meta.locator('dt').allTextContents();
    expect(fields).toEqual(expect.arrayContaining(['title', 'run_id', 'workflow_id', 'workflow_revision', 'selector_profile', 'source_url']));
    expect(await meta.innerText()).toContain(run.id);
    expect(await prose.innerText()).not.toContain('run_id');

    // The download hands over the file exactly as it was written.
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('article.reader').getByRole('link', { name: 'Download' }).click()]);
    expect(download.suggestedFilename()).toMatch(/\.md$/);
    const stream = await download.createReadStream();
    let saved = '';
    for await (const chunk of stream) saved += chunk.toString();
    expect(saved.startsWith('---\n')).toBe(true);
    expect(saved).toContain(`run_id: "${run.id}"`);
    expect(saved).toContain('## Summary');
  }, 90_000);

  test('SPEC-086: the overview shows stored workflows, recent runs with their states, and the queue', async () => {
    const done = await runToEnd({ workflow_id: 'youtube-transcript-analysis', inputs: { url: 'https://www.youtube.com/watch?v=kiln0000001', provider: 'practice' }, profile: 'practice', session: '' });
    expect(done.status).toBe('succeeded');
    await page.goto(`${origin}/`);
    // The headings are on screen before the lists arrive, so wait for a list entry, not a heading.
    await page.locator('section[aria-labelledby="recent-title"] ul.cards li').first().waitFor();
    const text = (await page.locator('main').innerText()).toLowerCase();
    const stored = await bench.api<{ name: string }[]>('/workflows');
    expect(stored.some((w) => text.includes(w.name.toLowerCase()))).toBe(true);
    expect(text).toContain('video transcript analysis');
    expect(text).toContain('succeeded');
    expect(text).toContain('failed');
    expect(text).toMatch(/idle|running|queued/);
  }, 90_000);

  test('SPEC-088: the command shortcut opens a searchable list that navigates and acts', async () => {
    await page.goto(`${origin}/`);
    await page.getByText('Recently edited').waitFor();
    const box = page.getByPlaceholder('Search screens, workflows and actions');
    // Enter takes the first entry. An operator presses it on an entry they can see, and the stored
    // workflows reach the list a moment after it opens, so the entry is awaited before the key.
    const choose = async (words: string, first: RegExp): Promise<void> => {
      await page.keyboard.press('Control+k');
      await box.waitFor();
      await box.fill(words);
      await page.locator('#palette-0').filter({ hasText: first }).waitFor();
      await page.keyboard.press('Enter');
    };
    await choose('selector', /Selectors/);
    await page.waitForURL(/\/selectors$/);

    await choose('deep research report', /deep research report/i);
    await page.waitForURL(/\/workflows\/gemini-deep-research$/);

    const before = (await bench.api<unknown[]>('/workflows')).length;
    await choose('new workflow', /New workflow/);
    await page.waitForURL(/\/workflows\/untitled-workflow/);
    expect((await bench.api<unknown[]>('/workflows')).length).toBe(before + 1);
  }, 60_000);

  test('a command list reopened before its last close is reported stays open', async () => {
    await page.goto(`${origin}/`);
    await page.getByText('Recently edited').waitFor();
    // The browser reports a closed dialog a frame later, and on a busy machine a key press can come first.
    const open = await page.evaluate(async () => {
      const toggle = async (): Promise<void> => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
        await new Promise<void>((resolve) => queueMicrotask(resolve));
      };
      const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await toggle();
      await frames();
      await toggle();
      await toggle();
      await frames();
      return document.querySelector<HTMLDialogElement>('dialog[aria-label="Command list"]')!.open;
    });
    expect(open).toBe(true);
  }, 60_000);

  test('a new molecule takes a free identifier even before this page has read the stored molecules', async () => {
    const create = async (): Promise<{ status: number; id: string }> => {
      const [reply] = await Promise.all([
        page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/molecules'),
        page.locator('[data-new-molecule]').first().click(),
      ]);
      const body = (await reply.json().catch(() => ({}))) as { molecule?: { id: string } };
      return { status: reply.status(), id: body.molecule?.id ?? '' };
    };
    const made: string[] = [];
    // The list this page keeps of the stored molecules is held back, as a slow service would hold it.
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const ownList = (url: URL): boolean => url.pathname === '/api/v1/molecules' && url.searchParams.has('full');
    try {
      await page.goto(`${origin}/library`);
      const first = await create();
      made.push(first.id);
      expect(first.status).toBeLessThan(300);
      await page.waitForURL((url) => url.pathname.endsWith(`/library/molecules/${first.id}`));

      await page.route(ownList, async (route) => {
        await held;
        await route.continue().catch(() => undefined);
      });
      await page.goto(`${origin}/library`);
      const second = await create();
      made.push(second.id);
      expect(second.status).toBe(first.status);
      expect(second.id).not.toBe(first.id);
      release();
      await page.waitForURL((url) => url.pathname.endsWith(`/library/molecules/${second.id}`));
    } finally {
      release();
      await page.unroute(ownList);
      for (const id of made.filter(Boolean)) await fetch(`${origin}/api/v1/molecules/${encodeURIComponent(id)}`, { method: 'DELETE' });
    }
  }, 60_000);

  test('SPEC-082: every button and link changes what is shown, navigates or calls the service', async () => {
    const screens = ['/', '/workflows', '/workflows/youtube-transcript-analysis', '/library', '/library/molecules/youtube-open-transcript', '/runs', `/runs/${failed.id}`, '/selectors', '/settings'];
    const dead: string[] = [];
    let tried = 0;
    let requests = 0;
    let native = 0;
    page.on('request', () => requests++);
    const nativeEvent = (): void => void native++;
    page.on('filechooser', nativeEvent);
    page.on('download', nativeEvent);
    page.on('popup', nativeEvent);
    page.on('dialog', nativeEvent);
    // Choices the workbench remembers (the view, the theme) would change what the next load shows.
    await page.addInitScript(() => {
      try {
        localStorage.clear();
      } catch {
        // Storage is a convenience only.
      }
    });
    // Long families of identical controls are sampled: the first three of each. A control that shows
    // itself as the current choice (the open tab, the active filter, the selected item) is left out:
    // choosing the current choice again rightly changes nothing.
    const controls = 'button:visible, a[href]:visible, [role="switch"]:visible, summary:visible';
    const open = async (screen: string, expected?: number): Promise<void> => {
      await page.goto(`${origin}${screen}`);
      if (expected === undefined) await page.waitForLoadState('networkidle');
      else await page.waitForFunction(([selector, count]) => document.querySelectorAll(selector as string).length >= (count as number), ['button, a[href], [role="switch"], summary', expected] as const, { timeout: 4000 }).catch(() => undefined);
    };
    for (const screen of screens) {
      await open(screen);
      const signatures = await page.locator(controls).evaluateAll((elements) => {
        const seen = new Map<string, number>();
        return elements.map((el, index) => {
          const family = el.hasAttribute('data-add') ? 'data-add' : el.hasAttribute('data-atom') ? 'data-atom' : el.hasAttribute('data-key') ? 'data-key' : '';
          const count = family ? (seen.get(family) ?? 0) + 1 : 0;
          if (family) seen.set(family, count);
          const disabled = (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true';
          const current = el.getAttribute('role') !== 'switch' && (el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-selected') === 'true' || el.hasAttribute('aria-current'));
          return { index, skip: disabled || current || count > 3, name: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 60) || el.outerHTML.slice(0, 80) };
        });
      });
      const total = await page.locator('button, a[href], [role="switch"], summary').count();
      let fresh = true;
      for (const control of signatures) {
        if (control.skip) continue;
        if (!fresh) await open(screen, total);
        const element = page.locator(controls).nth(control.index);
        // An earlier click may have changed what is stored (a duplicated workflow moves the list), so the
        // control is judged as it is now.
        const usable = await element
          .evaluate((el) => {
            const disabled = (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true';
            const current = el.getAttribute('role') !== 'switch' && (el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-selected') === 'true' || el.hasAttribute('aria-current'));
            return !disabled && !current;
          }, undefined, { timeout: 2000 })
          .catch(() => false);
        if (!usable || !(await element.isVisible().catch(() => false))) {
          fresh = true;
          continue;
        }
        await page.evaluate(() => {
          const w = window as unknown as { __mutations: number; __observer?: MutationObserver };
          w.__observer?.disconnect();
          w.__mutations = 0;
          w.__observer = new MutationObserver((records) => (w.__mutations += records.length));
          w.__observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
        });
        const address = page.url();
        const requestsBefore = requests;
        const nativeBefore = native;
        tried++;
        // A control that the pointer cannot reach (the skip link shows only on focus) is activated from the keyboard.
        await element.click({ timeout: 2500, noWaitAfter: true }).catch(async () => {
          await element.focus().catch(() => undefined);
          await page.keyboard.press('Enter');
        });
        // A control is dead only if nothing at all has happened a second and a half later.
        let effect = false;
        for (let waited = 0; waited < 1500 && !effect; waited += 50) {
          await page.waitForTimeout(50);
          const mutations = await page.evaluate(() => (window as unknown as { __mutations: number }).__mutations).catch(() => 1);
          effect = page.url() !== address || requests > requestsBefore || native > nativeBefore || mutations > 0;
        }
        if (!effect) dead.push(`${screen} :: ${control.name}`);
        // Anything that changed the screen is undone by loading it again before the next control.
        fresh = false;
      }
    }
    expect(dead).toEqual([]);
    expect(tried).toBeGreaterThan(120);
  }, 600_000);

  test('no console error or uncaught page error was raised on any screen', () => {
    expect(bench.problems).toEqual([]);
  });
});
