<script lang="ts">
  /** The panel under the canvas: what must be fixed, what will run, and what is running. */
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import Play from '@lucide/svelte/icons/play';
  import Square from '@lucide/svelte/icons/square';
  import type { Editor } from '#lib/assembler/editor.svelte.ts';
  import Button from '#lib/components/atoms/Button.svelte';
  import ElementTile from '#lib/components/atoms/ElementTile.svelte';
  import StatusPill from '#lib/components/atoms/StatusPill.svelte';
  import ArtifactList from '#lib/components/molecules/ArtifactList.svelte';
  import IssueList from '#lib/components/molecules/IssueList.svelte';
  import { atomTile } from '#lib/util/chem.ts';
  import { duration, plural } from '#lib/util/format.ts';
  import RunTimeline from './RunTimeline.svelte';

  export type DrawerTab = 'issues' | 'plan' | 'run';
  type Props = { editor: Editor; tab?: DrawerTab; open?: boolean; onrun: () => void };
  let { editor, tab = $bindable('issues'), open = $bindable(false), onrun }: Props = $props();

  const plan = $derived(editor.compiled.ok ? editor.compiled.plan : null);
  const tabs = $derived<{ id: DrawerTab; label: string; count: string; tone: string }[]>([
    { id: 'issues', label: 'Issues', count: editor.issues.length === 0 ? 'none' : String(editor.issues.length), tone: editor.errors > 0 ? 'bad' : editor.warnings > 0 ? 'warn' : 'ok' },
    { id: 'plan', label: 'Plan', count: plan ? plural(plan.steps.length, 'step') : 'blocked', tone: plan ? 'plain' : 'bad' },
    { id: 'run', label: 'Run', count: editor.run ? editor.run.status : 'not run', tone: editor.run?.status === 'failed' ? 'bad' : editor.run?.status === 'succeeded' ? 'ok' : 'plain' },
  ]);

  function choose(id: DrawerTab): void {
    if (tab === id && open) open = false;
    else {
      tab = id;
      open = true;
    }
  }

  function tabKey(event: KeyboardEvent): void {
    const order: DrawerTab[] = ['issues', 'plan', 'run'];
    const at = order.indexOf(tab);
    if (event.key === 'ArrowRight') tab = order[(at + 1) % 3]!;
    else if (event.key === 'ArrowLeft') tab = order[(at + 2) % 3]!;
    else return;
    open = true;
    event.preventDefault();
    queueMicrotask(() => document.getElementById(`drawer-tab-${tab}`)?.focus());
  }
</script>

<section class="drawer" class:open aria-label="Issues, plan and run">
  <div class="bar">
    <div class="tabs" role="tablist" aria-label="Drawer" tabindex="-1" onkeydown={tabKey}>
      {#each tabs as t (t.id)}
        <button type="button" role="tab" id="drawer-tab-{t.id}" aria-selected={open && tab === t.id} aria-controls="drawer-panel" tabindex={tab === t.id ? 0 : -1} class={t.tone} onclick={() => choose(t.id)}>
          {t.label}<span class="count mono">{t.count}</span>
        </button>
      {/each}
    </div>
    <button type="button" class="collapse" aria-expanded={open} aria-controls="drawer-panel" aria-label={open ? 'Collapse the drawer' : 'Expand the drawer'} onclick={() => (open = !open)}>
      <ChevronDown size={16} />
    </button>
  </div>

  {#if open}
    <div class="panel-area" id="drawer-panel" role="tabpanel" aria-labelledby="drawer-tab-{tab}" tabindex="-1">
      {#if tab === 'issues'}
        <IssueList
          issues={editor.issues}
          onpick={(issue) => {
            if (issue.node && editor.node(issue.node)) {
              editor.select(issue.node);
              editor.focusParam = issue.param ?? null;
            } else if (issue.edge) editor.selectEdge(issue.edge);
            else editor.clearSelection();
          }}
        />
      {:else if tab === 'plan'}
        {#if plan}
          <p class="note">This is the exact list the executor runs. It is derived from the canvas by the same function the service uses, with molecules opened into their primitives.</p>
          <ol class="plan">
            {#each plan.steps as step, i (step.id)}
              {@const tile = atomTile(step.atom)}
              <li class:picked={editor.selection.includes(step.node)}>
                <button type="button" onclick={() => editor.select(step.node)}>
                  <span class="n mono">{String(i + 1).padStart(2, '0')}</span>
                  <ElementTile symbol={tile.symbol} number={tile.number} family={tile.family} size="xs" />
                  <span class="plan-label">{step.label}</span>
                  <span class="mono dim">{step.atom}</span>
                  <span class="mono dim id">{step.id}</span>
                  <span class="mono dim from">{step.sources.length > 0 ? `from ${step.sources.map((s) => `${s.step}.${s.port}`).join(', ')}` : step.group ? 'in sequence' : 'start'}{step.when ? ' · conditional' : ''}</span>
                </button>
              </li>
            {/each}
          </ol>
        {:else}
          <p class="note">The plan appears when every error is fixed. {plural(editor.errors, 'error')} remaining.</p>
          <Button size="sm" onclick={() => (tab = 'issues')}>Show issues</Button>
        {/if}
      {:else if editor.run}
        <div class="run-head">
          <StatusPill status={editor.run.status} />
          <span class="mono dim">{editor.run.id}</span>
          {#if editor.run.duration_ms !== undefined}<span class="mono dim">{duration(editor.run.duration_ms)}</span>{/if}
          <span class="mono dim">profile: {editor.run.profile || 'live'}</span>
          <span class="spacer"></span>
          {#if editor.runLive}
            <Button size="sm" variant="danger" onclick={() => editor.cancel()}><Square size={13} />Cancel</Button>
          {:else}
            <Button size="sm" onclick={onrun}><Play size={13} />Run again</Button>
          {/if}
          <Button size="sm" href="/runs/{editor.run.id}"><ExternalLink size={13} />Open run</Button>
        </div>
        {#if editor.run.error && !editor.run.error.step}
          <p class="run-error" role="alert"><code>{editor.run.error.code}</code> {editor.run.error.message}</p>
        {/if}
        <div class="run-grid">
          <RunTimeline run={editor.run} events={editor.runEvents} onpick={(node) => editor.node(node) && editor.select(node)} selected={editor.selection[0]} />
          <div class="files">
            <h3>Files</h3>
            <ArtifactList runId={editor.run.id} artifacts={editor.run.artifacts} />
          </div>
        </div>
      {:else}
        <p class="note">Nothing has run yet. A run uses the document as it is on screen, saved or not.</p>
        <Button size="sm" variant="primary" onclick={onrun}><Play size={13} />Run</Button>
      {/if}
    </div>
  {/if}
</section>

<style>
  .drawer {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    border-top: 1px solid var(--line);
    background: var(--bg-1);
    min-height: 0;
  }
  .drawer.open {
    height: min(42vh, 360px);
  }
  .bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 var(--s-2);
    min-height: 38px;
  }
  .tabs {
    display: flex;
    gap: 2px;
  }
  [role='tab'] {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 38px;
    padding: 0 12px;
    border: 0;
    border-bottom: 2px solid transparent;
    background: none;
    color: var(--ink-2);
    font-weight: 600;
    font-size: var(--text-sm);
    transition:
      color var(--fast) var(--ease),
      border-color var(--fast) var(--ease);
  }
  [role='tab']:hover {
    color: var(--ink);
  }
  [role='tab'][aria-selected='true'] {
    color: var(--ink);
    border-bottom-color: var(--ember);
  }
  .count {
    white-space: nowrap;
    padding: 2px 7px;
    border-radius: var(--r-pill);
    background: var(--bg-3);
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--ink-2);
  }
  .bad .count {
    background: color-mix(in oklch, var(--bad) 18%, transparent);
    color: var(--bad);
  }
  .warn .count {
    background: color-mix(in oklch, var(--warn) 18%, transparent);
    color: var(--warn);
  }
  .ok .count {
    background: color-mix(in oklch, var(--ok) 16%, transparent);
    color: var(--ok);
  }
  .collapse {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border: 0;
    border-radius: var(--r-2);
    background: none;
    color: var(--ink-2);
    rotate: 180deg;
    transition: rotate var(--base) var(--ease);
  }
  .open .collapse {
    rotate: 0deg;
  }
  .collapse:hover {
    background: var(--bg-2);
    color: var(--ink);
  }
  .panel-area {
    display: grid;
    align-content: start;
    gap: var(--s-3);
    padding: var(--s-3) var(--s-4) var(--s-4);
    overflow: auto;
    border-top: 1px solid var(--line);
    outline: none;
  }
  .panel-area:focus-visible {
    box-shadow: inset 0 0 0 2px var(--ember);
  }
  .note {
    max-width: 78ch;
    color: var(--ink-2);
    font-size: var(--text-sm);
  }
  .plan {
    display: grid;
    gap: 1px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .plan button {
    display: grid;
    grid-template-columns: 26px auto minmax(120px, 1.2fr) minmax(0, 0.8fr) minmax(0, 1fr) minmax(0, 1.2fr);
    align-items: center;
    gap: var(--s-3);
    width: 100%;
    padding: 5px 8px;
    border: 0;
    border-radius: var(--r-2);
    background: none;
    color: inherit;
    font-size: var(--text-sm);
    text-align: left;
  }
  .plan button:hover {
    background: var(--bg-2);
  }
  .plan .picked button {
    background: var(--ember-soft);
  }
  .plan .n {
    color: var(--ink-3);
    font-size: var(--text-xs);
  }
  .plan-label {
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .plan .dim {
    overflow: hidden;
    font-size: var(--text-xs);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .run-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-3);
    font-size: var(--text-xs);
  }
  .spacer {
    flex: 1;
  }
  .run-error {
    padding: 8px 12px;
    border: 1px solid color-mix(in oklch, var(--bad) 55%, transparent);
    border-radius: var(--r-2);
    background: color-mix(in oklch, var(--bad) 10%, transparent);
    font-size: var(--text-sm);
  }
  .run-error code {
    margin-right: 6px;
    font-weight: 600;
    color: var(--bad);
  }
  .run-grid {
    display: grid;
    grid-template-columns: minmax(0, 1.7fr) minmax(220px, 1fr);
    gap: var(--s-5);
    align-items: start;
  }
  .files {
    display: grid;
    gap: var(--s-2);
  }
  h3 {
    font: 600 var(--text-xs) / 1 var(--font-mono);
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--ink-2);
  }
  @media (max-width: 900px) {
    .run-grid {
      grid-template-columns: minmax(0, 1fr);
    }
    .plan button {
      grid-template-columns: 26px auto minmax(0, 1fr) auto;
    }
    .plan .id,
    .plan .from {
      display: none;
    }
  }
</style>
