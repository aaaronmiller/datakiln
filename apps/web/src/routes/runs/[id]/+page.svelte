<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import Play from '@lucide/svelte/icons/play';
  import Square from '@lucide/svelte/icons/square';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import type { ArtifactRecord } from '@datakiln/schema';
  import { onDestroy } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { api, describeProblem } from '#lib/api.ts';
  import Button from '#lib/components/atoms/Button.svelte';
  import Spinner from '#lib/components/atoms/Spinner.svelte';
  import StatusPill from '#lib/components/atoms/StatusPill.svelte';
  import ArtifactList from '#lib/components/molecules/ArtifactList.svelte';
  import Dialog from '#lib/components/molecules/Dialog.svelte';
  import EmptyState from '#lib/components/molecules/EmptyState.svelte';
  import ArtifactReader from '#lib/components/organisms/ArtifactReader.svelte';
  import RunTimeline from '#lib/components/organisms/RunTimeline.svelte';
  import { RunWatch } from '#lib/state/run-watch.svelte.ts';
  import { toasts } from '#lib/state/toasts.svelte.ts';
  import { brief, clock, dateTime, duration, plural } from '#lib/util/format.ts';

  const watch = new RunWatch();
  let tab = $state<'files' | 'inputs' | 'events'>('files');
  let chosen = $state<string | null>(null);
  let deleteOpen = $state(false);
  let rerunning = $state(false);

  const id = $derived(page.params.id ?? '');
  const run = $derived(watch.run);
  const artifact = $derived<ArtifactRecord | undefined>(run ? (run.artifacts.find((a) => a.name === chosen) ?? run.artifacts.at(-1)) : undefined);
  const counts = $derived.by(() => {
    const steps = run?.steps ?? [];
    return { total: steps.length, done: steps.filter((s) => s.status === 'succeeded').length, failed: steps.filter((s) => s.status === 'failed').length, skipped: steps.filter((s) => s.status === 'skipped').length };
  });
  const progress = $derived(counts.total === 0 ? 0 : Math.round(((counts.done + counts.failed + counts.skipped) / counts.total) * 100));

  $effect(() => {
    chosen = page.url.searchParams.get('file');
    void watch.open(id);
  });
  onDestroy(() => watch.close());

  async function again(): Promise<void> {
    if (!run || rerunning) return;
    rerunning = true;
    try {
      const { run: next } = await api.startRun({ workflow_id: run.workflow.id, inputs: run.inputs, profile: run.profile, session: run.session || undefined, trigger: 'workbench' });
      await goto(`/runs/${next.id}`);
    } catch (err) {
      toasts.bad(describeProblem(err));
    } finally {
      rerunning = false;
    }
  }

  async function remove(): Promise<void> {
    if (!run) return;
    try {
      await api.deleteRun(run.id);
      toasts.ok('The run and its files were deleted.');
      await goto('/runs');
    } catch (err) {
      toasts.bad(describeProblem(err));
    }
  }
</script>

<svelte:head><title>{run ? `${run.workflow.name} · run` : 'Run'} · DataKiln</title></svelte:head>

{#if watch.status === 'loading'}
  <div class="center"><Spinner label="Opening the run" /></div>
{:else if watch.status !== 'ready' || !run}
  <div class="center">
    <EmptyState title={watch.status === 'missing' ? 'No run has this address' : 'The run could not be opened'}>
      {watch.status === 'missing' ? 'It may have been deleted.' : watch.problem}
      {#snippet actions()}<Button variant="primary" href="/runs">All runs</Button>{/snippet}
    </EmptyState>
  </div>
{:else}
  <div class="page" data-run={run.id} data-status={run.status}>
    <header class="head">
      <div class="lead">
        <Button href="/runs" variant="ghost" size="sm" label="Back to all runs"><ArrowLeft size={16} /></Button>
        <div>
          <p class="eyebrow">Run</p>
          <h1>{run.workflow.name}</h1>
        </div>
        <StatusPill status={run.status} />
      </div>
      <div class="acts" data-print="hide">
        {#if run.origin === 'stored'}<Button href="/workflows/{run.workflow.id}">Open workflow</Button>{/if}
        {#if watch.live}
          <Button variant="danger" onclick={() => watch.cancel()}><Square size={14} />Cancel</Button>
        {:else}
          {#if run.origin === 'stored'}<Button variant="primary" onclick={again} loading={rerunning}><Play size={14} />Run again</Button>{/if}
          <Button variant="ghost" label="Delete this run" onclick={() => (deleteOpen = true)}><Trash2 size={16} /></Button>
        {/if}
      </div>
    </header>

    <dl class="facts">
      <div><dt>Started</dt><dd>{dateTime(run.started_at ?? run.created_at)}</dd></div>
      <div><dt>Took</dt><dd class="mono">{duration(run.duration_ms) || (watch.live ? 'in progress' : '')}</dd></div>
      <div><dt>Steps</dt><dd class="mono">{counts.done}/{counts.total}{counts.failed ? ` · ${counts.failed} failed` : ''}{counts.skipped ? ` · ${counts.skipped} skipped` : ''}</dd></div>
      <div><dt>Profile</dt><dd class="mono">{run.profile || 'live'}</dd></div>
      <div><dt>Session</dt><dd class="mono">{run.session || 'fresh'}</dd></div>
      <div><dt>Document</dt><dd class="mono">{run.origin === 'stored' ? `revision ${run.workflow.revision}` : run.origin === 'molecule' ? 'molecule tried alone' : 'unsaved document'}</dd></div>
      <div><dt>Started by</dt><dd class="mono">{run.trigger}</dd></div>
      <div><dt>Run</dt><dd class="mono">{run.id}</dd></div>
    </dl>

    {#if watch.live}
      <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={progress} aria-label="Steps finished"><span style:width="{progress}%"></span></div>
    {/if}

    {#if run.error}
      <div class="failure" role="alert">
        <p><code>{run.error.code}</code> {run.error.message}</p>
        {#if run.error.hint}<p class="hint">{run.error.hint}</p>{/if}
        {#if run.error.step}<p class="hint">At step <span class="mono">{run.error.step}</span>{run.error.attempts && run.error.attempts > 1 ? ` after ${run.error.attempts} attempts` : ''}.</p>{/if}
      </div>
    {/if}

    <div class="grid">
      <section aria-label="Timeline">
        <h2>What ran</h2>
        <RunTimeline {run} events={watch.events} />
      </section>

      <section aria-label="Results">
        <div class="tabs" role="tablist" aria-label="Results">
          <button type="button" role="tab" aria-selected={tab === 'files'} onclick={() => (tab = 'files')}>Files <span class="mono">{run.artifacts.length}</span></button>
          <button type="button" role="tab" aria-selected={tab === 'inputs'} onclick={() => (tab = 'inputs')}>Inputs <span class="mono">{Object.keys(run.inputs).length}</span></button>
          <button type="button" role="tab" aria-selected={tab === 'events'} onclick={() => (tab = 'events')}>Events <span class="mono">{watch.events.length}</span></button>
        </div>

        {#if tab === 'files'}
          <ArtifactList runId={run.id} artifacts={run.artifacts} selected={artifact?.name} onpick={(a) => (chosen = a.name)} />
          {#if artifact}<div class="panel reader"><ArtifactReader runId={run.id} {artifact} /></div>{/if}
        {:else if tab === 'inputs'}
          {#if Object.keys(run.inputs).length === 0}
            <p class="dim">This run was given no inputs.</p>
          {:else}
            <dl class="inputs">
              {#each Object.entries(run.inputs) as [name, value] (name)}
                <dt class="mono">{name}</dt>
                <dd class="mono">{typeof value === 'string' ? value : JSON.stringify(value)}</dd>
              {/each}
            </dl>
          {/if}
        {:else}
          <p class="dim small">The run's own record, oldest first. {plural(watch.events.length, 'event')}.</p>
          <ol class="events">
            {#each watch.events as event (event.seq)}
              <li>
                <span class="mono dim">{clock(event.ts)}</span>
                <span class="mono type">{event.type}</span>
                <span class="what">
                  {#if 'step' in event && event.step}<span class="mono">{event.step}</span>{/if}
                  {#if event.type === 'log'}{event.message}
                  {:else if event.type === 'step.failed' || event.type === 'step.retrying'}{event.error.code}: {brief(event.error.message, 160)}
                  {:else if event.type === 'selector.resolved'}{event.candidate}{event.fallback ? ' (fallback)' : ''}
                  {:else if event.type === 'artifact.created'}{event.artifact.name}
                  {:else if event.type === 'step.skipped'}{event.reason}
                  {:else if event.type === 'run.finished'}{event.status}{/if}
                </span>
              </li>
            {/each}
          </ol>
        {/if}
      </section>
    </div>
  </div>

  <Dialog bind:open={deleteOpen} title="Delete this run?" description="Its record, events and files are removed from the data folder.">
    <p>Files already copied to the notes folder are not touched.</p>
    {#snippet footer()}
      <Button onclick={() => (deleteOpen = false)}>Cancel</Button>
      <Button variant="danger" onclick={remove}><Trash2 size={15} />Delete</Button>
    {/snippet}
  </Dialog>
{/if}

<style>
  .center {
    display: grid;
    place-items: center;
    height: 100%;
    padding: var(--s-6);
  }
  .page {
    display: grid;
    gap: var(--s-5);
    max-width: 1360px;
    margin: 0 auto;
    padding: var(--s-5) var(--s-6) var(--s-8);
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-4);
  }
  .lead {
    display: flex;
    align-items: center;
    gap: var(--s-3);
    min-width: 0;
  }
  h1 {
    font-size: var(--text-2xl);
    letter-spacing: -0.03em;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
  }
  .facts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: 1px;
    margin: 0;
    overflow: hidden;
    border: 1px solid var(--line);
    border-radius: var(--r-3);
    background: var(--line);
  }
  .facts div {
    display: grid;
    gap: 4px;
    padding: var(--s-3) var(--s-4);
    background: var(--bg-1);
  }
  .facts dt {
    font: 500 var(--text-xs) / 1 var(--font-mono);
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--ink-3);
  }
  .facts dd {
    margin: 0;
    font-size: var(--text-sm);
    overflow-wrap: anywhere;
  }
  .bar {
    height: 4px;
    overflow: hidden;
    border-radius: var(--r-pill);
    background: var(--bg-3);
  }
  .bar span {
    display: block;
    height: 100%;
    background: linear-gradient(90deg, var(--ember-strong), var(--ember));
    box-shadow: 0 0 12px var(--ember);
    transition: width var(--base) var(--ease);
  }
  .failure {
    display: grid;
    gap: 6px;
    padding: var(--s-3) var(--s-4);
    border: 1px solid color-mix(in oklch, var(--bad) 55%, transparent);
    border-radius: var(--r-2);
    background: color-mix(in oklch, var(--bad) 10%, transparent);
  }
  .failure code {
    margin-right: 6px;
    font-weight: 600;
    color: var(--bad);
  }
  .hint {
    color: var(--ink-2);
  }
  .grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr);
    gap: var(--s-6);
    align-items: start;
  }
  section {
    display: grid;
    gap: var(--s-3);
    min-width: 0;
  }
  h2 {
    font: 600 var(--text-xs) / 1 var(--font-mono);
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--ink-2);
    min-height: 34px;
    display: flex;
    align-items: center;
  }
  .tabs {
    display: flex;
    gap: 2px;
    border-bottom: 1px solid var(--line);
  }
  .tabs button {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 34px;
    padding: 0 12px;
    border: 0;
    border-bottom: 2px solid transparent;
    background: none;
    color: var(--ink-2);
    font-weight: 600;
    font-size: var(--text-sm);
  }
  .tabs button:hover {
    color: var(--ink);
  }
  .tabs button[aria-selected='true'] {
    color: var(--ink);
    border-bottom-color: var(--ember);
  }
  .tabs .mono {
    padding: 2px 7px;
    border-radius: var(--r-pill);
    background: var(--bg-3);
    font-size: var(--text-xs);
    font-weight: 500;
  }
  .reader {
    padding: var(--s-4) var(--s-5);
  }
  .inputs {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 6px var(--s-4);
    margin: 0;
    font-size: var(--text-sm);
  }
  .inputs dt {
    color: var(--glaze);
  }
  .inputs dd {
    margin: 0;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  .small {
    font-size: var(--text-sm);
  }
  .events {
    display: grid;
    gap: 1px;
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: var(--text-xs);
  }
  .events li {
    display: grid;
    grid-template-columns: 64px 132px minmax(0, 1fr);
    gap: var(--s-3);
    padding: 4px 6px;
    border-radius: var(--r-1);
  }
  .events li:hover {
    background: var(--bg-2);
  }
  .type {
    color: var(--glaze);
  }
  .what {
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }
  .what .mono {
    margin-right: 6px;
    color: var(--ink);
  }
  @media (max-width: 1080px) {
    .grid {
      grid-template-columns: minmax(0, 1fr);
    }
    .page {
      padding: var(--s-4);
    }
  }
</style>
