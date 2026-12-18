<script lang="ts">
  /** What each step of a run did, in the order it ran, with the reason for anything that did not succeed. */
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import type { RunEvent, RunRecord, StepRecord } from '@datakiln/schema';
  import ElementTile from '#lib/components/atoms/ElementTile.svelte';
  import StatusPill from '#lib/components/atoms/StatusPill.svelte';
  import { atomTile } from '#lib/util/chem.ts';
  import { brief, duration } from '#lib/util/format.ts';

  type Props = {
    run: RunRecord;
    events?: RunEvent[];
    /** Called with a node identifier when a step is chosen. */
    onpick?: (node: string) => void;
    selected?: string;
  };
  let { run, events = [], onpick, selected }: Props = $props();

  type Resolved = Extract<RunEvent, { type: 'selector.resolved' }>;
  const resolved = $derived.by(() => {
    const map = new Map<string, Resolved[]>();
    for (const event of events) {
      if (event.type !== 'selector.resolved') continue;
      map.set(event.step, [...(map.get(event.step) ?? []), event]);
    }
    return map;
  });
  const logs = $derived.by(() => {
    const map = new Map<string, Extract<RunEvent, { type: 'log' }>[]>();
    for (const event of events) {
      if (event.type !== 'log' || !event.step) continue;
      map.set(event.step, [...(map.get(event.step) ?? []), event]);
    }
    return map;
  });

  const BARRIER: Record<string, string> = {
    login: 'a sign-in page',
    captcha: 'a human check',
    consent: 'a consent wall',
    rate_limit: 'a rate limit notice',
    access_denied: 'an access-denied page',
  };

  const hasDetail = (step: StepRecord): boolean =>
    step.error !== undefined || step.reason !== undefined || Object.keys(step.outputs ?? {}).length > 0 || resolved.has(step.step) || logs.has(step.step);
  const open = (step: StepRecord): boolean => step.status === 'failed' || step.status === 'running';
</script>

<ol class="timeline" aria-label="Steps of this run">
  {#each run.steps as step, i (step.step)}
    {@const tile = atomTile(step.atom)}
    {@const first = step.group !== undefined && run.steps[i - 1]?.group !== step.group}
    <li class:grouped={step.group !== undefined} class:picked={selected === step.node} data-step={step.step} data-status={step.status}>
      {#if first}<p class="group-name mono">{step.molecule ?? step.group}</p>{/if}
      <details open={open(step)}>
        <summary class:inert={!hasDetail(step)}>
          <span class="caret"><ChevronRight size={14} /></span>
          <ElementTile symbol={tile.symbol} number={tile.number} family={tile.family} size="xs" />
          <span class="label">
            <span class="name">{step.label}</span>
            <span class="mono dim id">{step.step}</span>
          </span>
          <span class="facts mono">
            {#if step.attempts > 1}<span>{step.attempts} attempts</span>{/if}
            {#if step.duration_ms !== undefined}<span>{duration(step.duration_ms)}</span>{/if}
          </span>
          <StatusPill status={step.status} compact />
        </summary>
        {#if hasDetail(step)}
          <div class="detail">
            {#if step.error}
              <div class="error" role="alert">
                <p><code>{step.error.code}</code> {step.error.message}</p>
                {#if step.error.hint}<p class="hint">{step.error.hint}</p>{/if}
                {#if step.error.code === 'SELECTOR_NOT_FOUND'}
                  {#if step.error.candidates?.length}
                    <p class="hint">Tried, in order:</p>
                    <ul class="tried mono">{#each step.error.candidates as c (c)}<li>{c}</li>{/each}</ul>
                  {/if}
                  {#if step.error.key}
                    <a class="repair" href="/selectors?key={encodeURIComponent(step.error.key)}{step.error.url ? `&url=${encodeURIComponent(step.error.url)}` : ''}">Repair {step.error.key} in the selector lab</a>
                  {/if}
                {:else if step.error.code === 'BLOCKED'}
                  <p class="hint">
                    The page showed {BARRIER[step.error.barrier ?? ''] ?? 'a barrier'}. DataKiln stops at barriers and never tries to get around them. Open the browser session from Settings, complete it yourself, then run again.
                  </p>
                  <a class="repair" href="/settings#sessions">Open sessions</a>
                {/if}
                {#if step.error.url}<p class="hint mono">{step.error.url}</p>{/if}
              </div>
            {/if}
            {#if step.reason}<p class="reason">Skipped: {step.reason}</p>{/if}
            {#each resolved.get(step.step) ?? [] as r (r.seq)}
              <p class="selector" class:fallback={r.fallback}>
                {r.key ?? 'Selector'} matched alternative {r.index + 1}{r.tried.length > 0 ? ` after ${r.tried.length} missed` : ''}: <code>{r.candidate}</code>
                {#if r.fallback && r.key}<a href="/selectors?key={encodeURIComponent(r.key)}">Review</a>{/if}
              </p>
            {/each}
            {#each logs.get(step.step) ?? [] as l (l.seq)}<p class="log {l.level} mono">{l.message}</p>{/each}
            {#if Object.keys(step.outputs ?? {}).length > 0}
              <dl class="outputs">
                {#each Object.entries(step.outputs ?? {}) as [name, value] (name)}
                  <dt class="mono">{name}</dt>
                  <dd class="mono">{brief(value, 600) || '(empty)'}</dd>
                {/each}
              </dl>
            {/if}
            {#if onpick}<button type="button" class="jump" onclick={() => onpick(step.node)}>Show this step on the canvas</button>{/if}
          </div>
        {/if}
      </details>
    </li>
  {:else}
    <li class="none">The plan for this run had no steps.</li>
  {/each}
</ol>

<style>
  .timeline {
    display: grid;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li.grouped {
    margin-left: 10px;
    padding-left: 10px;
    border-left: 2px solid var(--line-strong);
  }
  li.picked summary {
    background: var(--ember-soft);
  }
  .group-name {
    padding: 8px 0 4px;
    font-size: var(--text-xs);
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--ink-3);
  }
  summary {
    display: grid;
    grid-template-columns: 14px auto minmax(0, 1fr) auto auto;
    align-items: center;
    gap: var(--s-3);
    padding: 6px 8px;
    border-radius: var(--r-2);
    cursor: pointer;
    list-style: none;
    transition: background-color var(--fast) var(--ease);
  }
  summary::-webkit-details-marker {
    display: none;
  }
  summary:hover {
    background: var(--bg-2);
  }
  summary.inert {
    cursor: default;
  }
  summary.inert .caret {
    visibility: hidden;
  }
  .caret {
    display: grid;
    color: var(--ink-3);
    transition: rotate var(--fast) var(--ease);
  }
  details[open] > summary .caret {
    rotate: 90deg;
  }
  .label {
    display: flex;
    align-items: baseline;
    gap: var(--s-2);
    min-width: 0;
  }
  .name {
    flex: 0 1 auto;
    min-width: 6ch;
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .id {
    flex: 0 50 auto;
    min-width: 0;
    overflow: hidden;
    font-size: var(--text-xs);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .facts {
    display: flex;
    gap: var(--s-3);
    font-size: var(--text-xs);
    color: var(--ink-3);
    white-space: nowrap;
  }
  li[data-status='running'] .name {
    color: var(--ember);
  }
  li[data-status='skipped'] .name,
  li[data-status='waiting'] .name {
    color: var(--ink-3);
  }
  .detail {
    display: grid;
    gap: var(--s-2);
    margin: 2px 0 8px 34px;
    padding: 10px 12px;
    border-left: 2px solid var(--line-strong);
    font-size: var(--text-sm);
  }
  .error {
    display: grid;
    gap: 6px;
    padding: 10px 12px;
    border: 1px solid color-mix(in oklch, var(--bad) 55%, transparent);
    border-radius: var(--r-2);
    background: color-mix(in oklch, var(--bad) 10%, transparent);
  }
  .error code {
    margin-right: 6px;
    font-weight: 600;
    color: var(--bad);
  }
  .hint {
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }
  .tried {
    display: grid;
    gap: 2px;
    margin: 0;
    padding-left: 18px;
    font-size: var(--text-xs);
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }
  .repair {
    justify-self: start;
    font-weight: 600;
    color: var(--ember);
  }
  .reason {
    color: var(--ink-2);
  }
  .selector {
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }
  .selector.fallback {
    color: var(--warn);
  }
  .selector a {
    margin-left: 6px;
    color: var(--ember);
  }
  .log {
    font-size: var(--text-xs);
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }
  .log.warn {
    color: var(--warn);
  }
  .log.error {
    color: var(--bad);
  }
  .outputs {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 4px var(--s-3);
    margin: 0;
    font-size: var(--text-xs);
  }
  .outputs dt {
    color: var(--glaze);
  }
  .outputs dd {
    margin: 0;
    color: var(--ink-2);
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  .jump {
    justify-self: start;
    padding: 0;
    border: 0;
    background: none;
    color: var(--ember);
    font-size: var(--text-sm);
  }
  .jump:hover {
    text-decoration: underline;
  }
  .none {
    color: var(--ink-3);
  }
</style>
