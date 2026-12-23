<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { type Field, type MoleculeSummary, ATOM_IDS, KIND_LABEL, getAtom, registryHash } from '@datakiln/schema';
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { newMolecule } from '#lib/actions.ts';
  import { ApiProblem, api, describeProblem } from '#lib/api.ts';
  import Badge from '#lib/components/atoms/Badge.svelte';
  import Button from '#lib/components/atoms/Button.svelte';
  import ElementTile from '#lib/components/atoms/ElementTile.svelte';
  import Formula from '#lib/components/atoms/Formula.svelte';
  import Dialog from '#lib/components/molecules/Dialog.svelte';
  import EmptyState from '#lib/components/molecules/EmptyState.svelte';
  import PageHeader from '#lib/components/molecules/PageHeader.svelte';
  import PeriodicTable from '#lib/components/organisms/PeriodicTable.svelte';
  import { library } from '#lib/state/library.svelte.ts';
  import { toasts } from '#lib/state/toasts.svelte.ts';
  import { atomDoes, moleculeSymbol } from '#lib/util/chem.ts';
  import { ago, plural } from '#lib/util/format.ts';

  let selected = $state(page.url.searchParams.get('atom') ?? 'page.goto');
  let molecules = $state<MoleculeSummary[]>([]);
  let problem = $state<string | null>(null);
  let deleting = $state<MoleculeSummary | null>(null);
  let deleteOpen = $state(false);

  const atom = $derived(getAtom(selected));
  const params = $derived(Object.entries(atom?.params ?? {}) as [string, Field][]);

  const TYPE_LABEL: Record<string, string> = {
    string: 'Short text',
    text: 'Text',
    template: 'Text with references',
    number: 'Number',
    boolean: 'Yes or no',
    enum: 'One of a list',
    target: 'Element on the page',
    expression: 'Expression',
    map: 'Names and values',
    json: 'Structured value',
    molecule: 'A molecule',
    bindings: 'Molecule parameters',
  };

  async function refresh(): Promise<void> {
    try {
      molecules = await api.molecules();
      problem = null;
    } catch (err) {
      problem = describeProblem(err);
    }
  }
  onMount(refresh);

  async function remove(force = false): Promise<void> {
    if (!deleting) return;
    try {
      await api.deleteMolecule(deleting.id, force);
      toasts.ok(`Deleted "${deleting.name}".`);
      deleteOpen = false;
      await Promise.all([refresh(), library.refreshMolecules()]);
    } catch (err) {
      toasts.bad(err instanceof ApiProblem ? describeProblem(err) : 'The molecule could not be deleted.');
    }
  }

  const show = (value: unknown): string => (value === undefined ? '' : typeof value === 'string' ? (value === '' ? 'empty' : value) : JSON.stringify(value));
</script>

<svelte:head><title>Library · DataKiln</title></svelte:head>

<div class="page">
  <PageHeader eyebrow="Atoms and molecules" title="Library" lede="Every step a workflow can take is listed here. Primitives are fixed by the registry that the executor implements; molecules are sequences of them that you save and reuse.">
    {#snippet actions()}<Button variant="primary" onclick={() => newMolecule()} data-new-molecule><Plus size={15} />New molecule</Button>{/snippet}
  </PageHeader>

  <section aria-labelledby="primitives-title">
    <div class="section-head">
      <h2 id="primitives-title">Primitives</h2>
      <p class="mono dim">{ATOM_IDS.length} in the registry · hash {registryHash().slice(0, 12)}{library.mismatch ? ' · differs from the running service' : ''}</p>
    </div>
    <div class="split">
      <PeriodicTable bind:selected />
      {#if atom}
        <aside class="detail panel" aria-label="Details of {atom.title}" data-atom-detail={atom.id}>
          <header>
            <ElementTile symbol={atom.symbol} number={atom.number} does={atomDoes(atom.id)} size="lg" />
            <div>
              <h3>{atom.title}</h3>
              <p class="mono dim">{atom.id} · v{atom.version}</p>
            </div>
          </header>
          <p class="summary">{atom.summary}</p>
          <div class="caps">{#each atom.capabilities as cap (cap)}<Badge>{cap}</Badge>{/each}</div>

          <dl class="ports">
            <dt>Receives</dt>
            <dd>{#each atom.inputs as port (port.name)}<Badge tone="glaze">{KIND_LABEL[port.kind]}</Badge>{:else}<span class="dim">nothing</span>{/each}</dd>
            <dt>Produces</dt>
            <dd>
              {#each atom.outputs as port (port.name)}<span class="port"><span class="mono">{port.name}</span><Badge tone="glaze">{KIND_LABEL[port.kind]}</Badge></span>{:else}<span class="dim">nothing</span>{/each}
            </dd>
            {#if atom.default_timeout_ms !== undefined}
              <dt>Time limit</dt>
              <dd class="mono">{atom.default_timeout_ms === 0 ? 'none' : `${atom.default_timeout_ms / 1000} s`}</dd>
            {/if}
          </dl>

          <h4>Parameters</h4>
          {#if params.length === 0}
            <p class="dim">This primitive takes no parameters.</p>
          {:else}
            <ul class="params">
              {#each params as [name, field] (name)}
                <li>
                  <span class="p-head"><span class="p-label">{field.label}{#if field.required}<span class="req" title="Required"> *</span>{/if}</span><span class="mono dim">{name}</span></span>
                  <span class="p-meta">{TYPE_LABEL[field.type] ?? field.type}{field.options ? `: ${field.options.join(', ')}` : ''}{field.default !== undefined ? ` · default ${show(field.default)}` : ''}{field.advanced ? ' · under More options' : ''}</span>
                  {#if field.help}<span class="p-help">{field.help}</span>{/if}
                </li>
              {/each}
            </ul>
          {/if}
        </aside>
      {/if}
    </div>
  </section>

  <section id="molecules" aria-labelledby="molecules-title">
    <div class="section-head">
      <h2 id="molecules-title">Molecules</h2>
      <p class="mono dim">{plural(molecules.length, 'molecule')}</p>
    </div>
    {#if problem}
      <EmptyState title="The molecules could not be read">{problem}</EmptyState>
    {:else if molecules.length === 0}
      <EmptyState title="No molecules yet">
        Create one here, or select a run of steps in a workflow and fuse them.
        {#snippet actions()}<Button variant="primary" onclick={() => newMolecule()}><Plus size={15} />New molecule</Button>{/snippet}
      </EmptyState>
    {:else}
      <ul class="molecules">
        {#each molecules as m (m.id)}
          <li data-molecule={m.id}>
            <ElementTile symbol={moleculeSymbol(m.name)} does="molecule" size="lg" />
            <a class="main" href="/library/molecules/{m.id}">
              <span class="name">{m.name}</span>
              <span class="desc">{m.description || 'No description.'}</span>
              <Formula value={m.formula || 'no steps'} max={18} />
            </a>
            <div class="facts">
              <span class="mono dim">{plural(m.steps, 'step')} · {plural(m.params, 'parameter')} · rev {m.revision}</span>
              <span class="mono dim">edited {ago(m.updated_at)}{m.site ? ` · ${m.site}` : ''}</span>
              <span class="used">
                {#if m.used_by.length === 0}<span class="dim">Not used by a workflow yet</span>{:else}Used by {#each m.used_by as w, i (w)}{i > 0 ? ', ' : ''}<a href="/workflows/{w}">{w}</a>{/each}{/if}
              </span>
              {#if m.issues.errors > 0}<Badge tone="bad">{plural(m.issues.errors, 'error')}</Badge>{:else if m.issues.warnings > 0}<Badge tone="warn">{plural(m.issues.warnings, 'warning')}</Badge>{:else}<Badge tone="ok">ready</Badge>{/if}
            </div>
            <div class="acts" data-print="hide">
              <Button size="sm" href="/library/molecules/{m.id}">Open</Button>
              <Button size="sm" variant="ghost" label="Delete {m.name}" onclick={() => ((deleting = m), (deleteOpen = true))}><Trash2 size={15} /></Button>
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</div>

<Dialog bind:open={deleteOpen} title="Delete this molecule?">
  {#if deleting && deleting.used_by.length > 0}
    <p>“{deleting.name}” is used by {deleting.used_by.join(', ')}. Those workflows will stop validating until the step is replaced.</p>
  {:else}
    <p>“{deleting?.name}” moves to the data folder’s <code>.trash</code>, where it can be recovered by hand.</p>
  {/if}
  {#snippet footer()}
    <Button onclick={() => (deleteOpen = false)}>Cancel</Button>
    <Button variant="danger" onclick={() => remove((deleting?.used_by.length ?? 0) > 0)}><Trash2 size={15} />{(deleting?.used_by.length ?? 0) > 0 ? 'Delete anyway' : 'Delete'}</Button>
  {/snippet}
</Dialog>

<style>
  .page {
    display: grid;
    gap: var(--s-7);
    max-width: 1440px;
    margin: 0 auto;
    padding: var(--s-6) var(--s-6) var(--s-8);
  }
  section {
    display: grid;
    gap: var(--s-4);
    scroll-margin-top: var(--s-5);
  }
  .section-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--s-3);
  }
  h2 {
    font-size: var(--text-2xl);
    letter-spacing: -0.02em;
  }
  .section-head p {
    font-size: var(--text-xs);
  }
  .split {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 380px;
    gap: var(--s-6);
    align-items: start;
  }
  .detail {
    position: sticky;
    top: var(--s-4);
    display: grid;
    gap: var(--s-3);
    max-height: calc(100vh - var(--s-6));
    padding: var(--s-4);
    overflow: auto;
  }
  .detail header {
    display: flex;
    align-items: center;
    gap: var(--s-3);
  }
  .detail h3 {
    font-size: var(--text-xl);
  }
  .summary {
    color: var(--ink-2);
  }
  .caps {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .ports {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 8px var(--s-4);
    margin: 0;
    padding: var(--s-3) 0;
    border-block: 1px solid var(--line);
    font-size: var(--text-sm);
  }
  .ports dt {
    color: var(--ink-3);
  }
  .ports dd {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 12px;
    margin: 0;
  }
  .port {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  h4 {
    font: 600 var(--text-xs) / 1 var(--font-mono);
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--ink-2);
  }
  .params {
    display: grid;
    gap: var(--s-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .params li {
    display: grid;
    gap: 2px;
  }
  .p-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--s-3);
  }
  .p-label {
    font-weight: 600;
  }
  .req {
    color: var(--ember);
  }
  .p-meta {
    font: 400 var(--text-xs) / 1.4 var(--font-mono);
    color: var(--glaze);
    overflow-wrap: anywhere;
  }
  .p-help {
    font-size: var(--text-sm);
    color: var(--ink-2);
  }
  .molecules {
    display: grid;
    gap: var(--s-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .molecules li {
    display: grid;
    grid-template-columns: auto minmax(0, 1.4fr) minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--s-5);
    padding: var(--s-4) var(--s-5);
    border: 1px solid var(--line);
    border-radius: var(--r-3);
    background: linear-gradient(180deg, var(--bg-2), var(--bg-1));
    transition: border-color var(--fast) var(--ease);
  }
  .molecules li:hover {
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
    color: var(--ink-2);
  }
  .facts {
    display: grid;
    justify-items: start;
    gap: 6px;
    font-size: var(--text-xs);
  }
  .used {
    font-size: var(--text-sm);
  }
  .used a {
    color: var(--ember);
  }
  .acts {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  @media (max-width: 1180px) {
    .split {
      grid-template-columns: minmax(0, 1fr);
    }
    .detail {
      position: static;
      max-height: none;
    }
  }
  @media (max-width: 900px) {
    .page {
      padding: var(--s-4);
    }
    .molecules li {
      grid-template-columns: auto minmax(0, 1fr);
    }
    .facts,
    .acts {
      grid-column: 1 / -1;
    }
  }
</style>
