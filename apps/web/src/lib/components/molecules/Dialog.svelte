<script lang="ts">
  import X from '@lucide/svelte/icons/x';
  import type { Snippet } from 'svelte';

  type Props = { open: boolean; title: string; description?: string; wide?: boolean; children: Snippet; footer?: Snippet; onclose?: () => void };
  let { open = $bindable(false), title, description, wide = false, children, footer, onclose }: Props = $props();

  let el = $state<HTMLDialogElement>();

  $effect(() => {
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  });

  function closed(): void {
    open = false;
    onclose?.();
  }
</script>

<dialog
  bind:this={el}
  class:wide
  aria-label={title}
  onclose={closed}
  onclick={(e) => {
    if (e.target === el) el?.close();
  }}
>
  {#if open}
    <div class="sheet">
      <header>
        <div>
          <h2>{title}</h2>
          {#if description}<p class="dim">{description}</p>{/if}
        </div>
        <button type="button" class="close" aria-label="Close" onclick={() => el?.close()}><X size={18} /></button>
      </header>
      <div class="body">{@render children()}</div>
      {#if footer}<footer>{@render footer()}</footer>{/if}
    </div>
  {/if}
</dialog>

<style>
  dialog {
    width: min(520px, calc(100vw - 32px));
    max-height: calc(100vh - 48px);
    padding: 0;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-3);
    background: var(--bg-1);
    color: var(--ink);
    box-shadow: var(--shadow-2);
    overflow: hidden;
  }
  dialog.wide {
    width: min(820px, calc(100vw - 32px));
  }
  dialog[open] {
    animation: rise var(--base) var(--ease);
  }
  dialog::backdrop {
    background: var(--backdrop);
    backdrop-filter: blur(3px);
  }
  .sheet {
    display: flex;
    flex-direction: column;
    max-height: calc(100vh - 50px);
  }
  header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--s-4);
    padding: var(--s-4) var(--s-5) var(--s-3);
    border-bottom: 1px solid var(--line);
  }
  header p {
    margin-top: 4px;
    font-size: var(--text-sm);
  }
  .close {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border: 0;
    border-radius: var(--r-2);
    background: none;
    color: var(--ink-3);
    transition:
      background-color var(--fast) var(--ease),
      color var(--fast) var(--ease);
  }
  .close:hover {
    background: var(--bg-3);
    color: var(--ink);
  }
  .body {
    padding: var(--s-4) var(--s-5);
    overflow: auto;
    display: grid;
    gap: var(--s-4);
  }
  footer {
    display: flex;
    justify-content: flex-end;
    gap: var(--s-2);
    padding: var(--s-3) var(--s-5) var(--s-4);
    border-top: 1px solid var(--line);
    background: var(--bg-0);
  }
</style>
