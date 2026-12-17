/**
 * Browser sessions. A run uses one context and one page, opened on the first
 * page step, so state made by one step is there for the next.
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { type Browser, type BrowserContext, type Page, chromium } from 'playwright';
import { KilnError } from './errors.ts';

export interface BrowserSettings {
  headless: boolean;
  /** Use an installed browser instead of the bundled one, for example `chrome`. */
  channel?: string;
  slow_mo_ms?: number;
  viewport?: { width: number; height: number };
}

export const DEFAULT_BROWSER: BrowserSettings = { headless: true, viewport: { width: 1360, height: 900 } };

const CLIPBOARD_PERMISSIONS = ['clipboard-read', 'clipboard-write'];

/**
 * Remembers the last text a page placed on the clipboard, for pages where the
 * clipboard cannot be read back directly.
 */
const CLIPBOARD_OBSERVER = `(() => {
  if (window.__dkClipboard) return;
  const state = { text: null, seq: 0 };
  Object.defineProperty(window, '__dkClipboard', { value: state });
  const note = (text) => { state.text = String(text ?? ''); state.seq += 1; };
  try {
    const clip = navigator.clipboard;
    if (clip && clip.writeText) {
      const original = clip.writeText.bind(clip);
      clip.writeText = (text) => { note(text); return original(text).catch(() => undefined); };
    }
    if (clip && clip.write) {
      const originalWrite = clip.write.bind(clip);
      clip.write = async (items) => {
        try {
          for (const item of items) {
            if (item.types.includes('text/plain')) note(await (await item.getType('text/plain')).text());
          }
        } catch (_) {}
        return originalWrite(items).catch(() => undefined);
      };
    }
  } catch (_) {}
  document.addEventListener('copy', (event) => {
    const data = event.clipboardData && event.clipboardData.getData('text/plain');
    const selection = document.getSelection();
    note(data || (selection ? selection.toString() : ''));
  }, true);
})();`;

/** One shared browser process for runs that do not need a saved session. */
export class BrowserHost {
  private browser: Promise<Browser> | null = null;

  constructor(private settings: BrowserSettings = DEFAULT_BROWSER) {}

  configure(settings: BrowserSettings): void {
    const changed = JSON.stringify(settings) !== JSON.stringify(this.settings);
    this.settings = settings;
    if (changed) void this.close();
  }

  current(): BrowserSettings {
    return this.settings;
  }

  get(): Promise<Browser> {
    if (!this.browser) {
      const launching = launch(this.settings);
      this.browser = launching;
      launching.then(
        (b) => b.on('disconnected', () => {
          if (this.browser === launching) this.browser = null;
        }),
        () => {
          if (this.browser === launching) this.browser = null;
        },
      );
    }
    return this.browser;
  }

  async close(): Promise<void> {
    const pending = this.browser;
    this.browser = null;
    if (pending) await pending.then((b) => b.close()).catch(() => undefined);
  }
}

function launchOptions(settings: BrowserSettings) {
  return {
    headless: settings.headless,
    ...(settings.channel ? { channel: settings.channel } : {}),
    ...(settings.slow_mo_ms ? { slowMo: settings.slow_mo_ms } : {}),
  };
}

async function launch(settings: BrowserSettings): Promise<Browser> {
  try {
    return await chromium.launch(launchOptions(settings));
  } catch (err) {
    throw new KilnError('INTERNAL', `The browser could not be started: ${(err as Error).message.split('\n')[0]}`, {
      hint: 'Run "bunx playwright install chromium" in packages/executor, or set a browser channel in Settings.',
    });
  }
}

export const SESSION_NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/;

export interface SessionOptions {
  host?: BrowserHost;
  settings?: BrowserSettings;
  sessionsDir?: string;
  /** Name of a saved session. Empty for a fresh one. */
  session?: string;
}

export class BrowserSession {
  private context: BrowserContext | null = null;
  private current: Page | null = null;
  private ownBrowser: Browser | null = null;
  private opening: Promise<Page> | null = null;
  private closed = false;

  constructor(private readonly options: SessionOptions) {}

  get opened(): boolean {
    return this.current !== null;
  }

  page(): Promise<Page> {
    if (this.closed) return Promise.reject(new KilnError('CANCELLED', 'The run was cancelled.'));
    this.opening ??= this.open();
    return this.opening;
  }

  private async open(): Promise<Page> {
    const settings = this.options.settings ?? this.options.host?.current() ?? DEFAULT_BROWSER;
    const viewport = settings.viewport ?? DEFAULT_BROWSER.viewport!;
    const name = this.options.session ?? '';
    if (name !== '') {
      if (!SESSION_NAME.test(name)) throw new KilnError('PARAM_INVALID', `"${name}" is not a valid session name.`, { hint: 'Use lower-case letters, digits, hyphens and underscores.' });
      if (!this.options.sessionsDir) throw new KilnError('INTERNAL', 'No folder is configured for saved sessions.');
      const dir = join(this.options.sessionsDir, name);
      await mkdir(dir, { recursive: true });
      try {
        this.context = await chromium.launchPersistentContext(dir, { ...launchOptions(settings), viewport, permissions: CLIPBOARD_PERMISSIONS });
      } catch (err) {
        const message = (err as Error).message.split('\n')[0] ?? '';
        throw new KilnError('INTERNAL', `The saved session "${name}" could not be opened: ${message}`, {
          hint: /lock|already|in use|ProcessSingleton/i.test(message) ? 'Another run or a sign-in window is using this session. Wait for it to finish.' : undefined,
        });
      }
    } else {
      const browser = this.options.host ? await this.options.host.get() : (this.ownBrowser = await launch(settings));
      this.context = await browser.newContext({ viewport, permissions: CLIPBOARD_PERMISSIONS });
    }
    await this.context.addInitScript(CLIPBOARD_OBSERVER);
    this.current = this.context.pages()[0] ?? (await this.context.newPage());
    if (this.closed) await this.close();
    return this.current;
  }

  async close(): Promise<void> {
    this.closed = true;
    const context = this.context;
    const own = this.ownBrowser;
    this.context = null;
    this.ownBrowser = null;
    if (context) await context.close().catch(() => undefined);
    if (own) await own.close().catch(() => undefined);
  }
}

export interface Barrier {
  kind: 'challenge' | 'captcha' | 'rate_limit' | 'denied' | 'sign_in';
  detail: string;
}

/** Page features that mean a site is refusing automated access. They are reported, never worked around. */
const BARRIER_SIGNATURES: readonly { kind: Barrier['kind']; title?: RegExp; selector?: string; detail: string }[] = [
  {
    kind: 'challenge',
    title: /just a moment|attention required|checking your browser|verify you are human|are you a robot/i,
    selector: '#challenge-form, #cf-challenge-running, #challenge-stage, iframe[src*="challenges.cloudflare.com"]',
    detail: 'The page is showing an automated-access challenge.',
  },
  {
    kind: 'captcha',
    selector: 'iframe[src*="recaptcha/api2/bframe"], iframe[title*="recaptcha challenge" i], iframe[src*="hcaptcha.com/captcha"], form#captcha-form, .g-recaptcha:not(.grecaptcha-badge *), .h-captcha',
    detail: 'The page is asking for a captcha to be solved.',
  },
];

/** Look for an access barrier on the current page. */
export async function detectBarrier(page: Page, status?: number): Promise<Barrier | null> {
  let title = '';
  try {
    title = await page.title();
  } catch {
    return null;
  }
  for (const sig of BARRIER_SIGNATURES) {
    const titleHit = sig.title ? sig.title.test(title) : false;
    let elementHit = false;
    if (sig.selector) {
      try {
        const found = page.locator(sig.selector).first();
        elementHit = (await found.count()) > 0 && (await found.isVisible());
      } catch {
        elementHit = false;
      }
    }
    if (titleHit || elementHit) return { kind: sig.kind, detail: sig.detail };
  }
  if (status === 429) return { kind: 'rate_limit', detail: 'The site answered with status 429 (too many requests).' };
  if (status === 403) {
    const text = await page.locator('body').innerText({ timeout: 1000 }).catch(() => '');
    if (/access denied|forbidden|blocked|unusual traffic|not allowed/i.test(text.slice(0, 2000))) return { kind: 'denied', detail: 'The site answered with status 403 (access denied).' };
  }
  return null;
}

/** True when a page that needs sign-in has sent the browser to a sign-in address instead. */
export function looksLikeSignIn(requested: string, landed: string): boolean {
  try {
    const from = new URL(requested);
    const to = new URL(landed);
    if (from.host === to.host && from.pathname === to.pathname) return false;
    return /^(accounts|login|auth|signin|sso|id)\./i.test(to.host) || /\/(signin|sign-in|login|log-in|ServiceLogin|oauth|authorize)(\/|$|\?)/i.test(to.pathname + to.search.slice(0, 1));
  } catch {
    return false;
  }
}
