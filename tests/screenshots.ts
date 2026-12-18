/**
 * Takes the screenshots used in the documentation: `bun run screenshots`.
 * A throwaway service is started with the included examples, one run is made under the practice
 * profile, and each screen is captured as it stands. The extension is loaded for its two pictures.
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type BrowserContext, type Page, chromium } from 'playwright';
import { ROOT, startTestService } from './support/service.ts';

declare const chrome: {
  storage: { local: { set(values: Record<string, unknown>): Promise<void> } };
  tabs: { query(filter: Record<string, unknown>): Promise<Array<{ id?: number; url?: string }>> };
};

const OUT = join(ROOT, 'docs/screenshots');
const VIEW = { width: 1360, height: 850 };
await mkdir(OUT, { recursive: true });

const service = await startTestService();
const run = await service.run({ workflow_id: 'youtube-transcript-analysis', inputs: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', provider: 'practice' }, profile: 'practice', trigger: 'workbench' });

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
}

async function shoot(page: Page, name: string): Promise<void> {
  await settle(page);
  // The workbench's grain makes very large lossless files; these are saved as high-quality JPEG instead.
  await page.screenshot({ path: join(OUT, `${name}.jpg`), type: 'jpeg', quality: 86 });
  console.log(`wrote docs/screenshots/${name}.jpg`);
}

async function workbench(theme: 'kiln' | 'bisque', view: 'canvas' | 'script'): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 2 });
  await context.addInitScript(({ theme, view }) => { localStorage.setItem('datakiln.theme', theme); localStorage.setItem('datakiln.view', view); }, { theme, view });
  return { context, page: await context.newPage() };
}

const browser = await chromium.launch();

// ── the workbench, dark ──
{
  const { context, page } = await workbench('kiln', 'canvas');
  await page.goto(`${service.origin}/`);
  await shoot(page, 'overview');

  await page.goto(`${service.origin}/workflows/youtube-transcript-analysis`);
  await page.locator('[data-node="analyse"]').click();
  await page.getByRole('button', { name: 'Fit every step in view' }).click();
  await shoot(page, 'assembler-canvas');

  await page.locator('[data-view="script"]').click();
  await shoot(page, 'assembler-script');

  await page.goto(`${service.origin}/library`);
  await shoot(page, 'library');

  await page.goto(`${service.origin}/library/molecules/youtube-open-transcript`);
  await shoot(page, 'molecule');

  await page.goto(`${service.origin}/runs/${run.id}`);
  await shoot(page, 'run');

  await page.goto(`${service.origin}/selectors`);
  await shoot(page, 'selectors');
  await context.close();
}

// ── the light theme ──
{
  const { context, page } = await workbench('bisque', 'canvas');
  await page.goto(`${service.origin}/workflows/transcript-to-research`);
  await shoot(page, 'assembler-bisque');
  await context.close();
}
await browser.close();

// ── the extension ──
{
  const extension = join(ROOT, 'apps/extension');
  const profile = await mkdtemp(join(tmpdir(), 'dk-shots-'));
  const context = await chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true, viewport: { width: 1180, height: 740 }, deviceScaleFactor: 2, args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`] });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const id = new URL(worker.url()).host;
  await worker.evaluate((origin) => chrome.storage.local.set({ origin }), service.origin);

  const page = await context.newPage();
  await page.goto(`${service.origin}/practice/gemini/app`);
  const tabId = await worker.evaluate(async (url) => (await chrome.tabs.query({})).find((tab) => tab.url === url)?.id, page.url());

  const popup = await context.newPage();
  await popup.setViewportSize({ width: 360, height: 120 });
  await popup.goto(`chrome-extension://${id}/popup.html?tab=${tabId}`);
  await popup.locator('#status.ready').waitFor();
  await settle(popup);
  await popup.screenshot({ path: join(OUT, 'extension-popup.png'), fullPage: true });
  console.log('wrote docs/screenshots/extension-popup.png');

  await popup.locator('#pick').click();
  await page.bringToFront();
  await page.locator('datakiln-picker .hint').waitFor();
  await page.locator('[contenteditable="true"], textarea').first().click();
  await page.locator('datakiln-picker .panel').waitFor();
  await page.locator('datakiln-picker #dk-key').fill('prompt_input');
  await shoot(page, 'extension-picker');
  await context.close();
  await rm(profile, { recursive: true, force: true });
}

await service.dispose();
process.exit(0);
