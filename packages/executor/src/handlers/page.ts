/**
 * Page primitives: one browser action each. They know nothing about any
 * particular site; every element comes from a target the workflow supplies.
 */
import type { Locator } from 'playwright';
import { detectBarrier, looksLikeSignIn } from '../browser.ts';
import type { Handler, HandlerTable, StepContext } from '../context.ts';
import { KilnError } from '../errors.ts';
import { DOM_TO_TREE, type MdNode, treeToMarkdown } from '../markdown.ts';
import { fileStem, separatorOf } from './util.ts';

type PageHandlers = Pick<HandlerTable, Extract<keyof HandlerTable, `page.${string}`>>;

/** Time left for one browser call, kept a little short of the step's own limit. */
const budget = (ctx: StepContext): number => Math.max(50, ctx.remaining() - 150);

/** Poll a check until it passes or the time runs out. */
async function until(ctx: StepContext, limitMs: number, check: () => Promise<boolean>, pollMs = 100): Promise<boolean> {
  const deadline = performance.now() + limitMs;
  for (;;) {
    if (ctx.signal.aborted) throw new KilnError('CANCELLED', 'The run was cancelled.');
    if (await check().catch(() => false)) return true;
    const left = deadline - performance.now();
    if (left <= 0) return false;
    await ctx.sleep(Math.min(pollMs, left));
  }
}

/** Count the elements matching any alternative of a target, without waiting. */
async function census(ctx: StepContext, target: string): Promise<{ locator: Locator | null; count: number; visible: boolean; candidate: string }> {
  const page = await ctx.page();
  const { candidates } = ctx.resolveTarget(target);
  for (const candidate of candidates) {
    try {
      const locator = page.locator(candidate);
      const count = await locator.count();
      if (count > 0) return { locator, count, visible: await locator.first().isVisible(), candidate };
    } catch {
      // An alternative the page cannot evaluate counts as no match.
    }
  }
  return { locator: null, count: 0, visible: false, candidate: candidates[0] ?? target };
}

const describe = (ctx: StepContext, target: string): string => {
  const resolved = ctx.resolveTarget(target);
  return resolved.key ? `@${resolved.key}` : (resolved.candidates[0] ?? target);
};

/**
 * Build a function that runs inside the page from its source text. Written as
 * text so that no build step can rewrite what is sent to the browser.
 */
// biome-ignore lint/suspicious/noExplicitAny: page functions take whatever the caller passes.
const pageFn = (source: string): ((...args: any[]) => any) => new Function(`return (${source});`)() as (...args: any[]) => any;

const READ_ALL = pageFn(`(els, opts) => els.map((el) => {
  if (opts.what === 'html') return el.outerHTML;
  if (opts.what === 'attribute') {
    const name = opts.attribute;
    if ((name === 'href' || name === 'src') && typeof el[name] === 'string' && el[name] !== '') return el[name];
    const raw = el.getAttribute(name);
    return raw === null ? '' : raw;
  }
  if (opts.what === 'value') return 'value' in el ? String(el.value == null ? '' : el.value) : (el.textContent || '');
  const text = typeof el.innerText === 'string' ? el.innerText : el.textContent;
  return text || '';
})`);

const TEXT_SIGNATURE = pageFn(`(els) => els.map((el) => (typeof el.innerText === 'string' ? el.innerText : el.textContent) || '').join('\\u0000')`);
const TO_TREES = pageFn(`(els) => els.map(${DOM_TO_TREE})`);
const SCROLL_BY = pageFn('(el, px) => el.scrollBy(0, px)');

const CARET_TO_END = pageFn(`(el) => {
  el.focus();
  if (typeof el.selectionStart === 'number' && typeof el.value === 'string') {
    el.setSelectionRange(el.value.length, el.value.length);
    return;
  }
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  const selection = window.getSelection();
  if (selection) {
    selection.removeAllRanges();
    selection.addRange(range);
  }
}`);

const goto: Handler<'page.goto'> = async (p, ctx) => {
  const requested = p.url.trim();
  const address = ctx.resolveUrl(requested);
  if (!/^https?:\/\//i.test(address)) {
    throw new KilnError('PARAM_INVALID', `"${address}" is not a web address.`, { hint: 'Addresses start with https:// or http://.' });
  }
  if (address !== requested) ctx.log('info', `Address mapped by the ${ctx.profile || 'default'} profile: ${address}`);
  const page = await ctx.page();
  let status = 0;
  try {
    const response = await page.goto(address, { waitUntil: p.wait_until, timeout: budget(ctx) });
    status = response?.status() ?? 0;
  } catch (err) {
    if (err instanceof Error && (err.name === 'TimeoutError' || /Timeout \d+ms exceeded/.test(err.message))) {
      throw new KilnError('TIMEOUT', `The page at ${address} did not finish loading in time.`, { url: address, hint: 'Raise the step\u2019s time limit, or wait for "domcontentloaded" instead of "load".' });
    }
    const first = err instanceof Error ? (err.message.split('\n')[0] ?? err.message) : String(err);
    throw new KilnError('NAVIGATION_FAILED', `Could not open ${address}: ${first}`, { url: address });
  }
  const landed = page.url();
  const barrier = await detectBarrier(page, status);
  if (barrier) {
    throw new KilnError('BLOCKED', `${barrier.detail} (${landed})`, {
      barrier: barrier.kind,
      url: landed,
      hint: 'Open the site yourself, complete the check, and save the session before running again.',
    });
  }
  if (looksLikeSignIn(address, landed)) {
    throw new KilnError('BLOCKED', `The site sent the browser to a sign-in page (${landed}).`, {
      barrier: 'sign_in',
      url: landed,
      hint: 'Sign in once with a saved session (Settings, Sessions) and run the workflow with that session.',
    });
  }
  if (status >= 400) throw new KilnError('NAVIGATION_FAILED', `The page at ${address} answered with status ${status}.`, { url: address });
  return { url: landed, title: await page.title(), status };
};

const click: Handler<'page.click'> = async (p, ctx) => {
  const el = await ctx.locate(p.target, { optional: p.optional });
  if (!el) return { out: ctx.input, found: false };
  await el.locator.first().click({ button: p.button, clickCount: p.click_count, timeout: budget(ctx) });
  return { out: ctx.input, found: true };
};

const fill: Handler<'page.fill'> = async (p, ctx) => {
  const el = await ctx.locate(p.target, { optional: p.optional });
  if (!el) return { out: ctx.input, found: false };
  const locator = el.locator.first();
  const text = p.value ?? '';
  if (p.mode === 'fill') {
    await locator.fill(text, { timeout: budget(ctx) });
  } else if (p.mode === 'type') {
    await locator.click({ timeout: budget(ctx) });
    await locator.pressSequentially(text, { delay: p.delay_ms, timeout: budget(ctx) });
  } else {
    await locator.evaluate(CARET_TO_END);
    const page = await ctx.page();
    if (p.delay_ms > 0) await page.keyboard.type(text, { delay: p.delay_ms });
    else await page.keyboard.insertText(text);
  }
  return { out: ctx.input, found: true };
};

const press: Handler<'page.press'> = async (p, ctx) => {
  const page = await ctx.page();
  if (p.target) {
    const el = await ctx.locate(p.target, { optional: p.optional });
    if (!el) return { out: ctx.input, found: false };
    await el.locator.first().press(p.key, { timeout: budget(ctx) });
  } else {
    await page.keyboard.press(p.key);
  }
  return { out: ctx.input, found: true };
};

const waitFor: Handler<'page.wait_for'> = async (p, ctx) => {
  const began = performance.now();
  const limit = p.optional ? Math.min(budget(ctx), 2500) : budget(ctx);
  const name = describe(ctx, p.target);
  const page = await ctx.page();
  const timedOut = (what: string): KilnError => {
    const resolved = ctx.resolveTarget(p.target);
    return new KilnError('TIMEOUT', `${name} ${what} within ${Math.round(performance.now() - began)} ms on ${page.url()}.`, {
      key: resolved.key,
      candidates: resolved.candidates,
      url: page.url(),
      hint: 'Raise the step\u2019s time limit, or check the element in the selector lab.',
    });
  };
  const give = (found: boolean) => ({ out: ctx.input, found, elapsed_ms: Math.round(performance.now() - began) });

  if (p.state === 'hidden' || p.state === 'detached') {
    const gone = await until(ctx, limit, async () => {
      const seen = await census(ctx, p.target);
      return p.state === 'hidden' ? !seen.visible : seen.count === 0;
    });
    if (gone) return give(true);
    if (p.optional) return give(false);
    throw timedOut(p.state === 'hidden' ? 'was still visible' : 'was still on the page');
  }

  let el;
  try {
    el = await ctx.locate(p.target, { state: p.state === 'attached' ? 'attached' : 'visible', optional: p.optional });
  } catch (err) {
    if (err instanceof KilnError && err.code === 'SELECTOR_NOT_FOUND') throw timedOut(p.state === 'attached' ? 'did not appear' : 'did not become visible');
    throw err;
  }
  if (!el) return give(false);
  if (p.state === 'visible' || p.state === 'attached') return give(true);

  const left = Math.max(50, limit - Math.round(performance.now() - began));
  if (p.state === 'enabled') {
    const ok = await until(ctx, left, () => el.locator.first().isEnabled());
    if (ok) return give(true);
    if (p.optional) return give(false);
    throw timedOut('did not become enabled');
  }

  // stable: the element has text, and the text has stopped changing.
  let last = '';
  let since = performance.now();
  const settled = await until(
    ctx,
    left,
    async () => {
      const now = (await el.locator.evaluateAll(TEXT_SIGNATURE)) as string;
      if (now !== last) {
        last = now;
        since = performance.now();
        return false;
      }
      return now.replace(/\u0000/g, '').trim() !== '' && performance.now() - since >= p.stable_ms;
    },
    Math.min(250, Math.max(50, Math.floor(p.stable_ms / 4))),
  );
  if (settled) return give(true);
  if (p.optional) return give(false);
  throw timedOut(last.replace(/\u0000/g, '').trim() === '' ? 'stayed empty' : 'kept changing');
};

const extract: Handler<'page.extract'> = async (p, ctx) => {
  if (p.what === 'attribute' && !p.attribute) throw new KilnError('PARAM_INVALID', 'Give the attribute name to read.');
  const el = await ctx.locate(p.target, { state: 'attached', optional: p.optional });
  if (!el) return { value: '', items: [], count: 0 };
  const scope = p.all ? el.locator : el.locator.first();
  let items: string[];
  if (p.what === 'markdown') {
    const trees = (await scope.evaluateAll(TO_TREES)) as MdNode[];
    items = trees.map((tree) => treeToMarkdown(tree));
  } else {
    items = (await scope.evaluateAll(READ_ALL, { what: p.what, attribute: p.attribute ?? '' })) as string[];
  }
  if (p.trim) {
    items = items.map((item) => item.trim());
    if (p.all) items = items.filter((item) => item !== '');
  }
  return { value: items.join(separatorOf(p.separator ?? '\n')), items, count: items.length };
};

const copy: Handler<'page.copy'> = async (p, ctx) => {
  const el = await ctx.locate(p.target, { optional: p.optional });
  if (!el) return { value: '', found: false };
  const page = await ctx.page();
  const observed = async (): Promise<{ seq: number; text: string | null }> =>
    (await page.evaluate('window.__dkClipboard ? { seq: window.__dkClipboard.seq, text: window.__dkClipboard.text } : { seq: -1, text: null }')) as { seq: number; text: string | null };
  const system = async (): Promise<string | null> =>
    (await page
      .evaluate('navigator.clipboard && navigator.clipboard.readText ? navigator.clipboard.readText().catch(() => null) : null')
      .catch(() => null)) as string | null;

  const before = await observed();
  const beforeSystem = await system();
  await el.locator.first().click({ timeout: budget(ctx) });

  let value: string | null = null;
  const limit = Math.min(budget(ctx), 5000);
  await until(ctx, limit, async () => {
    const now = await observed();
    if (now.seq !== before.seq && now.text !== null) {
      value = now.text;
      return true;
    }
    const text = await system();
    if (text !== null && text !== '' && text !== beforeSystem) {
      value = text;
      return true;
    }
    return false;
  });
  if (value === null) {
    // The control may have copied the same text that was already there.
    const text = await system();
    if (text !== null && text !== '' && before.seq === -1) value = text;
  }
  if (value === null) {
    throw new KilnError('STEP_FAILED', `Clicking ${describe(ctx, p.target)} did not place any text on the clipboard.`, {
      url: page.url(),
      hint: 'Check that the target is the copy control, or read the text with Extract instead.',
    });
  }
  return { value, found: true };
};

const select: Handler<'page.select'> = async (p, ctx) => {
  const el = await ctx.locate(p.target, { optional: p.optional });
  if (!el) return { out: ctx.input, selected: '' };
  let choice: { label: string } | { value: string } | { index: number };
  if (p.by === 'index') {
    const index = Number(p.option);
    if (!Number.isInteger(index) || index < 0) throw new KilnError('PARAM_INVALID', `"${p.option}" is not a position in the list.`);
    choice = { index };
  } else {
    choice = p.by === 'value' ? { value: p.option } : { label: p.option };
  }
  const chosen = await el.locator.first().selectOption(choice, { timeout: budget(ctx) });
  return { out: ctx.input, selected: chosen[0] ?? '' };
};

const hover: Handler<'page.hover'> = async (p, ctx) => {
  const el = await ctx.locate(p.target, { optional: p.optional });
  if (!el) return { out: ctx.input, found: false };
  await el.locator.first().hover({ timeout: budget(ctx) });
  return { out: ctx.input, found: true };
};

const scroll: Handler<'page.scroll'> = async (p, ctx) => {
  const page = await ctx.page();
  if (p.to === 'top') {
    await page.evaluate('window.scrollTo(0, 0)');
  } else if (p.to === 'bottom') {
    await page.evaluate('window.scrollTo(0, document.documentElement.scrollHeight)');
  } else if (p.to === 'by') {
    if (p.target) {
      const el = await ctx.locate(p.target, { state: 'attached', optional: p.optional });
      if (el) await el.locator.first().evaluate(SCROLL_BY, p.pixels);
    } else {
      await page.mouse.wheel(0, p.pixels);
    }
  } else {
    if (!p.target) throw new KilnError('PARAM_INVALID', 'Choose the element to scroll to.');
    const el = await ctx.locate(p.target, { state: 'attached', optional: p.optional });
    if (el) await el.locator.first().scrollIntoViewIfNeeded({ timeout: budget(ctx) });
  }
  return { out: ctx.input };
};

const upload: Handler<'page.upload'> = async (p, ctx) => {
  const file = ctx.readablePath(p.path);
  const el = await ctx.locate(p.target, { state: 'attached' });
  if (!el) return { out: ctx.input };
  try {
    await el.locator.first().setInputFiles(file, { timeout: budget(ctx) });
  } catch (err) {
    if (err instanceof Error && /ENOENT|no such file/i.test(err.message)) throw new KilnError('PARAM_INVALID', `There is no file at "${p.path}".`);
    throw err;
  }
  return { out: ctx.input };
};

const screenshot: Handler<'page.screenshot'> = async (p, ctx) => {
  const page = await ctx.page();
  let image: Uint8Array;
  if (p.target) {
    const el = await ctx.locate(p.target);
    if (!el) throw new KilnError('SELECTOR_NOT_FOUND', 'The element to capture was not found.');
    image = await el.locator.first().screenshot({ timeout: budget(ctx) });
  } else {
    image = await page.screenshot({ fullPage: p.full_page, timeout: budget(ctx) });
  }
  const record = await ctx.writeArtifact({ name: `${fileStem(p.name, 'capture')}.png`, kind: 'image', content: image });
  return { artifact: { name: record.name, kind: record.kind, path: record.path, bytes: record.bytes }, path: record.path };
};

const assert: Handler<'page.assert'> = async (p, ctx) => {
  const name = describe(ctx, p.target);
  const page = await ctx.page();
  let wanted = 0;
  if (p.state === 'count_at_least') {
    wanted = Number(p.expected);
    if (!Number.isFinite(wanted)) throw new KilnError('PARAM_INVALID', 'Give the number of elements to expect.');
  }
  if (p.state === 'contains_text' && !p.expected) throw new KilnError('PARAM_INVALID', 'Give the text to expect.');
  let seenText = '';
  let seenCount = 0;
  const ok = await until(ctx, Math.min(budget(ctx), 5000), async () => {
    const seen = await census(ctx, p.target);
    seenCount = seen.count;
    switch (p.state) {
      case 'visible':
        return seen.visible;
      case 'hidden':
        return !seen.visible;
      case 'enabled':
        return seen.locator !== null && (await seen.locator.first().isEnabled());
      case 'disabled':
        return seen.locator !== null && (await seen.locator.first().isDisabled());
      case 'count_at_least':
        return seen.count >= wanted;
      default: {
        if (!seen.locator) return false;
        seenText = (await seen.locator.evaluateAll(TEXT_SIGNATURE)) as string;
        return seenText.includes(p.expected ?? '');
      }
    }
  });
  if (!ok) {
    const fact: Record<typeof p.state, string> = {
      visible: `${name} is not visible`,
      hidden: `${name} is still visible`,
      enabled: `${name} is not enabled`,
      disabled: `${name} is not disabled`,
      contains_text: `${name} does not contain "${p.expected ?? ''}"`,
      count_at_least: `${name} matched ${seenCount} element${seenCount === 1 ? '' : 's'}, fewer than ${wanted}`,
    };
    const resolved = ctx.resolveTarget(p.target);
    throw new KilnError('ASSERTION_FAILED', p.message || `${fact[p.state]} on ${page.url()}.`, { key: resolved.key, candidates: resolved.candidates, url: page.url() });
  }
  return { out: ctx.input };
};

export const pageHandlers: PageHandlers = {
  'page.goto': goto,
  'page.click': click,
  'page.fill': fill,
  'page.press': press,
  'page.wait_for': waitFor,
  'page.extract': extract,
  'page.copy': copy,
  'page.select': select,
  'page.hover': hover,
  'page.scroll': scroll,
  'page.upload': upload,
  'page.screenshot': screenshot,
  'page.assert': assert,
};
