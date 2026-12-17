<script lang="ts">
  /** Every primitive in the registry, laid out by family. The table is drawn from the registry itself. */
  import { type AtomSpec, FAMILIES, FAMILY_LABEL, FAMILY_SUMMARY, atomsByFamily } from '@datakiln/schema';

  let { selected = $bindable(''), compact = false }: { selected?: string; compact?: boolean } = $props();

  const rows = FAMILIES.map((family) => ({ family, atoms: atomsByFamily(family) as AtomSpec[] }));
</script>

<div class="table" class:compact role="group" aria-label="Primitives by family">
  {#each rows as row (row.family)}
    <div class="row {row.family}">
      <div class="family">
        <h3>{FAMILY_LABEL[row.family]}</h3>
        {#if !compact}<p>{FAMILY_SUMMARY[row.family]}</p>{/if}
      </div>
      <ul>
        {#each row.atoms as atom (atom.id)}
          <li>
            <button type="button" class="cell" aria-pressed={selected === atom.id} data-atom={atom.id} title="{atom.title}: {atom.summary}" onclick={() => (selected = atom.id)}>
              <span class="number mono">{atom.number}</span>
              <span class="symbol">{atom.symbol}</span>
              <span class="name">{atom.title}</span>
            </button>
          </li>
        {/each}
      </ul>
    </div>
  {/each}
</div>

<style>
  .table {
    display: grid;
    gap: var(--s-2);
  }
  .row {
    --fam: var(--fam-page);
    display: grid;
    grid-template-columns: 190px minmax(0, 1fr);
    gap: var(--s-4);
    align-items: start;
  }
  .row.data {
    --fam: var(--fam-data);
  }
  .row.flow {
    --fam: var(--fam-flow);
  }
  .row.ai {
    --fam: var(--fam-ai);
  }
  .row.io {
    --fam: var(--fam-io);
  }
  .family {
    padding: 10px 0 0 12px;
    border-left: 3px solid var(--fam);
  }
  h3 {
    font: 600 var(--text-xs) / 1 var(--font-mono);
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--fam);
  }
  .family p {
    margin-top: 6px;
    font-size: var(--text-xs);
    color: var(--ink-3);
  }
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(84px, 1fr));
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .cell {
    position: relative;
    display: grid;
    align-content: end;
    gap: 2px;
    width: 100%;
    aspect-ratio: 1;
    padding: 8px;
    border: 1px solid color-mix(in oklch, var(--fam) 34%, var(--line));
    border-radius: var(--r-2);
    background: linear-gradient(160deg, color-mix(in oklch, var(--fam) 13%, var(--bg-1)), var(--bg-1) 70%);
    color: var(--ink);
    text-align: left;
    transition:
      border-color var(--fast) var(--ease),
      background-color var(--fast) var(--ease),
      box-shadow var(--base) var(--ease);
  }
  .cell:hover {
    border-color: var(--fam);
  }
  .cell[aria-pressed='true'] {
    border-color: var(--fam);
    box-shadow:
      0 0 0 2px color-mix(in oklch, var(--fam) 30%, transparent),
      0 8px 28px -12px var(--fam);
  }
  .number {
    position: absolute;
    top: 6px;
    left: 8px;
    font-size: 0.625rem;
    color: var(--ink-3);
  }
  .symbol {
    font: 700 1.55rem / 1 var(--font-display);
    letter-spacing: -0.03em;
    color: var(--fam);
  }
  .name {
    overflow: hidden;
    font-size: 0.6875rem;
    line-height: 1.2;
    color: var(--ink-2);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .compact .row {
    grid-template-columns: 72px minmax(0, 1fr);
    gap: var(--s-2);
  }
  .compact ul {
    grid-template-columns: repeat(auto-fill, minmax(44px, 1fr));
    gap: 4px;
  }
  .compact .cell {
    padding: 4px;
    align-content: center;
    justify-items: center;
  }
  .compact .symbol {
    font-size: 1rem;
  }
  .compact .name,
  .compact .number {
    display: none;
  }
  .compact .family {
    padding: 6px 0 0 8px;
  }
  @media (max-width: 760px) {
    .row {
      grid-template-columns: minmax(0, 1fr);
      gap: var(--s-2);
    }
    .family {
      padding-top: 0;
    }
    ul {
      grid-template-columns: repeat(auto-fill, minmax(68px, 1fr));
    }
  }
</style>
