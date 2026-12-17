<script lang="ts">
  import type { Snippet } from 'svelte';
  let { tone = 'plain', children, title }: { tone?: 'plain' | 'ember' | 'glaze' | 'bad' | 'warn' | 'ok'; children: Snippet; title?: string } = $props();
</script>

<span class="badge {tone}" {title}>{@render children()}</span>

<style>
  .badge {
    --tone: var(--ink-2);
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 1px 7px;
    border: 1px solid color-mix(in oklch, var(--tone) 40%, transparent);
    border-radius: var(--r-1);
    color: var(--tone);
    font: 500 var(--text-xs) / 1.5 var(--font-mono);
    letter-spacing: 0.03em;
    white-space: nowrap;
  }
  .ember {
    --tone: var(--ember);
  }
  .glaze {
    --tone: var(--glaze);
  }
  .bad {
    --tone: var(--bad);
  }
  .warn {
    --tone: var(--warn);
  }
  .ok {
    --tone: var(--ok);
  }
</style>
