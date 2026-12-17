/** SPEC-087: contrast in both themes, a visible focus indicator, and no non-essential motion on request. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { Page } from 'playwright';
import { type Workbench, openWorkbench } from './support.ts';

const SCREENS = ['/', '/workflows', '/workflows/youtube-transcript-analysis', '/library', '/library/molecules/youtube-open-transcript', '/runs', '/selectors', '/settings'];

let bench: Workbench;
let page: Page;
let origin: string;
let runPage = '/runs';

beforeAll(async () => {
  bench = await openWorkbench({ reducedMotion: true });
  page = bench.page;
  origin = bench.service.origin;
  // One finished run, so the run screens have content to measure.
  const response = await fetch(`${origin}/api/v1/runs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workflow_id: 'youtube-transcript-analysis', inputs: { url: 'https://www.youtube.com/watch?v=kiln0000001', provider: 'practice' }, profile: 'practice', session: '' }),
  });
  const { run } = (await response.json()) as { run: { id: string } };
  await bench.service.runs.wait(run.id);
  runPage = `/runs/${run.id}`;
}, 90_000);

afterAll(async () => {
  await bench?.dispose();
});

async function show(screen: string, theme: 'kiln' | 'bisque'): Promise<void> {
  await page.addInitScript((t) => {
    try {
      localStorage.setItem('datakiln.theme', t);
    } catch {
      // Storage is a convenience only.
    }
  }, theme);
  await page.goto(`${origin}${screen}`);
  await page.waitForLoadState('networkidle');
}

interface Weak {
  text: string;
  ratio: number;
  need: number;
  colour: string;
  on: string;
}

/** Measure every visible piece of text against the surface behind it. */
function weakText(pageRef: Page): Promise<Weak[]> {
  return pageRef.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const rgba = (colour: string): [number, number, number, number] => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#000';
      ctx.fillStyle = colour;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return [r!, g!, b!, a! / 255];
    };
    const over = (top: [number, number, number, number], under: [number, number, number]): [number, number, number] => [0, 1, 2].map((i) => top[i]! * top[3] + under[i]! * (1 - top[3])) as [number, number, number];
    const luminance = (c: [number, number, number]): number => {
      const [r, g, b] = c.map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const surface = (el: Element): [number, number, number] => {
      const layers: [number, number, number, number][] = [];
      for (let at: Element | null = el; at; at = at.parentElement) {
        const c = rgba(getComputedStyle(at).backgroundColor);
        if (c[3] > 0) layers.push(c);
        if (c[3] >= 0.999) break;
      }
      let base: [number, number, number] = [255, 255, 255];
      for (const layer of layers.reverse()) base = over(layer, base);
      return base;
    };
    const out: { text: string; ratio: number; need: number; colour: string; on: string }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set<Element>();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = (node.textContent ?? '').trim();
      const el = node.parentElement;
      if (!el || text.length < 2 || seen.has(el)) continue;
      seen.add(el);
      if (el.closest('[aria-hidden="true"], [disabled], [aria-disabled="true"], .sr-only, option, script, style, noscript')) continue;
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none') continue;
      let opacity = 1;
      for (let at: Element | null = el; at; at = at.parentElement) opacity *= Number(getComputedStyle(at).opacity);
      // Text that is deliberately faded marks something inactive; inactive parts are outside the rule.
      if (opacity < 0.99) continue;
      const under = surface(el);
      const ink = over(rgba(style.color), under);
      const [hi, lo] = [luminance(ink), luminance(under)].sort((a, b) => b - a) as [number, number];
      const ratio = (hi + 0.05) / (lo + 0.05);
      const size = Number.parseFloat(style.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      const need = large ? 3 : 4.5;
      if (ratio < need) out.push({ text: text.slice(0, 40), ratio: Math.round(ratio * 100) / 100, need, colour: style.color, on: `rgb(${under.map(Math.round).join(',')})` });
    }
    return out;
  });
}

describe('SPEC-087', () => {
  for (const theme of ['kiln', 'bisque'] as const) {
    test(`text meets the contrast ratio in the ${theme} theme on every screen`, async () => {
      const weak: Record<string, Weak[]> = {};
      for (const screen of [...SCREENS, runPage]) {
        await show(screen, theme);
        const found = await weakText(page);
        if (found.length > 0) weak[screen] = found;
      }
      expect(weak).toEqual({});
    }, 120_000);
  }

  test('every control reached with Tab shows a focus indicator', async () => {
    const missing: string[] = [];
    for (const screen of SCREENS) {
      await show(screen, 'kiln');
      const seen = new Set<string>();
      for (let i = 0; i < 60; i++) {
        await page.keyboard.press('Tab');
        const state = await page.evaluate(() => {
          const el = document.activeElement;
          if (!el || el === document.body) return null;
          const style = getComputedStyle(el);
          const ringed = (s: CSSStyleDeclaration): boolean => (s.outlineStyle !== 'none' && Number.parseFloat(s.outlineWidth) >= 1) || s.boxShadow !== 'none';
          // A control may draw its ring on a wrapper (a search box) instead of on itself.
          const wrapper = el.closest('label, .search');
          // A wire on the canvas is a hairline: focus thickens and recolours the line itself.
          const line = el.closest('g.wire')?.querySelector('.line');
          const thickened = line ? Number.parseFloat(getComputedStyle(line).strokeWidth) >= 3 : false;
          return { name: `${el.tagName.toLowerCase()} ${(el.getAttribute('aria-label') ?? el.textContent ?? el.id ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)}`, visible: ringed(style) || thickened || (wrapper !== null && ringed(getComputedStyle(wrapper))) };
        });
        if (!state || seen.has(state.name)) continue;
        seen.add(state.name);
        if (!state.visible) missing.push(`${screen} :: ${state.name}`);
      }
      expect(seen.size).toBeGreaterThan(5);
    }
    expect(missing).toEqual([]);
  }, 120_000);

  test('with reduced motion requested, nothing animates or eases', async () => {
    for (const screen of ['/', '/workflows/youtube-transcript-analysis', runPage]) {
      await show(screen, 'kiln');
      const longest = await page.evaluate(() => {
        const seconds = (value: string): number => Math.max(0, ...value.split(',').map((part) => (part.trim().endsWith('ms') ? Number.parseFloat(part) / 1000 : Number.parseFloat(part) || 0)));
        let max = 0;
        for (const el of Array.from(document.querySelectorAll('*'))) {
          const style = getComputedStyle(el);
          max = Math.max(max, seconds(style.transitionDuration), style.animationName === 'none' ? 0 : seconds(style.animationDuration));
        }
        return max;
      });
      expect({ screen, longest: longest <= 0.02 }).toEqual({ screen, longest: true });
    }
  }, 60_000);
});
