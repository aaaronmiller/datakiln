<script lang="ts">
  /**
   * The assembler. One editor holds the document; the canvas, the Script view,
   * the inspector and the drawer are four views of it.
   */
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import Download from '@lucide/svelte/icons/download';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import History from '@lucide/svelte/icons/history';
  import ListOrdered from '@lucide/svelte/icons/list-ordered';
  import Play from '@lucide/svelte/icons/play';
  import Redo2 from '@lucide/svelte/icons/redo-2';
  import Save from '@lucide/svelte/icons/save';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import Undo2 from '@lucide/svelte/icons/undo-2';
  import Waypoints from '@lucide/svelte/icons/waypoints';
  import type { RevisionInfo } from '@datakiln/schema';
  import { tick } from 'svelte';
  import { beforeNavigate, goto } from '$app/navigation';
  import { page } from '$app/state';
  import { downloadJson } from '#lib/actions.ts';
  import { ApiProblem, api, describeProblem } from '#lib/api.ts';
  import { Editor } from '#lib/assembler/editor.svelte.ts';
  import Button from '#lib/components/atoms/Button.svelte';
  import Formula from '#lib/components/atoms/Formula.svelte';
  import Spinner from '#lib/components/atoms/Spinner.svelte';
  import Dialog from '#lib/components/molecules/Dialog.svelte';
  import EmptyState from '#lib/components/molecules/EmptyState.svelte';
  import Field from '#lib/components/molecules/Field.svelte';
  import Canvas from '#lib/components/organisms/Canvas.svelte';
  import Catalogue from '#lib/components/organisms/Catalogue.svelte';
  import Drawer, { type DrawerTab } from '#lib/components/organisms/Drawer.svelte';
  import Inspector from '#lib/components/organisms/Inspector.svelte';
  import Outline from '#lib/components/organisms/Outline.svelte';
  import RunDialog from '#lib/components/organisms/RunDialog.svelte';
  import { library } from '#lib/state/library.svelte.ts';
  import { toasts } from '#lib/state/toasts.svelte.ts';
  import { workflowFormula } from '#lib/util/chem.ts';
  import { dateTime, plural, slugId } from '#lib/util/format.ts';

  const editor = new Editor();

  let status = $state<'loading' | 'ready' | 'missing' | 'error'>('loading');
  let loadError = $state('');
  // A phone has no room for a graph: the outline is the default there.
  let view = $state<'canvas' | 'script'>(typeof matchMedia === 'function' && matchMedia('(max-width: 720px)').matches ? 'script' : 'canvas');
  let pane = $state<'add' | 'main' | 'inspect'>('main');
  let drawerOpen = $state(false);
  let drawerTab = $state<DrawerTab>('issues');
  let saving = $state(false);

  let runOpen = $state(false);
  let conflictOpen = $state(false);
  let deleteOpen = $state(false);
  let revisionsOpen = $state(false);
  let revisions = $state<RevisionInfo[]>([]);
  let fuseOpen = $state(false);
  let fuseName = $state('');
  let fuseId = $state('');
  let fuseIdTouched = $state(false);
  let fuseDescription = $state('');
  let fuseError = $state<string | null>(null);
  let fusing = $state(false);

  let canvas = $state<ReturnType<typeof Canvas>>();
  let inspector = $state<ReturnType<typeof Inspector>>();
  let catalogue = $state<ReturnType<typeof Catalogue>>();
  let menu = $state<HTMLDetailsElement>();

  const id = $derived(page.params.id ?? '');
  const formula = $derived(workflowFormula(editor.doc.nodes, editor.order, library.context));

  $effect(() => {
    void load(id);
  });

  $effect(() => {
    if (!fuseIdTouched) fuseId = slugId(fuseName);
  });

  try {
    if (localStorage.getItem('datakiln.view') === 'script') view = 'script';
  } catch {
    // The default view is used.
  }

  async function load(workflowId: string): Promise<void> {
    status = 'loading';
    try {
      if (!library.loaded) await library.refresh();
      const { workflow } = await api.workflow(workflowId);
      editor.load(workflow);
      status = 'ready';
      await tick();
      canvas?.fit(true);
    } catch (err) {
      status = err instanceof ApiProblem && err.status === 404 ? 'missing' : 'error';
      loadError = describeProblem(err);
    }
  }

  function setView(next: 'canvas' | 'script'): void {
    view = next;
    try {
      localStorage.setItem('datakiln.view', next);
    } catch {
      // Remembering the view is a convenience only.
    }
    if (next === 'canvas') void tick().then(() => canvas?.fit(true));
  }

  async function save(force = false): Promise<void> {
    if (saving || status !== 'ready') return;
    saving = true;
    try {
      const { workflow, issues } = await api.saveWorkflow(editor.doc, force);
      editor.markSaved(workflow);
      conflictOpen = false;
      const errors = issues.filter((i) => i.severity === 'error').length;
      if (errors > 0) toasts.info(`Saved revision ${workflow.revision} with ${plural(errors, 'error')} still to fix.`);
      else toasts.ok(`Saved revision ${workflow.revision}.`);
    } catch (err) {
      if (err instanceof ApiProblem && err.code === 'REVISION_CONFLICT') conflictOpen = true;
      else toasts.bad(describeProblem(err));
    } finally {
      saving = false;
    }
  }

  function askRun(): void {
    if (status !== 'ready') return;
    if (editor.doc.nodes.length === 0) {
      toasts.info('Add a step before running.');
      return;
    }
    if (editor.errors > 0) {
      drawerTab = 'issues';
      drawerOpen = true;
      toasts.bad(`Fix ${plural(editor.errors, 'error')} before running.`);
      return;
    }
    runOpen = true;
  }

  async function start(options: { inputs: Record<string, unknown>; profile: string; session?: string }): Promise<void> {
    try {
      await editor.start(options);
    } catch (err) {
      throw new Error(describeProblem(err));
    }
    drawerTab = 'run';
    drawerOpen = true;
  }

  function add(kind: 'atom' | 'molecule', ref: string): void {
    editor.addNode(kind, ref);
    pane = 'main';
  }

  function openFuse(): void {
    fuseName = '';
    fuseId = '';
    fuseIdTouched = false;
    fuseDescription = '';
    fuseError = null;
    fuseOpen = true;
  }

  async function fuse(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (fusing) return;
    const result = editor.fuse({ id: fuseId, name: fuseName.trim(), description: fuseDescription.trim() });
    if (!result.ok) {
      fuseError = result.message;
      return;
    }
    fusing = true;
    try {
      await api.createMolecule(result.molecule);
      await library.refreshMolecules();
      editor.applyFuse(result.workflow, result.node);
      fuseOpen = false;
      toasts.ok(`Fused into the molecule "${result.molecule.name}".`, { label: 'Open', href: `/library/molecules/${result.molecule.id}` });
    } catch (err) {
      fuseError = describeProblem(err);
    } finally {
      fusing = false;
    }
  }

  async function openRevisions(): Promise<void> {
    menu?.removeAttribute('open');
    try {
      revisions = await api.workflowRevisions(editor.doc.id);
      revisionsOpen = true;
    } catch (err) {
      toasts.bad(describeProblem(err));
    }
  }

  async function restore(revision: number): Promise<void> {
    try {
      editor.replaceDocument(await api.workflowRevision(editor.doc.id, revision));
      revisionsOpen = false;
      toasts.info(`Revision ${revision} is on screen as an unsaved change. Save to keep it.`);
      await tick();
      canvas?.fit(true);
    } catch (err) {
      toasts.bad(describeProblem(err));
    }
  }

  async function exportBundle(): Promise<void> {
    menu?.removeAttribute('open');
    try {
      downloadJson(`${editor.doc.id}.datakiln.json`, await api.exportWorkflow(editor.doc.id));
      if (editor.dirty) toasts.info('The file holds the last saved revision. Save first to include the changes on screen.');
    } catch (err) {
      toasts.bad(describeProblem(err));
    }
  }

  async function remove(): Promise<void> {
    try {
      await api.deleteWorkflow(editor.doc.id);
      editor.markSaved(editor.doc);
      toasts.ok(`Deleted "${editor.doc.name}". It can be recovered from the data folder's .trash.`);
      await goto('/workflows');
    } catch (err) {
      toasts.bad(describeProblem(err));
    }
  }

  function onkeydown(event: KeyboardEvent): void {
    if (status !== 'ready' || document.querySelector('dialog[open]')) return;
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (mod && key === 's') {
      event.preventDefault();
      void save();
      return;
    }
    if (mod && event.key === 'Enter') {
      event.preventDefault();
      askRun();
      return;
    }
    const target = event.target;
    if (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
    if (mod && key === 'z') {
      event.preventDefault();
      if (event.shiftKey) editor.redo();
      else editor.undo();
    } else if (mod && key === 'y') {
      event.preventDefault();
      editor.redo();
    } else if (mod && key === 'd') {
      event.preventDefault();
      editor.duplicateSelection();
    } else if (mod) {
      return;
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      if (editor.selection.length > 0 || editor.selectedEdge) {
        event.preventDefault();
        editor.removeSelection();
      }
    } else if (event.key === '/') {
      event.preventDefault();
      pane = 'add';
      void tick().then(() => catalogue?.focusSearch());
    } else if (event.key === ']') editor.step(1);
    else if (event.key === '[') editor.step(-1);
    else if (event.key === 'Escape') editor.clearSelection();
  }

  beforeNavigate((navigation) => {
    if (status === 'ready' && editor.dirty && !navigation.willUnload && !confirm('This workflow has unsaved changes. Leave without saving?')) navigation.cancel();
  });
</script>

<svelte:head><title>{status === 'ready' ? `${editor.doc.name} · DataKiln` : 'Workflow · DataKiln'}</title></svelte:head>
<svelte:window
  {onkeydown}
  onbeforeunload={(e) => {
    if (status === 'ready' && editor.dirty) e.preventDefault();
  }}
/>

{#if status === 'loading'}
  <div class="center"><Spinner label="Opening the workflow" /></div>
{:else if status === 'missing'}
  <div class="center">
    <EmptyState title="No workflow has this address">
      It may have been deleted or renamed.
      {#snippet actions()}<Button href="/workflows" variant="primary">All workflows</Button>{/snippet}
    </EmptyState>
  </div>
{:else if status === 'error'}
  <div class="center">
    <EmptyState title="The workflow could not be opened">
      {loadError}
      {#snippet actions()}<Button onclick={() => load(id)} variant="primary">Try again</Button>{/snippet}
    </EmptyState>
  </div>
{:else}
  <div class="assembler" data-pane={pane}>
    <header class="top">
      <div class="lead">
        <Button href="/workflows" variant="ghost" size="sm" label="Back to all workflows"><ArrowLeft size={16} /></Button>
        <div class="title">
          <h1>{editor.doc.name || 'Untitled'}</h1>
          <p class="sub">
            <Formula value={formula || 'no steps'} max={12} />
            <span class="saved" class:dirty={editor.dirty} data-dirty={editor.dirty}>{editor.dirty ? 'Unsaved changes' : `Saved · revision ${editor.doc.revision}`}</span>
          </p>
        </div>
      </div>

      <div class="views" role="group" aria-label="View">
        <button type="button" data-view="canvas" aria-pressed={view === 'canvas'} onclick={() => setView('canvas')}><Waypoints size={15} />Canvas</button>
        <button type="button" data-view="script" aria-pressed={view === 'script'} onclick={() => setView('script')}><ListOrdered size={15} />Script</button>
      </div>

      <div class="acts">
        <Button size="sm" variant="ghost" label="Undo (Ctrl+Z)" disabled={!editor.canUndo} onclick={() => editor.undo()}><Undo2 size={16} /></Button>
        <Button size="sm" variant="ghost" label="Redo (Ctrl+Shift+Z)" disabled={!editor.canRedo} onclick={() => editor.redo()}><Redo2 size={16} /></Button>
        <details class="menu" bind:this={menu}>
          <summary aria-label="More actions" title="More actions"><Ellipsis size={18} /></summary>
          <div class="menu-list" role="menu">
            <button type="button" role="menuitem" onclick={openRevisions}><History size={15} />Revisions</button>
            <button type="button" role="menuitem" onclick={exportBundle}><Download size={15} />Export as a file</button>
            <button
              type="button"
              role="menuitem"
              class="danger"
              onclick={() => {
                menu?.removeAttribute('open');
                deleteOpen = true;
              }}><Trash2 size={15} />Delete workflow</button
            >
          </div>
        </details>
        <Button onclick={() => save()} loading={saving} disabled={!editor.dirty && editor.doc.revision > 0} title="Save (Ctrl+S)" data-save><Save size={15} />Save</Button>
        <Button variant="primary" onclick={askRun} title="Run (Ctrl+Enter)" data-run><Play size={15} />Run</Button>
      </div>
    </header>

    <div class="col add"><Catalogue bind:this={catalogue} onadd={add} /></div>

    <div class="col main">
      <div class="stage">
        {#if view === 'canvas'}
          <Canvas bind:this={canvas} {editor} oninspect={() => ((pane = 'inspect'), inspector?.focusFirst())} />
        {:else}
          <Outline {editor} oninspect={() => ((pane = 'inspect'), inspector?.focusFirst())} />
        {/if}
      </div>
      <Drawer {editor} bind:tab={drawerTab} bind:open={drawerOpen} onrun={askRun} />
    </div>

    <div class="col inspect"><Inspector bind:this={inspector} {editor} onfuse={openFuse} /></div>

    <nav class="panes" aria-label="Panels">
      <button type="button" aria-pressed={pane === 'add'} onclick={() => (pane = 'add')}>Add</button>
      <button type="button" aria-pressed={pane === 'main'} onclick={() => (pane = 'main')}>Steps</button>
      <button type="button" aria-pressed={pane === 'inspect'} onclick={() => (pane = 'inspect')}>Inspect</button>
    </nav>
  </div>

  <RunDialog bind:open={runOpen} docId={editor.doc.id} name={editor.doc.name} inputs={editor.doc.inputs} settings={editor.doc.settings} onstart={start} />

  <Dialog bind:open={fuseOpen} title="Fuse into a molecule" description="The selected steps become one reusable step. Values they read from outside become its parameters.">
    <form id="fuse-form" class="form" onsubmit={fuse}>
      <Field label="Name" for="fuse-name" required>
        <input id="fuse-name" class="input" type="text" bind:value={fuseName} required placeholder="Open a transcript" />
      </Field>
      <Field label="Identifier" for="fuse-id" help="Lower-case letters, digits and hyphens. Workflows refer to the molecule by it." required>
        <input id="fuse-id" class="input mono" type="text" bind:value={fuseId} oninput={() => (fuseIdTouched = true)} required pattern="[a-z0-9][a-z0-9-]*" spellcheck="false" />
      </Field>
      <Field label="Description" for="fuse-description">
        <textarea id="fuse-description" class="input" rows="2" bind:value={fuseDescription}></textarea>
      </Field>
      {#if fuseError}<p class="problem" role="alert">{fuseError}</p>{/if}
    </form>
    {#snippet footer()}
      <Button onclick={() => (fuseOpen = false)}>Cancel</Button>
      <Button variant="primary" type="submit" form="fuse-form" loading={fusing} data-fuse-confirm>Fuse</Button>
    {/snippet}
  </Dialog>

  <Dialog bind:open={conflictOpen} title="The stored copy is newer" description="Someone, or another tab, saved this workflow after you opened it.">
    <p>Overwriting keeps your version on screen and stores it as the next revision. The other version stays in the revision history.</p>
    {#snippet footer()}
      <Button onclick={() => (conflictOpen = false)}>Keep editing</Button>
      <Button onclick={() => ((conflictOpen = false), load(id))}>Discard mine and reload</Button>
      <Button variant="primary" onclick={() => save(true)} loading={saving}>Overwrite</Button>
    {/snippet}
  </Dialog>

  <Dialog bind:open={revisionsOpen} title="Revisions" description="Every save keeps the previous version.">
    {#if revisions.length === 0}
      <p class="dim">No earlier revisions yet.</p>
    {:else}
      <ul class="revisions">
        {#each revisions as r (r.revision)}
          <li>
            <span class="mono">Revision {r.revision}</span>
            <span class="dim">{dateTime(r.updated_at)}</span>
            {#if r.revision === editor.doc.revision}<span class="dim">current</span>{:else}<Button size="sm" onclick={() => restore(r.revision)}>Bring back</Button>{/if}
          </li>
        {/each}
      </ul>
    {/if}
  </Dialog>

  <Dialog bind:open={deleteOpen} title="Delete this workflow?" description="Its runs and their files are kept.">
    <p>“{editor.doc.name}” moves to the data folder’s <code>.trash</code>, where it can be recovered by hand.</p>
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
  .assembler {
    display: grid;
    grid-template-columns: 272px minmax(0, 1fr) 356px;
    grid-template-rows: var(--topbar) minmax(0, 1fr);
    height: 100vh;
  }
  .top {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    align-items: center;
    gap: var(--s-4);
    padding: 0 var(--s-3);
    border-bottom: 1px solid var(--line);
    background: var(--bg-1);
  }
  .lead {
    display: flex;
    align-items: center;
    gap: var(--s-2);
    min-width: 0;
  }
  .title {
    display: grid;
    min-width: 0;
  }
  h1 {
    overflow: hidden;
    font-size: var(--text-lg);
    line-height: 1.2;
    letter-spacing: -0.02em;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sub {
    display: flex;
    align-items: baseline;
    gap: var(--s-3);
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
  }
  .saved {
    font: 500 var(--text-xs) / 1 var(--font-mono);
    color: var(--ink-3);
  }
  .saved.dirty {
    color: var(--ember);
  }
  .saved.dirty::before {
    content: '';
    display: inline-block;
    width: 6px;
    height: 6px;
    margin-right: 6px;
    border-radius: 50%;
    background: var(--ember);
    vertical-align: 1px;
  }
  .views {
    display: flex;
    padding: 3px;
    border: 1px solid var(--line);
    border-radius: var(--r-2);
    background: var(--bg-0);
  }
  .views button,
  .panes button {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--r-1);
    background: none;
    color: var(--ink-2);
    font-weight: 600;
    font-size: var(--text-sm);
    transition:
      background-color var(--fast) var(--ease),
      color var(--fast) var(--ease);
  }
  .views button:hover,
  .panes button:hover {
    color: var(--ink);
  }
  .views button[aria-pressed='true'],
  .panes button[aria-pressed='true'] {
    background: var(--bg-3);
    color: var(--ink);
  }
  .acts {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--s-2);
  }
  .menu {
    position: relative;
  }
  .menu summary {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: var(--r-2);
    color: var(--ink-2);
    cursor: pointer;
    list-style: none;
  }
  .menu summary::-webkit-details-marker {
    display: none;
  }
  .menu summary:hover,
  .menu[open] summary {
    background: var(--bg-2);
    color: var(--ink);
  }
  .menu-list {
    position: absolute;
    right: 0;
    top: calc(100% + 6px);
    z-index: 30;
    display: grid;
    min-width: 210px;
    padding: 5px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-2);
    background: var(--bg-2);
    box-shadow: var(--shadow-2);
    animation: rise var(--fast) var(--ease);
  }
  .menu-list button {
    display: flex;
    align-items: center;
    gap: var(--s-2);
    padding: 8px 10px;
    border: 0;
    border-radius: var(--r-1);
    background: none;
    color: var(--ink);
    text-align: left;
  }
  .menu-list button:hover {
    background: var(--bg-3);
  }
  .menu-list .danger {
    color: var(--bad);
  }
  .col {
    min-width: 0;
    min-height: 0;
  }
  .col.add {
    border-right: 1px solid var(--line);
  }
  .col.inspect {
    border-left: 1px solid var(--line);
  }
  .col.main {
    display: grid;
    grid-template-rows: minmax(0, 1fr) auto;
  }
  .stage {
    min-height: 0;
  }
  .panes {
    display: none;
  }
  .form {
    display: grid;
    gap: var(--s-4);
  }
  .problem {
    padding: 8px 12px;
    border: 1px solid color-mix(in oklch, var(--bad) 55%, transparent);
    border-radius: var(--r-2);
    background: color-mix(in oklch, var(--bad) 10%, transparent);
  }
  .revisions {
    display: grid;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .revisions li {
    display: grid;
    grid-template-columns: 1fr auto auto;
    align-items: center;
    gap: var(--s-4);
    min-height: 40px;
    padding: 4px 8px;
    border-radius: var(--r-2);
  }
  .revisions li:hover {
    background: var(--bg-2);
  }
  @media (max-width: 1180px) {
    .assembler {
      grid-template-columns: 232px minmax(0, 1fr) 312px;
    }
  }
  @media (max-width: 900px) {
    .assembler {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr) auto;
      height: calc(100vh - 56px);
    }
    .top {
      grid-template-columns: minmax(0, 1fr) auto;
      row-gap: var(--s-2);
      padding: var(--s-2);
    }
    .views {
      grid-row: 2;
      grid-column: 1 / -1;
      justify-self: start;
    }
    .col {
      display: none;
      border: 0;
    }
    .assembler[data-pane='add'] .col.add,
    .assembler[data-pane='main'] .col.main,
    .assembler[data-pane='inspect'] .col.inspect {
      display: grid;
    }
    .col.add,
    .col.inspect {
      display: none;
      grid-template-rows: minmax(0, 1fr);
    }
    .panes {
      display: flex;
      justify-content: center;
      gap: 4px;
      padding: 6px;
      border-top: 1px solid var(--line);
      background: var(--bg-1);
    }
    .panes button {
      flex: 1;
      justify-content: center;
      height: 44px;
    }
  }
</style>
