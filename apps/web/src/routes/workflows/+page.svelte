<script lang="ts">
  import CopyPlus from '@lucide/svelte/icons/copy-plus';
  import Download from '@lucide/svelte/icons/download';
  import Play from '@lucide/svelte/icons/play';
  import Plus from '@lucide/svelte/icons/plus';
  import Search from '@lucide/svelte/icons/search';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import Upload from '@lucide/svelte/icons/upload';
  import type { Workflow, WorkflowSummary } from '@datakiln/schema';
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { downloadJson, importWorkflowFile, newWorkflow } from '#lib/actions.ts';
  import { api, describeProblem } from '#lib/api.ts';
  import Badge from '#lib/components/atoms/Badge.svelte';
  import Button from '#lib/components/atoms/Button.svelte';
  import Formula from '#lib/components/atoms/Formula.svelte';
  import Spinner from '#lib/components/atoms/Spinner.svelte';
  import Dialog from '#lib/components/molecules/Dialog.svelte';
  import EmptyState from '#lib/components/molecules/EmptyState.svelte';
  import PageHeader from '#lib/components/molecules/PageHeader.svelte';
  import RunDialog from '#lib/components/organisms/RunDialog.svelte';
  import { toasts } from '#lib/state/toasts.svelte.ts';
  import { ago, plural } from '#lib/util/format.ts';

  let items = $state<WorkflowSummary[]>([]);
  let loading = $state(true);
  let problem = $state<string | null>(null);
  let query = $state('');
  let tag = $state('');
  let fileInput = $state<HTMLInputElement>();

  let runOpen = $state(false);
  let running = $state<Workflow | null>(null);
  let deleting = $state<WorkflowSummary | null>(null);
  let deleteOpen = $state(false);

  const tags = $derived([...new Set(items.flatMap((w) => w.tags))].sort());
  const shown = $derived(
    items.filter((w) => {
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      const text = `${w.name} ${w.id} ${w.description} ${w.tags.join(' ')}`.toLowerCase();
      return words.every((x) => text.includes(x)) && (tag === '' || w.tags.includes(tag));
    }),
  );

  async function refresh(): Promise<void> {
    try {
      items = await api.workflows();
      problem = null;
    } catch (err) {
      problem = describeProblem(err);
    } finally {
      loading = false;
    }
  }
  onMount(refresh);

  async function askRun(summary: WorkflowSummary): Promise<void> {
    if (summary.issues.errors > 0) {
      toasts.bad(`"${summary.name}" has ${plural(summary.issues.errors, 'error')} to fix first.`);
      await goto(`/workflows/${summary.id}`);
      return;
    }
    try {
      running = (await api.workflow(summary.id)).workflow;
      runOpen = true;
    } catch (err) {
      toasts.bad(describeProblem(err));
    }
  }

  async function start(options: { inputs: Record<string, unknown>; profile: string; session?: string }): Promise<void> {
    if (!running) return;
    try {
      const { run } = await api.startRun({ workflow_id: running.id, trigger: 'workbench', ...options });
      await goto(`/runs/${run.id}`);
    } catch (err) {
      throw new Error(describeProblem(err));
    }
  }

  async function duplicate(summary: WorkflowSummary): Promise<void> {
    try {
      const { workflow } = await api.workflow(summary.id);
      const taken = new Set(items.map((w) => w.id));
      let id = `${summary.id}-copy`.slice(0, 60);
      for (let n = 2; taken.has(id); n++) id = `${summary.id}-copy-${n}`.slice(0, 64);
      const created = await api.createWorkflow({ ...workflow, id, name: `${workflow.name} (copy)`, revision: 0 });
      toasts.ok(`Created "${created.workflow.name}".`, { label: 'Open', href: `/workflows/${id}` });
      await refresh();
    } catch (err) {
      toasts.bad(describeProblem(err));
    }
  }

  async function exportOne(summary: WorkflowSummary): Promise<void> {
    try {
      downloadJson(`${summary.id}.datakiln.json`, await api.exportWorkflow(summary.id));
    } catch (err) {
      toasts.bad(describeProblem(err));
    }
  }

  async function remove(): Promise<void> {
    if (!deleting) return;
    try {
      await api.deleteWorkflow(deleting.id);
      toasts.ok(`Deleted "${deleting.name}".`);
      deleteOpen = false;
      await refresh();
    } catch (err) {
      toasts.bad(describeProblem(err));
    }
  }
</script>

<svelte:head><title>Workflows · DataKiln</title></svelte:head>

<div class="page">
  <PageHeader eyebrow="Substances" title="Workflows" lede="Each workflow is a saved progression of page, data, model and output steps. Open one to edit it, or run it as it is.">
    {#snippet actions()}
      <input
        bind:this={fileInput}
        type="file"
        accept="application/json,.json"
        hidden
        onchange={async (e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (file && (await importWorkflowFile(file))) await refresh();
        }}
      />
      <Button onclick={() => fileInput?.click()}><Upload size={15} />Import</Button>
      <Button variant="primary" onclick={() => newWorkflow()} data-new-workflow><Plus size={15} />New workflow</Button>
    {/snippet}
  </PageHeader>

  {#if loading}
    <div class="center"><Spinner label="Reading the workflows" /></div>
  {:else if problem}
    <EmptyState title="The workflows could not be read">
      {problem}
      {#snippet actions()}<Button variant="primary" onclick={refresh}>Try again</Button>{/snippet}
    </EmptyState>
  {:else if items.length === 0}
    <EmptyState title="No workflows yet">
      Start with an empty one, or bring the included examples back from Settings.
      {#snippet actions()}
        <Button variant="primary" onclick={() => newWorkflow()}><Plus size={15} />New workflow</Button>
        <Button href="/settings#examples">Restore examples</Button>
      {/snippet}
    </EmptyState>
  {:else}
    <div class="filters" data-print="hide">
      <label class="search">
        <Search size={15} />
        <span class="sr-only">Filter workflows</span>
        <input type="search" bind:value={query} placeholder="Filter by name, description or tag" />
      </label>
      {#if tags.length > 0}
        <div class="tags" role="group" aria-label="Filter by tag">
          <button type="button" aria-pressed={tag === ''} onclick={() => (tag = '')}>All</button>
          {#each tags as t (t)}<button type="button" aria-pressed={tag === t} onclick={() => (tag = tag === t ? '' : t)}>{t}</button>{/each}
        </div>
      {/if}
    </div>

    <ul class="list">
      {#each shown as w (w.id)}
        <li data-workflow={w.id}>
          <a class="main" href="/workflows/{w.id}">
            <span class="name">{w.name}</span>
            <span class="desc">{w.description || 'No description.'}</span>
            <Formula value={w.formula || 'no steps'} max={16} />
          </a>
          <div class="facts">
            <span class="tagrow">{#each w.tags as t (t)}<Badge>{t}</Badge>{/each}</span>
            <span class="mono dim">{plural(w.nodes, 'step')} · {plural(w.inputs.length, 'input')} · rev {w.revision}</span>
            <span class="mono dim">edited {ago(w.updated_at)}</span>
            {#if w.issues.errors > 0}<Badge tone="bad">{plural(w.issues.errors, 'error')}</Badge>{:else if w.issues.warnings > 0}<Badge tone="warn">{plural(w.issues.warnings, 'warning')}</Badge>{:else}<Badge tone="ok">ready</Badge>{/if}
          </div>
          <div class="acts" data-print="hide">
            <Button size="sm" variant="primary" onclick={() => askRun(w)} data-run-workflow={w.id}><Play size={14} />Run</Button>
            <Button size="sm" variant="ghost" label="Duplicate {w.name}" onclick={() => duplicate(w)}><CopyPlus size={15} /></Button>
            <Button size="sm" variant="ghost" label="Export {w.name}" onclick={() => exportOne(w)}><Download size={15} /></Button>
            <Button size="sm" variant="ghost" label="Delete {w.name}" onclick={() => ((deleting = w), (deleteOpen = true))}><Trash2 size={15} /></Button>
          </div>
        </li>
      {:else}
        <li class="none">Nothing matches that filter.</li>
      {/each}
    </ul>
  {/if}
</div>

{#if running}
  <RunDialog bind:open={runOpen} docId={running.id} name={running.name} inputs={running.inputs} settings={running.settings} onstart={start} />
{/if}

<Dialog bind:open={deleteOpen} title="Delete this workflow?" description="Its runs and their files are kept.">
  <p>“{deleting?.name}” moves to the data folder’s <code>.trash</code>, where it can be recovered by hand.</p>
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
  .filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-3);
  }
  .search {
    display: flex;
    align-items: center;
    gap: var(--s-2);
    flex: 1 1 280px;
    max-width: 420px;
    padding: 0 var(--s-3);
    border: 1px solid var(--line);
    border-radius: var(--r-2);
    background: var(--bg-1);
    color: var(--ink-3);
  }
  .search:focus-within {
    border-color: var(--ember);
    outline: 2px solid var(--ember);
    outline-offset: 1px;
  }
  .search input {
    flex: 1;
    min-width: 0;
    height: 38px;
    border: 0;
    background: none;
    outline: none;
    color: var(--ink);
  }
  .tags {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .tags button {
    height: 30px;
    padding: 0 12px;
    border: 1px solid var(--line);
    border-radius: var(--r-pill);
    background: none;
    color: var(--ink-2);
    font: 500 var(--text-xs) / 1 var(--font-mono);
    transition:
      border-color var(--fast) var(--ease),
      color var(--fast) var(--ease),
      background-color var(--fast) var(--ease);
  }
  .tags button:hover {
    color: var(--ink);
    border-color: var(--line-strong);
  }
  .tags button[aria-pressed='true'] {
    border-color: var(--ember);
    background: var(--ember-soft);
    color: var(--ember);
  }
  .list {
    display: grid;
    gap: var(--s-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .list li {
    display: grid;
    grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--s-5);
    padding: var(--s-4) var(--s-5);
    border: 1px solid var(--line);
    border-radius: var(--r-3);
    background: linear-gradient(180deg, var(--bg-2), var(--bg-1));
    transition: border-color var(--fast) var(--ease);
  }
  .list li:hover {
    border-color: var(--line-strong);
  }
  .main {
    display: grid;
    gap: 4px;
    min-width: 0;
    color: inherit;
    text-decoration: none;
  }
  .name {
    font: 600 var(--text-xl) / 1.2 var(--font-display);
    letter-spacing: -0.02em;
  }
  .main:hover .name {
    color: var(--ember);
  }
  .desc {
    display: -webkit-box;
    overflow: hidden;
    color: var(--ink-2);
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
  .facts {
    display: grid;
    justify-items: start;
    gap: 6px;
    font-size: var(--text-xs);
  }
  .tagrow {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .acts {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .list .none {
    display: block;
    color: var(--ink-3);
  }
  @media (max-width: 980px) {
    .page {
      padding: var(--s-4);
    }
    .list li {
      grid-template-columns: minmax(0, 1fr);
      gap: var(--s-3);
    }
  }
</style>
