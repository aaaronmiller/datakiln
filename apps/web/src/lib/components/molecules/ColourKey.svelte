<script lang="ts">
  /** What each step colour means. */
  import { type Does, DOES_LABEL } from '#lib/util/chem.ts';

  let { does }: { does: readonly Does[] } = $props();
</script>

<ul class="key" aria-label="Step colours">
  {#each does as d (d)}
    <li data-does={d}><span class="swatch" aria-hidden="true"></span>{DOES_LABEL[d]}</li>
  {/each}
</ul>

<style>
  .key {
    display: flex;
    flex-wrap: wrap;
    gap: 4px var(--s-3);
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: var(--text-xs);
    color: var(--ink-2);
  }
  li {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    white-space: nowrap;
  }
  .swatch {
    width: 9px;
    height: 9px;
    border-radius: 2px;
    background: var(--hue);
  }
</style>
