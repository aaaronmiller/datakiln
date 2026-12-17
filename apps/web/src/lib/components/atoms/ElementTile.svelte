<script lang="ts">
  import type { Family } from '@datakiln/schema';

  type Props = {
    symbol: string;
    /** Atomic number of a primitive. Molecules have none. */
    number?: number;
    family?: Family | 'molecule';
    size?: 'xs' | 'sm' | 'md' | 'lg';
    title?: string;
  };

  let { symbol, number, family = 'page', size = 'md', title }: Props = $props();
</script>

<span class="tile {size} {family}" {title} aria-hidden={title ? undefined : 'true'}>
  {#if number !== undefined && size !== 'xs'}<span class="n">{number}</span>{/if}
  <span class="s">{symbol}</span>
</span>

<style>
  .tile {
    --hue: var(--fam-page);
    position: relative;
    flex: none;
    display: inline-grid;
    place-items: center;
    width: 40px;
    aspect-ratio: 1;
    border: 1px solid color-mix(in oklch, var(--hue) 55%, transparent);
    border-radius: var(--r-2);
    background:
      linear-gradient(160deg, color-mix(in oklch, var(--hue) 20%, transparent), transparent 70%),
      var(--bg-0);
    color: var(--hue);
    font-family: var(--font-display);
    line-height: 1;
  }
  .data {
    --hue: var(--fam-data);
  }
  .flow {
    --hue: var(--fam-flow);
  }
  .ai {
    --hue: var(--fam-ai);
  }
  .io {
    --hue: var(--fam-io);
  }
  .molecule {
    --hue: var(--ink-2);
    border-style: double;
    border-width: 3px;
  }
  .s {
    font-size: 1.05rem;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .n {
    position: absolute;
    top: 3px;
    left: 4px;
    font: 500 0.5625rem / 1 var(--font-mono);
    opacity: 0.85;
  }
  .xs {
    width: 22px;
    border-radius: var(--r-1);
  }
  .xs .s {
    font-size: 0.6875rem;
  }
  .sm {
    width: 30px;
  }
  .sm .s {
    font-size: 0.8125rem;
    translate: 0 2px;
  }
  .sm .n {
    top: 2px;
    left: 3px;
    font-size: 0.5rem;
  }
  .lg {
    width: 64px;
    border-radius: var(--r-3);
  }
  .lg .s {
    font-size: 1.75rem;
  }
  .lg .n {
    top: 6px;
    left: 7px;
    font-size: 0.6875rem;
  }
</style>
