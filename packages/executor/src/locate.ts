/**
 * Key resolution: try a target's alternatives in priority order until one
 * matches, and say which one was used.
 */
import type { Locator, Page } from 'playwright';
import { KilnError } from './errors.ts';

export interface LocateRequest {
  candidates: readonly string[];
  /** Epoch milliseconds after which the search gives up. */
  deadline: number;
  state: 'attached' | 'visible';
  signal?: AbortSignal;
  /** How long a later alternative waits for an earlier one to appear before it is accepted. */
  graceMs?: number;
  pollMs?: number;
}

export type LocateOutcome =
  | { found: true; locator: Locator; candidate: string; index: number; count: number; tried: string[] }
  | { found: false; tried: string[]; invalid: string[] };

async function matches(page: Page, selector: string, state: 'attached' | 'visible'): Promise<number> {
  const locator = page.locator(selector);
  const count = await locator.count();
  if (count === 0 || state === 'attached') return count;
  return (await locator.first().isVisible()) ? count : 0;
}

export async function locate(page: Page, request: LocateRequest): Promise<LocateOutcome> {
  const { candidates, deadline, state, signal } = request;
  const grace = request.graceMs ?? 400;
  const poll = request.pollMs ?? 100;
  const invalid = new Set<string>();
  let fallbackSince: number | null = null;
  for (;;) {
    if (signal?.aborted) throw new KilnError('CANCELLED', 'The run was cancelled.');
    let best: { index: number; count: number } | null = null;
    for (let i = 0; i < candidates.length; i++) {
      const selector = candidates[i]!;
      if (invalid.has(selector)) continue;
      try {
        const count = await matches(page, selector, state);
        if (count > 0) {
          best = { index: i, count };
          break;
        }
      } catch (err) {
        const message = (err as Error).message ?? '';
        if (/Target (page|closed)|has been closed|disconnected/i.test(message)) throw err;
        if (/selector|parse|Unexpected token|Unknown engine|Malformed/i.test(message)) invalid.add(selector);
      }
    }
    const now = performance.now();
    if (best) {
      const earlierStillPossible = candidates.slice(0, best.index).some((c) => !invalid.has(c));
      if (best.index === 0 || !earlierStillPossible) return done(page, candidates, best);
      fallbackSince ??= now;
      if (now - fallbackSince >= grace || now + poll >= deadline) return done(page, candidates, best);
    } else {
      fallbackSince = null;
      if (invalid.size === candidates.length) return { found: false, tried: [...candidates], invalid: [...invalid] };
      if (now >= deadline) return { found: false, tried: [...candidates], invalid: [...invalid] };
    }
    await new Promise((resolve) => setTimeout(resolve, Math.max(10, Math.min(poll, deadline - now))));
  }
}

function done(page: Page, candidates: readonly string[], best: { index: number; count: number }): LocateOutcome {
  const candidate = candidates[best.index]!;
  return {
    found: true,
    locator: page.locator(candidate),
    candidate,
    index: best.index,
    count: best.count,
    tried: candidates.slice(0, best.index),
  };
}

/** Count the matches of each alternative on the current page, without waiting. */
export async function probe(page: Page, candidates: readonly string[]): Promise<{ candidate: string; count: number; visible: number; error?: string }[]> {
  const out: { candidate: string; count: number; visible: number; error?: string }[] = [];
  for (const candidate of candidates) {
    try {
      const locator = page.locator(candidate);
      const count = await locator.count();
      let visible = 0;
      for (let i = 0; i < Math.min(count, 50); i++) if (await locator.nth(i).isVisible()) visible++;
      out.push({ candidate, count, visible });
    } catch (err) {
      out.push({ candidate, count: 0, visible: 0, error: ((err as Error).message ?? 'Invalid selector').split('\n')[0] });
    }
  }
  return out;
}
