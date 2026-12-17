<script lang="ts">
  /** A small menu of values a parameter may refer to. Choosing one hands it to the caller. */
  import Braces from '@lucide/svelte/icons/braces';

  export interface RefOption {
    ref: string;
    label: string;
    group: string;
  }

  let { options, onpick, label = 'Insert a reference' }: { options: RefOption[]; onpick: (ref: string) => void; label?: string } = $props();

  let open = $state(false);
  let root = $state<HTMLElement>();
  const groups = $derived([...new Set(options.map((o) => o.group))]);

  function onWindowDown(event: PointerEvent): void {
    if (open && root && !root.contains(event.target as Node)) open = false;
  }
</script>

<svelte:window onpointerdown={onWindowDown} />

<span
  class="wrap"
  bind:this={root}
  role="presentation"
  onkeydown={(e) => {
    if (e.key === 'Escape' && open) {
      e.stopPropagation();
      open = false;
    }
  }}
>
  <button type="button" class="trigger" aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label} onclick={() => (open = !open)}><Braces size={13} /></button>
  {#if open}
    <div class="menu" role="menu">
      {#if options.length === 0}<p class="none">Nothing to refer to yet. Declare a workflow input or connect an earlier step.</p>{/if}
      {#each groups as group (group)}
        <div class="group">{group}</div>
        {#each options.filter((o) => o.group === group) as option (option.ref)}
          <button
            type="button"
            role="menuitem"
            onclick={() => {
              open = false;
              onpick(option.ref);
            }}
          >
            <code>{option.ref}</code><span>{option.label}</span>
          </button>
        {/each}
      {/each}
    </div>
  {/if}
</span>

<style>
  .wrap {
    position: relative;
    display: inline-flex;
  }
  .trigger {
    display: grid;
    place-items: center;
    width: 22px;
    height: 20px;
    border: 1px solid var(--line);
    border-radius: var(--r-1);
    background: var(--bg-2);
    color: var(--ink-3);
    transition:
      color var(--fast) var(--ease),
      border-color var(--fast) var(--ease);
  }
  .trigger:hover,
  .trigger[aria-expanded='true'] {
    color: var(--glaze);
    border-color: var(--glaze);
  }
  .menu {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    z-index: 30;
    width: 300px;
    max-height: 300px;
    overflow: auto;
    padding: 4px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-2);
    background: var(--bg-2);
    box-shadow: var(--shadow-2);
  }
  .group {
    padding: 8px 8px 3px;
    font: 500 var(--text-xs) / 1 var(--font-mono);
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--ink-3);
  }
  .menu button {
    display: grid;
    gap: 1px;
    width: 100%;
    padding: 5px 8px;
    border: 0;
    border-radius: var(--r-1);
    background: none;
    text-align: left;
  }
  .menu button:hover,
  .menu button:focus-visible {
    background: var(--bg-3);
  }
  .menu code {
    color: var(--glaze);
    overflow-wrap: anywhere;
  }
  .menu span {
    font-size: var(--text-xs);
    color: var(--ink-3);
  }
  .none {
    padding: 8px;
    font-size: var(--text-sm);
    color: var(--ink-3);
  }
</style>
