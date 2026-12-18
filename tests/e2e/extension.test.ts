/**
 * Loads the real extension into Chromium and uses it as an operator would: the popup starts a
 * workflow with the page in front of them, and the picker saves an element under a site and key.
 *
 * A browser's own popup window cannot be driven by a test, so the popup is opened as a page and
 * told which tab it acts on through its address. Everything after that is the shipped code.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type RunRecord, type SelectorRegistry, type WorkflowSummary, createWorkflow } from '@datakiln/schema';
import { type BrowserContext, type Page, type Worker, chromium } from 'playwright';
import { ROOT, type TestService, startTestService } from '../support/service.ts';

// The extension's own browser interface, present only inside the extension's pages and worker.
declare const chrome: {
  storage: { local: { set(values: Record<string, unknown>): Promise<void> } };
  tabs: { query(filter: Record<string, unknown>): Promise<Array<{ id?: number; url?: string }>> };
};

const EXTENSION = join(ROOT, 'apps/extension');

let service: TestService;
let context: BrowserContext;
let worker: Worker;
let extensionId = '';
let profileDir = '';
const problems: string[] = [];

function watch(page: Page): Page {
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console (${page.url()}): ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`page (${page.url()}): ${error.message}`));
  return page;
}

/** Open a page in a tab and open the popup pointed at that tab. */
async function openOver(address: string): Promise<{ page: Page; popup: Page }> {
  const page = watch(await context.newPage());
  await page.goto(address);
  // The newest tab showing this address: an earlier test may have left one open.
  const tabId = await worker.evaluate(async (url) => Math.max(-1, ...(await chrome.tabs.query({})).filter((tab) => tab.url === url).map((tab) => tab.id ?? -1)), page.url());
  expect(tabId).toBeGreaterThan(-1);
  const popup = watch(await context.newPage());
  await popup.goto(`chrome-extension://${extensionId}/popup.html?tab=${tabId}`);
  await popup.locator('#status.ready').waitFor();
  return { page, popup };
}

beforeAll(async () => {
  service = await startTestService();
  // Runs started from the extension use the service's default profile. The practice profile points the
  // example sites at the pages this service serves, so the whole run stays on this machine.
  const settings = (await service.api<Record<string, unknown>>('/settings')).body;
  const saved = await service.api('/settings', { method: 'PUT', body: { ...settings, default_profile: 'practice' } });
  if (saved.status !== 200) throw new Error(`The default profile could not be set: ${JSON.stringify(saved.body)}`);
  profileDir = await mkdtemp(join(tmpdir(), 'dk-extension-'));
  context = await chromium.launchPersistentContext(profileDir, {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
  });
  context.setDefaultTimeout(15_000);
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  extensionId = new URL(worker.url()).host;
  await worker.evaluate((origin) => chrome.storage.local.set({ origin }), service.origin);
}, 60_000);

afterAll(async () => {
  await context?.close();
  await service?.dispose();
  if (profileDir) await rm(profileDir, { recursive: true, force: true });
});

describe('the browser extension', () => {
  test('SPEC-090: lists the workflows a page can feed, starts the chosen one and shows where to watch it', async () => {
    // A workflow that takes nothing from a page must not be offered.
    const plain = createWorkflow('no-page-input', 'Takes nothing from a page');
    expect((await service.api('/workflows', { body: plain })).status).toBe(201);

    const address = `${service.origin}/practice/youtube/watch?v=dQw4w9WgXcQ`;
    const { page, popup } = await openOver(address);
    expect(await popup.locator('#page').textContent()).toBe(address);

    const stored = (await service.api<WorkflowSummary[]>('/workflows')).body;
    const expected = stored.filter((w) => w.inputs.some((i) => i.source === 'url' || i.source === 'selection' || i.source === 'clipboard')).map((w) => w.id);
    expect(expected.length).toBeGreaterThanOrEqual(3);
    expect(expected).not.toContain('no-page-input');
    const listed = await popup.locator('#workflows button[data-workflow]').evaluateAll((buttons) => buttons.map((b) => (b as HTMLElement).dataset.workflow ?? ''));
    expect(listed.sort()).toEqual([...expected].sort());

    // Shift-click reviews the inputs first: the page address is already filled in.
    await popup.locator('button[data-workflow="youtube-transcript-analysis"]').click({ modifiers: ['Shift'] });
    await popup.locator('#ask').waitFor();
    expect(await popup.locator('#ask [name="url"]').inputValue()).toBe(address);
    await popup.locator('#ask [name="provider"]').selectOption('practice');
    await popup.locator('#ask button[type="submit"]').click();

    const link = popup.locator('#run-link');
    await link.waitFor();
    const shown = (await link.getAttribute('href')) ?? '';
    expect(shown.startsWith(`${service.origin}/runs/`)).toBe(true);
    const runId = shown.slice(shown.lastIndexOf('/') + 1);

    const finished = await service.runs.wait(runId);
    const record = (await service.api<{ run: RunRecord }>(`/runs/${runId}`)).body.run;
    expect(record.trigger).toBe('extension');
    expect(record.workflow.id).toBe('youtube-transcript-analysis');
    expect(record.inputs.url).toBe(address);
    expect({ status: finished.status, error: finished.error?.message }).toEqual({ status: 'succeeded', error: undefined });
    expect(finished.artifacts.some((a) => a.path.endsWith('.md'))).toBe(true);

    // The address shown opens the run in the workbench.
    const monitor = watch(await context.newPage());
    await monitor.goto(shown);
    await monitor.getByRole('heading', { level: 1 }).first().waitFor();
    const shownRun = (await monitor.locator('main').innerText()).toLowerCase();
    expect(shownRun).toContain(runId);
    expect(shownRun).toContain('extension');
    expect(shownRun).toContain('succeeded');
    await Promise.all([monitor.close(), popup.close(), page.close()]);
  }, 120_000);

  test('SPEC-090: a workflow fed by selected text starts in one click with the selection', async () => {
    const { page, popup } = await openOver(`${service.origin}/practice/youtube/watch?v=dQw4w9WgXcQ`);
    const selected = await page.evaluate(() => {
      const heading = document.querySelector('h1') ?? document.body;
      const range = document.createRange();
      range.selectNodeContents(heading);
      const selection = getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      return String(selection).trim();
    });
    expect(selected.length).toBeGreaterThan(3);

    await popup.locator('button[data-workflow="gemini-deep-research"]').click();
    const link = popup.locator('#run-link');
    await link.waitFor().catch(async (error) => {
      throw new Error(`${(error as Error).message.split('\n')[0]} The popup shows: ${await popup.locator('main').innerText()}`);
    });
    const shown = (await link.getAttribute('href')) ?? '';
    const runId = shown.slice(shown.lastIndexOf('/') + 1);
    const record = (await service.api<{ run: RunRecord }>(`/runs/${runId}`)).body.run;
    expect(record.trigger).toBe('extension');
    expect(record.inputs.topic).toBe(selected);
    // The run itself needs the live site and a signed-in session, so it is stopped here.
    await service.api(`/runs/${runId}/cancel`, { method: 'POST' });
    await service.runs.wait(runId);
    await Promise.all([popup.close(), page.close()]);
  }, 60_000);

  test('SPEC-090: a missing required input is asked for instead of starting a run that must fail', async () => {
    // Nothing is selected on this page, so the research topic is still needed.
    const { page, popup } = await openOver(`${service.origin}/practice/gemini/app`);
    const before = (await service.api<RunRecord[]>('/runs')).body.length;
    await popup.locator('button[data-workflow="gemini-deep-research"]').click();
    await popup.locator('#ask').waitFor();
    await popup.locator('#ask button[type="submit"]').click();
    await popup.locator('#problem').waitFor();
    expect(await popup.locator('#problem').textContent()).toContain('Research topic');
    expect((await service.api<RunRecord[]>('/runs')).body.length).toBe(before);
    await popup.locator('#ask-cancel').click();
    await popup.locator('#workflows').waitFor();
    await Promise.all([popup.close(), page.close()]);
  }, 60_000);

  test('SPEC-091: picking an element offers alternative selectors and saves them under a site and key', async () => {
    const { page, popup } = await openOver(`${service.origin}/practice/gemini/app`);
    const closed = popup.waitForEvent('close');
    await popup.locator('#pick').click();
    await closed;
    await page.bringToFront();
    await page.locator('datakiln-picker .hint').waitFor();

    // Pick the prompt box by clicking it, as the operator would.
    const registryBefore = (await service.api<{ registry: SelectorRegistry }>('/selectors')).body.registry;
    const promptSelector = registryBefore.sites.gemini?.keys.prompt_input?.candidates ?? [];
    expect(promptSelector.length).toBeGreaterThan(0);
    const target = page.locator(promptSelector.join(', ')).first();
    await target.waitFor();
    const typedBefore = await target.evaluate((el) => (el as HTMLElement).innerText ?? '');
    await target.click();
    const panel = page.locator('datakiln-picker .panel');
    await panel.waitFor();
    // Picking must not act on the page: the click is taken by the picker.
    expect(await target.evaluate((el) => (el as HTMLElement).innerText ?? '')).toBe(typedBefore);

    const candidates = await panel.locator('.candidates code').allTextContents();
    expect(candidates.length).toBeGreaterThanOrEqual(2);
    expect(new Set(candidates).size).toBe(candidates.length);
    const picked = await target.elementHandle();
    for (const selector of candidates) {
      const matches = await page.evaluate(({ selector, picked }) => { const found = document.querySelectorAll(selector); return found.length === 1 && found[0] === picked; }, { selector, picked });
      expect({ selector, matches }).toEqual({ selector, matches: true });
    }

    // This page is on the local machine, so a new site is offered by default.
    expect(await panel.locator('#dk-site').inputValue()).toBe('');
    await panel.locator('#dk-site-id').fill('practice lab');
    await panel.locator('#dk-key').fill('Prompt Box');
    await panel.locator('#dk-description').fill('Where the prompt is typed');
    await panel.locator('button[type="submit"]').click();
    await panel.locator('.msg.ok').waitFor();
    expect(await panel.locator('.msg.ok').innerText()).toContain('@practice_lab.prompt_box');

    const saved = (await service.api<{ registry: SelectorRegistry }>('/selectors')).body.registry;
    const key = saved.sites.practice_lab?.keys.prompt_box;
    expect(key?.candidates).toEqual(candidates);
    expect(key?.description).toBe('Where the prompt is typed');
    expect(saved.sites.practice_lab?.base_url).toBe(service.origin);

    // "Pick another" keeps the picker open; an existing site can take the key, and one alternative can be left out.
    await panel.locator('button.again').click();
    await page.locator('datakiln-picker .hint').waitFor();
    const heading = page.locator('h1, h2, header').first();
    await heading.click();
    await panel.waitFor();
    const second = await panel.locator('.candidates code').allTextContents();
    expect(second.length).toBeGreaterThanOrEqual(2);
    await panel.locator('#dk-site').selectOption('gemini');
    await panel.locator('#dk-c-0').uncheck();
    await panel.locator('#dk-key').fill('page_heading');
    await panel.locator('button[type="submit"]').click();
    await panel.locator('.msg.ok').waitFor();
    const again = (await service.api<{ registry: SelectorRegistry }>('/selectors')).body.registry;
    expect(again.sites.gemini?.keys.page_heading?.candidates).toEqual(second.slice(1));
    // Keys that were already there are untouched.
    expect(again.sites.gemini?.keys.prompt_input).toEqual(registryBefore.sites.gemini?.keys.prompt_input);

    // Escape removes the picker and gives the page back.
    await page.keyboard.press('Escape');
    await page.locator('datakiln-picker').waitFor({ state: 'detached' });
    await page.close();
  }, 90_000);

  test('SPEC-091: the selector generator gives two or more unique alternatives for ordinary page elements', async () => {
    const page = watch(await context.newPage());
    await page.goto(`${service.origin}/practice/youtube/watch?v=dQw4w9WgXcQ`);
    await page.addScriptTag({ path: join(EXTENSION, 'selectors.js') });
    const report = await page.evaluate(() => {
      const make = (globalThis as unknown as { DataKilnSelectors: { candidatesFor(element: Element): string[] } }).DataKilnSelectors.candidatesFor;
      const elements = Array.from(document.querySelectorAll('button, a[href], input, textarea, h1, [role="button"]')).filter((el) => (el as HTMLElement).offsetParent !== null);
      return elements.map((element) => {
        const candidates = make(element);
        return { tag: element.localName, count: candidates.length, unique: candidates.every((selector) => { const found = document.querySelectorAll(selector); return found.length === 1 && found[0] === element; }) };
      });
    });
    expect(report.length).toBeGreaterThan(3);
    expect(report.filter((r) => r.count < 2 || !r.unique)).toEqual([]);
    await page.close();
  }, 60_000);

  test('the popup says plainly when the service is not answering, and accepts only an address on this computer', async () => {
    const { page, popup } = await openOver(`${service.origin}/practice/youtube/watch?v=dQw4w9WgXcQ`);
    await popup.locator('details summary').click();
    await popup.locator('#origin').fill('https://example.com');
    await popup.locator('#origin-form button[type="submit"]').click();
    expect(await popup.locator('#origin-note').innerText()).toContain('this computer');

    await popup.locator('#origin').fill('http://127.0.0.1:9');
    await popup.locator('#origin-form button[type="submit"]').click();
    await popup.locator('#status.down').waitFor();
    expect(await popup.locator('#problem').innerText()).toContain('not answering');

    await popup.locator('#origin').fill(service.origin);
    await popup.locator('#origin-form button[type="submit"]').click();
    await popup.locator('#status.ready').waitFor();
    expect(await popup.locator('#workflows button[data-workflow]').count()).toBeGreaterThanOrEqual(3);
    await Promise.all([popup.close(), page.close()]);
  }, 60_000);

  test('no console errors were raised by the extension or the pages it worked on', () => {
    // A refused connection to the unused port is the point of the test above, not a fault.
    expect(problems.filter((p) => !/ERR_CONNECTION_REFUSED|Failed to load resource/.test(p))).toEqual([]);
  });
});
