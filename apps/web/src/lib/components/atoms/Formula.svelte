<script lang="ts">
  /** A molecule or workflow written as the symbols of its steps, for example Go·Ck·Wt·Ex. */
  let { value, max = 14 }: { value: string; max?: number } = $props();

  const parts = $derived(value.split('\u00b7').filter((p) => p !== ''));
  const shown = $derived(parts.slice(0, max));
</script>

<span class="formula" title={value}>
  {#each shown as part, i (i)}
    {#if i > 0}<span class="dot" aria-hidden="true">·</span>{/if}<span class:group={part.startsWith('[')}>{part}</span>
  {/each}
  {#if parts.length > max}<span class="dot">· +{parts.length - max}</span>{/if}
  <span class="sr-only">Formula: {value}</span>
</span>

<style>
  .formula {
    font: 500 var(--text-sm) / 1.3 var(--font-mono);
    color: var(--ink-2);
    letter-spacing: 0.01em;
    overflow-wrap: anywhere;
  }
  .dot {
    color: var(--ink-3);
    margin: 0 1px;
  }
  .group {
    color: var(--glaze);
  }
</style>
