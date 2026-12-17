<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLAnchorAttributes, HTMLButtonAttributes } from 'svelte/elements';

  type Props = {
    variant?: 'primary' | 'quiet' | 'ghost' | 'danger';
    size?: 'sm' | 'md';
    href?: string;
    loading?: boolean;
    /** For a button that shows only an icon: its accessible name. */
    label?: string;
    children?: Snippet;
  } & Omit<HTMLButtonAttributes, 'children'> &
    Pick<HTMLAnchorAttributes, 'download' | 'target' | 'rel'>;

  let { variant = 'quiet', size = 'md', href, loading = false, label, children, disabled, type = 'button', download, target, rel, ...rest }: Props = $props();
</script>

{#if href && !disabled}
  <a class="btn {variant} {size}" class:icon-only={label !== undefined} {href} {download} {target} {rel} aria-label={label} title={label ?? rest.title}>
    {@render children?.()}
  </a>
{:else}
  <button class="btn {variant} {size}" class:icon-only={label !== undefined} class:loading {type} disabled={disabled || loading} aria-label={label} aria-busy={loading || undefined} {...rest} title={rest.title ?? label}>
    {@render children?.()}
  </button>
{/if}

<style>
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    min-height: 34px;
    padding: 0 13px;
    border: 1px solid var(--line);
    border-radius: var(--r-2);
    background: var(--bg-2);
    color: var(--ink);
    font: 500 var(--text-md) / 1 var(--font-body);
    text-decoration: none;
    white-space: nowrap;
    cursor: pointer;
    user-select: none;
    transition:
      background-color var(--fast) var(--ease),
      border-color var(--fast) var(--ease),
      color var(--fast) var(--ease),
      box-shadow var(--fast) var(--ease),
      translate var(--fast) var(--ease);
  }
  .btn:hover {
    background: var(--bg-3);
    border-color: var(--line-strong);
    color: var(--ink);
  }
  .btn:active {
    translate: 0 1px;
  }
  .btn:focus-visible {
    outline: 2px solid var(--glaze);
    outline-offset: 2px;
  }
  .btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
    translate: none;
  }
  .sm {
    min-height: 28px;
    padding: 0 9px;
    font-size: var(--text-sm);
  }
  .icon-only {
    padding: 0;
    width: 34px;
  }
  .icon-only.sm {
    width: 28px;
  }
  .primary {
    background: var(--ember);
    border-color: var(--ember);
    color: var(--on-ember);
    font-weight: 600;
  }
  .primary:hover {
    background: var(--ember-strong);
    border-color: var(--ember-strong);
    color: var(--on-ember);
    box-shadow: 0 0 18px var(--ember-soft);
  }
  .ghost {
    background: transparent;
    border-color: transparent;
    color: var(--ink-2);
  }
  .ghost:hover {
    background: var(--bg-2);
    border-color: transparent;
  }
  .danger {
    color: var(--bad);
  }
  .danger:hover {
    border-color: var(--bad);
    background: color-mix(in oklch, var(--bad) 14%, var(--bg-2));
    color: var(--bad);
  }
  .loading {
    position: relative;
    color: transparent;
  }
  .loading::after {
    content: '';
    position: absolute;
    width: 14px;
    height: 14px;
    border: 2px solid var(--ink-2);
    border-top-color: transparent;
    border-radius: 50%;
    animation: spin 0.7s linear infinite;
  }
  .primary.loading::after {
    border-color: var(--on-ember);
    border-top-color: transparent;
  }
</style>
