<script lang="ts">
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import type { QueueState, RunStatus, RunSummary } from '@datakiln/schema';
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { api, describeProblem } from '#lib/api.ts';
  import Button from '#lib/components/atoms/Button.svelte';
  import Spinner from '#lib/components/atoms/Spinner.svelte';
  import StatusPill from '#lib/components/atoms/StatusPill.svelte';
  import Dialog from '#lib/components/molecules/Dialog.svelte';
  import EmptyState from '#lib/components/molecules/EmptyState.svelte';
  import PageHeader from '#lib/components/molecules/PageHeader.svelte';
  import { toasts } from '#lib/state/toasts.svelte.ts';
  import { ago, dateTime, duration, plural } from '#lib/util/format.ts';

  const STATUSES: (RunStatus | '')[] = ['', 'running', 'queued', 'succeeded', 'failed', 'cancelled', 'interrupted'];

  let runs = $state<RunSummary[]>([]);
  let queue = $state<QueueState | null>(null);
  let loading = $state(true);
  let problem = $state<string | null>(null);
  let status = $state<RunStatus | ''>('');
  let deleting = $state<RunSummary | null>(null);
  let deleteOpen = $state(false);

  const workflow = $derived(page.url.searchParams.get('workflow') ?? '');
  const busy = $derived(runs.some((r) => r.status === 'running' || r.status === 'queued'));

  async function refresh(): Promise<void> {
    try {
      const query: { workflow?: string; status?: string; limit: number } = { limit: 200 };
      if (workflow) query.workflow = workflow;
      if (status) query.status = status;
      [runs, queue] = await Promise.all([api.runs(query), api.queue()]);
      problem = null;
    } catch (err) {
      problem = describeProblem(err);
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    void workflow;
    void status;
    void refresh();
  });

  onMount(() => {
    const timer = setInterval(() => {
      if (busy && document.visibilityState === 'visible') void refresh();
    }, 1500);
    return () => clearInterval(timer);
  });

  async function remove(): Promise<void> {
    if (!deleting) return;
    try {
      await api.deleteRun(deleting.id);
      deleteOpen = false;
      toasts.ok('The run and its files were deleted.');
      await refresh();
    } catch (err) {
      toasts.bad(describeProblem(err));
    }
  }
</script>

<svelte:head><title>Runs · DataKiln</title></svelte:head>

<div class="page">
  <PageHeader eyebrow="Firings" title="Runs" lede="Every run keeps its plan, its events and its files, so a result can always be traced back to the steps that produced it.">
    {#snippet actions()}
      {#if queue}<span class="queue mono" title="Runs that share a browser session wait for each other.">{queue.active.length} of {queue.max} running · {queue.queued.length} queued</span>{/if}
    {/snippet}
  </PageHeader>

  <div class="filters" role="group" aria-label="Filter by state" data-print="hide">
    {#each STATUSES as s (s)}
      <button type="button" aria-pressed={status === s} onclick={() => (status = s)}>{s === '' ? 'All' : s}</button>
    {/each}
    {#if workflow}<a class="clear" href="/runs">Showing only {workflow}. Show every workflow</a>{/if}
  </div>

  {#if loading}
    <div class="center"><Spinner label="Reading the runs" /></div>
  {:else if problem}
    <EmptyState title="The runs could not be read">
      {problem}
      {#snippet actions()}<Button variant="primary" onclick={refresh}>Try again</Button>{/snippet}
    </EmptyState>
  {:else if runs.length === 0}
    <EmptyState title={status || workflow ? 'No runs match' : 'Nothing has run yet'}>
      {status || workflow ? 'Try another filter.' : 'Open a workflow and press Run. The practice profile needs no sign-in.'}
      {#snippet actions()}<Button variant="primary" href="/workflows">Go to workflows</Button>{/snippet}
    </EmptyState>
  {:else}
    <div class="scroll">
      <table class="table">
        <thead>
          <tr><th>State</th><th>Workflow</th><th>Steps</th><th>Files</th><th>Profile</th><th>Started</th><th>Took</th><th><span class="sr-only">Actions</span></th></tr>
        </thead>
        <tbody>
          {#each runs as run (run.id)}
            <tr data-run={run.id} data-status={run.status}>
              <td><StatusPill status={run.status} />{#if run.queue_position}<span class="mono dim pos">#{run.queue_position}</span>{/if}</td>
              <td class="wf">
                <a href="/runs/{run.id}">{run.workflow.name}</a>
                <span class="mono dim">{run.origin === 'stored' ? `rev ${run.workflow.revision}` : run.origin === 'molecule' ? 'molecule tried alone' : 'unsaved document'} · via {run.trigger}</span>
                {#if run.error}<span class="err"><code>{run.error.code}</code> {run.error.message}</span>{/if}
              </td>
              <td class="mono">{run.steps.succeeded}/{run.steps.total}{run.steps.failed > 0 ? ` · ${run.steps.failed} failed` : ''}{run.steps.skipped > 0 ? ` · ${run.steps.skipped} skipped` : ''}</td>
              <td class="mono">{run.artifacts > 0 ? plural(run.artifacts, 'file') : ''}</td>
              <td class="mono">{run.profile || 'live'}</td>
              <td title={dateTime(run.started_at ?? run.created_at)}>{ago(run.started_at ?? run.created_at)}</td>
              <td class="mono">{duration(run.duration_ms)}</td>
              <td class="row-acts"><Button size="sm" variant="ghost" label="Delete this run" disabled={run.status === 'running' || run.status === 'queued'} onclick={() => ((deleting = run), (deleteOpen = true))}><Trash2 size={15} /></Button></td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</div>

<Dialog bind:open={deleteOpen} title="Delete this run?" description="Its record, events and files are removed from the data folder.">
  <p>Files already copied to the notes folder are not touched.</p>
  {#snippet footer()}
    <Button onclick={() => (deleteOpen = false)}>Cancel</Button>
    <Button variant="danger" onclick={remove}><Trash2 size={15} />Delete</Button>
  {/snippet}
</Dialog>

<style>
  .page {
    display: grid;
    gap: var(--s-5);
    max-width: 1240px;
    margin: 0 auto;
    padding: var(--s-6) var(--s-6) var(--s-8);
  }
  .center {
    display: grid;
    place-items: center;
    padding: var(--s-8);
  }
  .queue {
    align-self: center;
    font-size: var(--text-xs);
    color: var(--ink-2);
  }
  .filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
  }
  .filters button {
    height: 30px;
    padding: 0 12px;
    border: 1px solid var(--line);
    border-radius: var(--r-pill);
    background: none;
    color: var(--ink-2);
    font: 500 var(--text-xs) / 1 var(--font-mono);
    text-transform: capitalize;
    transition:
      border-color var(--fast) var(--ease),
      color var(--fast) var(--ease),
      background-color var(--fast) var(--ease);
  }
  .filters button:hover {
    color: var(--ink);
    border-color: var(--line-strong);
  }
  .filters button[aria-pressed='true'] {
    border-color: var(--ember);
    background: var(--ember-soft);
    color: var(--ember);
  }
  .clear {
    margin-left: var(--s-3);
    font-size: var(--text-sm);
    color: var(--ember);
  }
  .scroll {
    overflow-x: auto;
  }
  .wf {
    display: grid;
    gap: 2px;
    min-width: 240px;
  }
  .wf a {
    font-weight: 600;
    color: var(--ink);
    text-decoration: none;
  }
  .wf a:hover {
    color: var(--ember);
  }
  .wf .mono {
    font-size: var(--text-xs);
  }
  .err {
    max-width: 60ch;
    font-size: var(--text-sm);
    color: var(--ink-2);
  }
  .err code {
    color: var(--bad);
  }
  .pos {
    margin-left: 6px;
    font-size: var(--text-xs);
  }
  .row-acts {
    text-align: right;
  }
  @media (max-width: 900px) {
    .page {
      padding: var(--s-4);
    }
  }
</style>
