<script lang="ts">
  /**
   * The shelf of things a workflow can be built from: saved molecules first,
   * then every primitive in the registry, grouped by family.
   */
  import Search from '@lucide/svelte/icons/search';
  import { type AtomSpec, FAMILIES, FAMILY_LABEL, FAMILY_SUMMARY, atomsByFamily, formula } from '@datakiln/schema';
  import ElementTile from '#lib/components/atoms/ElementTile.svelte';
  import Kbd from '#lib/components/atoms/Kbd.svelte';
  import { library } from '#lib/state/library.svelte.ts';
  import { moleculeSymbol } from '#lib/util/chem.ts';

  type Props = {
    onadd: (kind: 'atom' | 'molecule', ref: string) => void;
    /** Leave molecules out, for the molecule editor. */
    atomsOnly?: boolean;
    /** Primitives that may not be offered, with the reason shown instead. */
    unavailable?: Record<string, string>;
  };
  let { onadd, atomsOnly = false, unavailable = {} }: Props = $props();

  let query = $state('');
  let search = $state<HTMLInputElement>();

  const words = $derived(query.toLowerCase().split(/\s+/).filter(Boolean));
  const matches = (text: string): boolean => words.every((w) => text.toLowerCase().includes(w));
  const molecules = $derived(atomsOnly ? [] : library.molecules.filter((m) => matches(`${m.name} ${m.id} ${m.description} ${m.tags.join(' ')} molecule`)));
  const families = $derived(
    FAMILIES.map((family) => ({
      family,
      atoms: atomsByFamily(family).filter((a: AtomSpec) => matches(`${a.title} ${a.id} ${a.summary} ${a.symbol} ${FAMILY_LABEL[family]}`)),
    })).filter((group) => group.atoms.length > 0),
  );
  const empty = $derived(molecules.length === 0 && families.length === 0);

  export function focusSearch(): void {
    search?.focus();
    search?.select();
  }

  let list = $state<HTMLElement>();

  /** Enter adds the first match and keeps the search box ready for the next; the down arrow moves into the list. */
  function searchKey(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      const wanted = query.trim().toLowerCase();
      if (wanted === '') return;
      const items = [...(list?.querySelectorAll<HTMLButtonElement>('button.item:not([aria-disabled="true"])') ?? [])];
      const title = (item: HTMLButtonElement): string => (item.dataset.title ?? '').toLowerCase();
      // A name that is, or starts with, what was typed wins over a match somewhere in a description.
      const best = items.find((i) => title(i) === wanted) ?? items.find((i) => title(i).startsWith(wanted)) ?? items.find((i) => title(i).includes(wanted)) ?? items[0];
      if (!best) return;
      best.click();
      query = '';
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      list?.querySelector<HTMLButtonElement>('button.item:not([aria-disabled="true"])')?.focus();
    }
  }

  /** Inside the list the arrow keys move between items. */
  function listKey(event: KeyboardEvent): void {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = [...(list?.querySelectorAll<HTMLButtonElement>('button.item:not([aria-disabled="true"])') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (at === -1) return;
    event.preventDefault();
    if (event.key === 'ArrowUp' && at === 0) search?.focus();
    else items[at + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
  }

  function drag(event: DragEvent, kind: 'atom' | 'molecule', ref: string): void {
    event.dataTransfer?.setData('application/x-datakiln-node', JSON.stringify({ kind, ref }));
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copy';
  }
</script>

<section class="catalogue" aria-label="Building blocks">
  <label class="search">
    <Search size={15} />
    <span class="sr-only">Search primitives and molecules</span>
    <input bind:this={search} bind:value={query} type="search" placeholder="Find a step" autocomplete="off" spellcheck="false" onkeydown={searchKey} aria-describedby="catalogue-keys" />
    <span id="catalogue-keys" class="sr-only">Enter adds the first match. The down arrow moves into the list.</span>
    <Kbd keys="/" />
  </label>

  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="scroll" bind:this={list} onkeydown={listKey}>
    {#if molecules.length > 0}
      <div class="group">
        <header>
          <h3 class="molecule">Molecules</h3>
          <p>Saved sequences, used as one step.</p>
        </header>
        <ul>
          {#each molecules as molecule (molecule.id)}
            <li>
              <button type="button" class="item" data-add="molecule:{molecule.id}" data-title={molecule.name} draggable="true" ondragstart={(e) => drag(e, 'molecule', molecule.id)} onclick={() => onadd('molecule', molecule.id)} title="Add {molecule.name}">
                <ElementTile symbol={moleculeSymbol(molecule.name)} family="molecule" size="sm" />
                <span class="text">
                  <span class="name">{molecule.name}</span>
                  <span class="sum mono">{formula(molecule)}</span>
                </span>
              </button>
            </li>
          {/each}
        </ul>
      </div>
    {/if}

    {#each families as group (group.family)}
      <div class="group">
        <header>
          <h3 class={group.family}>{FAMILY_LABEL[group.family]}</h3>
          <p>{FAMILY_SUMMARY[group.family]}</p>
        </header>
        <ul>
          {#each group.atoms as atom (atom.id)}
            {@const blocked = unavailable[atom.id]}
            <li>
              <button type="button" class="item" data-add="atom:{atom.id}" data-title={atom.title} draggable={blocked ? 'false' : 'true'} aria-disabled={blocked ? 'true' : undefined} ondragstart={(e) => drag(e, 'atom', atom.id)} onclick={() => !blocked && onadd('atom', atom.id)} title={blocked ?? `Add ${atom.title} (${atom.id})`}>
                <ElementTile symbol={atom.symbol} number={atom.number} family={atom.family} size="sm" />
                <span class="text">
                  <span class="name">{atom.title}</span>
                  <span class="sum">{blocked ?? atom.summary}</span>
                </span>
              </button>
            </li>
          {/each}
        </ul>
      </div>
    {/each}

    {#if empty}
      <p class="none">Nothing matches “{query}”. Try a verb such as click, wait, split or export.</p>
    {/if}
  </div>
</section>

<style>
  .catalogue {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    min-height: 0;
    height: 100%;
    background: var(--bg-1);
  }
  .search {
    display: flex;
    align-items: center;
    gap: var(--s-2);
    margin: var(--s-3);
    padding: 0 var(--s-3);
    border: 1px solid var(--line);
    border-radius: var(--r-2);
    background: var(--bg-0);
    color: var(--ink-3);
    transition: border-color var(--fast) var(--ease);
  }
  .search:focus-within {
    border-color: var(--ember);
    outline: 2px solid var(--ember);
    outline-offset: 1px;
  }
  .search input {
    flex: 1;
    min-width: 0;
    height: 34px;
    border: 0;
    background: none;
    outline: none;
    color: var(--ink);
  }
  .scroll {
    overflow: auto;
    padding: 0 var(--s-3) var(--s-5);
  }
  .group + .group {
    margin-top: var(--s-4);
  }
  header {
    position: sticky;
    top: 0;
    z-index: 1;
    padding: 6px 0 6px;
    background: linear-gradient(var(--bg-1) 82%, transparent);
  }
  h3 {
    display: flex;
    align-items: center;
    gap: 8px;
    font: 600 var(--text-xs) / 1 var(--font-mono);
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--ink-2);
  }
  h3::before {
    content: '';
    width: 8px;
    height: 8px;
    border-radius: 2px;
    background: var(--fam, var(--ink-3));
  }
  h3.page {
    --fam: var(--fam-page);
  }
  h3.data {
    --fam: var(--fam-data);
  }
  h3.flow {
    --fam: var(--fam-flow);
  }
  h3.ai {
    --fam: var(--fam-ai);
  }
  h3.io {
    --fam: var(--fam-io);
  }
  h3.molecule {
    --fam: var(--ink);
  }
  header p {
    margin-top: 4px;
    font-size: var(--text-xs);
    color: var(--ink-3);
  }
  ul {
    display: grid;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .item {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: var(--s-3);
    width: 100%;
    padding: 6px;
    border: 1px solid transparent;
    border-radius: var(--r-2);
    background: none;
    color: inherit;
    text-align: left;
    cursor: grab;
    transition:
      background-color var(--fast) var(--ease),
      border-color var(--fast) var(--ease);
  }
  .item:hover {
    background: var(--bg-2);
    border-color: var(--line);
  }
  .item:active {
    cursor: grabbing;
  }
  .item[aria-disabled='true'] {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .text {
    display: grid;
    min-width: 0;
  }
  .name {
    font-weight: 600;
    font-size: var(--text-sm);
  }
  .sum {
    overflow: hidden;
    font-size: var(--text-xs);
    color: var(--ink-3);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .none {
    padding: var(--s-5) var(--s-2);
    color: var(--ink-3);
  }
</style>
