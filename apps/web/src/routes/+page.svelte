<script lang="ts">
  import ArrowRight from '@lucide/svelte/icons/arrow-right';
  import Check from '@lucide/svelte/icons/check';
  import Minus from '@lucide/svelte/icons/minus';
  import Plus from '@lucide/svelte/icons/plus';
  import { type QueueState, type RunSummary, type WorkflowSummary, ATOM_IDS, FAMILIES } from '@datakiln/schema';
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { newWorkflow } from '#lib/actions.ts';
  import { api } from '#lib/api.ts';
  import Button from '#lib/components/atoms/Button.svelte';
  import Formula from '#lib/components/atoms/Formula.svelte';
  import StatusPill from '#lib/components/atoms/StatusPill.svelte';
  import PeriodicTable from '#lib/components/organisms/PeriodicTable.svelte';
  import { library } from '#lib/state/library.svelte.ts';
  import { ago, duration, plural } from '#lib/util/format.ts';

  let workflows = $state<WorkflowSummary[]>([]);
  let runs = $state<RunSummary[]>([]);
  let queue = $state<QueueState | null>(null);
  let loaded = $state(false);
  let picked = $state('');

  const busy = $derived((queue?.active.length ?? 0) + (queue?.queued.length ?? 0) > 0);
  const recent = $derived([...workflows].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 4));
  const PROVIDERS: { id: 'gemini' | 'anthropic' | 'openai_compatible' | 'practice'; name: string; env: string }[] = [
    { id: 'gemini', name: 'Gemini', env: 'GEMINI_API_KEY' },
    { id: 'anthropic', name: 'Claude', env: 'ANTHROPIC_API_KEY' },
    { id: 'openai_compatible', name: 'OpenAI-compatible', env: 'OPENAI_API_KEY' },
    { id: 'practice', name: 'Practice model', env: 'needs no key' },
  ];

  async function refresh(): Promise<void> {
    try {
      [workflows, runs, queue] = await Promise.all([api.workflows(), api.runs({ limit: 6 }), api.queue()]);
    } catch {
      // The shell reports a service that is not answering.
    } finally {
      loaded = true;
    }
  }

  onMount(() => {
    void refresh();
    const timer = setInterval(() => {
      if (busy && document.visibilityState === 'visible') void refresh();
    }, 1500);
    return () => clearInterval(timer);
  });

  $effect(() => {
    if (picked) void goto(`/library?atom=${encodeURIComponent(picked)}`);
  });
</script>

<svelte:head><title>DataKiln</title></svelte:head>

<div class="page">
  <header class="hero">
    <div class="copy">
      <p class="eyebrow">DataKiln workbench</p>
      <h1>Link page actions into scripts <em>you can fire again.</em></h1>
      <p class="lede">
        Open, click, type, wait, read, shape, export. Chain the steps once, save the progression, and run it whenever you need it. No model sits in the loop unless a step calls one.
      </p>
      <div class="cta">
        <Button variant="primary" onclick={() => newWorkflow()}><Plus size={15} />New workflow</Button>
        <Button href="/workflows">Open a workflow<ArrowRight size={15} /></Button>
      </div>
    </div>
    <div class="mini">
      <PeriodicTable compact bind:selected={picked} />
      <a class="mini-cap mono" href="/library">{ATOM_IDS.length} primitives · {FAMILIES.length} families · open the library</a>
    </div>
  </header>

  <section class="ladder" aria-label="How a workflow is built">
    <a href="/library">
      <span class="step mono">01</span>
      <span class="big">{ATOM_IDS.length}</span>
      <span class="what">Atoms</span>
      <span class="why">One action each. The executor implements exactly this list.</span>
    </a>
    <a href="/library#molecules">
      <span class="step mono">02</span>
      <span class="big">{library.molecules.length}</span>
      <span class="what">Molecules</span>
      <span class="why">Saved sequences of atoms with parameters, reused as one step.</span>
    </a>
    <a href="/workflows">
      <span class="step mono">03</span>
      <span class="big">{workflows.length}</span>
      <span class="what">Workflows</span>
      <span class="why">Atoms and molecules wired together, with inputs and files out.</span>
    </a>
  </section>

  <div class="cols">
    <section aria-labelledby="floor-title">
      <div class="section-head">
        <h2 id="floor-title">On the floor</h2>
        <a href="/runs">All runs</a>
      </div>
      {#if queue && busy}
        <ul class="rows">
          {#each [...queue.active, ...queue.queued] as run (run.id)}
            <li>
              <StatusPill status={run.status} />
              <a href="/runs/{run.id}">{run.workflow.name}</a>
              <span class="mono dim">{run.steps.succeeded}/{run.steps.total} steps</span>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="idle">The kiln is idle. {queue ? `Up to ${plural(queue.max, 'run')} at once.` : ''}</p>
      {/if}

      <h3>Recent runs</h3>
      {#if loaded && runs.length === 0}
        <p class="dim">Nothing has run yet.</p>
      {:else}
        <ul class="rows">
          {#each runs as run (run.id)}
            <li>
              <StatusPill status={run.status} compact />
              <a href="/runs/{run.id}">{run.workflow.name}</a>
              <span class="mono dim">{ago(run.started_at ?? run.created_at)}{run.duration_ms !== undefined ? ` · ${duration(run.duration_ms)}` : ''}</span>
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    <section aria-labelledby="recent-title">
      <div class="section-head">
        <h2 id="recent-title">Recently edited</h2>
        <a href="/workflows">All workflows</a>
      </div>
      {#if loaded && recent.length === 0}
        <p class="dim">No workflows yet. The included examples can be restored from <a href="/settings#examples">Settings</a>.</p>
      {:else}
        <ul class="cards">
          {#each recent as w (w.id)}
            <li>
              <a href="/workflows/{w.id}">
                <span class="name">{w.name}</span>
                <Formula value={w.formula || 'no steps'} max={10} />
                <span class="mono dim">{plural(w.nodes, 'step')} · edited {ago(w.updated_at)}</span>
              </a>
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    <section aria-labelledby="service-title">
      <div class="section-head">
        <h2 id="service-title">Service</h2>
        <a href="/settings">Settings</a>
      </div>
      {#if library.service}
        <ul class="providers" aria-label="Model providers">
          {#each PROVIDERS as p (p.id)}
            <li class:ready={library.service.providers[p.id]}>
              <span class="mark">{#if library.service.providers[p.id]}<Check size={13} />{:else}<Minus size={13} />{/if}</span>
              <span>{p.name}</span>
              <span class="mono dim">{library.service.providers[p.id] ? 'ready' : `set ${p.env}`}</span>
            </li>
          {/each}
        </ul>
        <dl class="about">
          <dt>Address</dt>
          <dd class="mono">{library.service.origin}{library.service.loopback_only ? ' · this computer only' : ' · reachable from the network'}</dd>
          <dt>Data</dt>
          <dd class="mono">{library.service.data_dir}</dd>
          <dt>Version</dt>
          <dd class="mono">{library.service.version} · registry {library.service.registry_hash.slice(0, 12)}</dd>
        </dl>
        <p class="practice">Try a run without signing in anywhere: the <a href="/practice" target="_blank" rel="noopener">practice pages</a> stand in for the live sites when a run uses the Practice profile.</p>
      {:else}
        <p class="dim">{library.error ? 'The service is not answering.' : 'Connecting…'}</p>
      {/if}
    </section>
  </div>
</div>

<style>
  .page {
    display: grid;
    gap: var(--s-7);
    max-width: 1320px;
    margin: 0 auto;
    padding: var(--s-7) var(--s-6) var(--s-8);
  }
  .hero {
    display: grid;
    grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
    gap: var(--s-7);
    align-items: center;
  }
  .copy {
    display: grid;
    gap: var(--s-4);
  }
  h1 {
    max-width: 16ch;
    font-size: clamp(2.2rem, 4.6vw, 3.9rem);
    line-height: 0.98;
    letter-spacing: -0.045em;
  }
  h1 em {
    font-style: normal;
    color: var(--ember);
  }
  .lede {
    max-width: 54ch;
    font-size: var(--text-lg);
    color: var(--ink-2);
  }
  .cta {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
    margin-top: var(--s-2);
  }
  .mini {
    position: relative;
    display: grid;
    gap: var(--s-3);
    padding: var(--s-4);
    border: 1px solid var(--line);
    border-radius: var(--r-3);
    background:
      radial-gradient(420px 220px at 100% 0%, var(--ember-soft), transparent 70%),
      var(--bg-1);
    rotate: 1.2deg;
    transition:
      rotate var(--base) var(--ease),
      border-color var(--fast) var(--ease);
  }
  .mini:hover {
    rotate: 0deg;
    border-color: var(--line-strong);
  }
  .mini-cap {
    font-size: var(--text-xs);
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--ink-3);
    text-decoration: none;
  }
  .mini-cap:hover {
    color: var(--ember);
  }
  .ladder {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    border: 1px solid var(--line);
    border-radius: var(--r-3);
    overflow: hidden;
  }
  .ladder a {
    position: relative;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 0 var(--s-4);
    align-items: baseline;
    padding: var(--s-5);
    background: var(--bg-1);
    color: inherit;
    text-decoration: none;
    transition: background-color var(--fast) var(--ease);
  }
  .ladder a + a {
    border-left: 1px solid var(--line);
  }
  .ladder a:hover {
    background: var(--bg-2);
  }
  .step {
    grid-column: 1 / -1;
    font-size: var(--text-xs);
    color: var(--ink-3);
  }
  .big {
    grid-row: span 2;
    font: 700 3.4rem / 1 var(--font-display);
    letter-spacing: -0.05em;
    color: var(--ember);
  }
  .what {
    font: 600 var(--text-xl) / 1.2 var(--font-display);
  }
  .why {
    font-size: var(--text-sm);
    color: var(--ink-2);
  }
  .cols {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--s-6);
    align-items: start;
  }
  section {
    display: grid;
    gap: var(--s-3);
    min-width: 0;
  }
  .section-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    padding-bottom: var(--s-2);
    border-bottom: 1px solid var(--line);
  }
  h2 {
    font-size: var(--text-lg);
  }
  .section-head a {
    font-size: var(--text-sm);
    color: var(--ember);
  }
  h3 {
    margin-top: var(--s-3);
    font: 600 var(--text-xs) / 1 var(--font-mono);
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--ink-3);
  }
  .idle {
    color: var(--ink-2);
  }
  .rows,
  .cards,
  .providers {
    display: grid;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .rows li {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--s-3);
    min-height: 34px;
    font-size: var(--text-sm);
  }
  .rows a {
    overflow: hidden;
    color: var(--ink);
    font-weight: 600;
    text-decoration: none;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .rows a:hover {
    color: var(--ember);
  }
  .rows .mono {
    font-size: var(--text-xs);
  }
  .cards {
    gap: var(--s-2);
  }
  .cards a {
    display: grid;
    gap: 3px;
    padding: var(--s-3) var(--s-4);
    border: 1px solid var(--line);
    border-radius: var(--r-2);
    background: var(--bg-1);
    color: inherit;
    text-decoration: none;
    transition: border-color var(--fast) var(--ease);
  }
  .cards a:hover {
    border-color: var(--ember);
  }
  .cards .name {
    font-weight: 600;
  }
  .cards .mono {
    font-size: var(--text-xs);
  }
  .providers li {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--s-2);
    min-height: 30px;
    font-size: var(--text-sm);
    color: var(--ink-2);
  }
  .providers .mono {
    font-size: var(--text-xs);
  }
  .mark {
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: var(--bg-3);
    color: var(--ink-3);
  }
  .providers .ready {
    color: var(--ink);
  }
  .ready .mark {
    background: color-mix(in oklch, var(--ok) 20%, transparent);
    color: var(--ok);
  }
  .about {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 4px var(--s-4);
    margin: var(--s-2) 0 0;
    font-size: var(--text-xs);
  }
  .about dt {
    color: var(--ink-3);
  }
  .about dd {
    margin: 0;
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }
  .practice {
    font-size: var(--text-sm);
    color: var(--ink-2);
  }
  .practice a,
  .dim a {
    color: var(--ember);
  }
  @media (max-width: 1080px) {
    .hero,
    .cols {
      grid-template-columns: minmax(0, 1fr);
    }
    .mini {
      rotate: 0deg;
    }
  }
  @media (max-width: 760px) {
    .page {
      padding: var(--s-5) var(--s-4) var(--s-7);
      gap: var(--s-6);
    }
    .ladder {
      grid-template-columns: minmax(0, 1fr);
    }
    .ladder a + a {
      border-left: 0;
      border-top: 1px solid var(--line);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .mini {
      rotate: 0deg;
    }
  }
</style>
