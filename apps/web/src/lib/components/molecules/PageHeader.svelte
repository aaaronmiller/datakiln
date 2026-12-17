<script lang="ts">
  import type { Snippet } from 'svelte';
  let { eyebrow, title, lede, actions }: { eyebrow?: string; title: string; lede?: string; actions?: Snippet } = $props();
</script>

<header class="head">
  <div class="text">
    {#if eyebrow}<p class="eyebrow">{eyebrow}</p>{/if}
    <h1>{title}</h1>
    {#if lede}<p class="lede">{lede}</p>{/if}
  </div>
  {#if actions}<div class="actions" data-print="hide">{@render actions()}</div>{/if}
</header>

<style>
  .head {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: var(--s-4);
    padding-bottom: var(--s-4);
    border-bottom: 1px solid var(--line);
  }
  .text {
    display: grid;
    gap: 6px;
  }
  h1 {
    font-size: var(--text-3xl);
    letter-spacing: -0.03em;
  }
  .lede {
    max-width: 62ch;
    color: var(--ink-2);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
  }
</style>
