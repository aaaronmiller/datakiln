<script lang="ts">
  import type { Snippet } from 'svelte';
  let { title, children, actions }: { title: string; children?: Snippet; actions?: Snippet } = $props();
</script>

<div class="empty">
  <div class="mark" aria-hidden="true"><span></span><span></span><span></span></div>
  <h3>{title}</h3>
  {#if children}<p class="dim">{@render children()}</p>{/if}
  {#if actions}<div class="actions">{@render actions()}</div>{/if}
</div>

<style>
  .empty {
    display: grid;
    justify-items: start;
    gap: var(--s-2);
    padding: var(--s-6) var(--s-5);
    border: 1px dashed var(--line-strong);
    border-radius: var(--r-3);
    max-width: 560px;
  }
  .mark {
    display: flex;
    gap: 3px;
    margin-bottom: var(--s-2);
  }
  .mark span {
    width: 14px;
    height: 14px;
    border: 1px solid var(--ember);
    border-radius: 3px;
    opacity: 0.9;
  }
  .mark span:nth-child(2) {
    border-color: var(--glaze);
    translate: 0 5px;
  }
  .mark span:nth-child(3) {
    border-color: var(--fam-flow);
  }
  p {
    max-width: 52ch;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
    margin-top: var(--s-3);
  }
</style>
