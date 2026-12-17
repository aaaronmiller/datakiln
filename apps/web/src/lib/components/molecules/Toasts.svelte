<script lang="ts">
  import X from '@lucide/svelte/icons/x';
  import { toasts } from '#lib/state/toasts.svelte.ts';
</script>

<div class="stack" aria-live="polite" data-print="hide">
  {#each toasts.items as toast (toast.id)}
    <div class="toast {toast.tone}" role={toast.tone === 'bad' ? 'alert' : 'status'}>
      <span class="text">{toast.text}</span>
      {#if toast.action}<a href={toast.action.href} onclick={() => toasts.dismiss(toast.id)}>{toast.action.label}</a>{/if}
      <button type="button" aria-label="Dismiss" onclick={() => toasts.dismiss(toast.id)}><X size={14} /></button>
    </div>
  {/each}
</div>

<style>
  .stack {
    position: fixed;
    right: var(--s-4);
    bottom: var(--s-4);
    z-index: 60;
    display: grid;
    gap: var(--s-2);
    width: min(400px, calc(100vw - 32px));
  }
  .toast {
    --tone: var(--glaze);
    display: flex;
    align-items: flex-start;
    gap: var(--s-3);
    padding: 10px 10px 10px 14px;
    border: 1px solid var(--line-strong);
    border-left: 3px solid var(--tone);
    border-radius: var(--r-2);
    background: var(--bg-2);
    box-shadow: var(--shadow-2);
    animation: rise var(--base) var(--ease);
  }
  .ok {
    --tone: var(--ok);
  }
  .bad {
    --tone: var(--bad);
  }
  .text {
    flex: 1;
    line-height: 1.4;
  }
  a {
    white-space: nowrap;
    font-weight: 500;
  }
  button {
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    border: 0;
    border-radius: var(--r-1);
    background: none;
    color: var(--ink-3);
  }
  button:hover {
    background: var(--bg-3);
    color: var(--ink);
  }
</style>
