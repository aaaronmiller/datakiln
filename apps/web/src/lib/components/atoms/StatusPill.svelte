<script lang="ts">
  import Ban from '@lucide/svelte/icons/ban';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import CircleDashed from '@lucide/svelte/icons/circle-dashed';
  import CircleSlash from '@lucide/svelte/icons/circle-slash';
  import CircleX from '@lucide/svelte/icons/circle-x';
  import Clock from '@lucide/svelte/icons/clock';
  import Flame from '@lucide/svelte/icons/flame';

  type Status = 'queued' | 'waiting' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted' | 'skipped';
  let { status, compact = false }: { status: Status | string; compact?: boolean } = $props();

  const LABEL: Record<string, string> = {
    queued: 'Queued',
    waiting: 'Waiting',
    running: 'Running',
    succeeded: 'Succeeded',
    failed: 'Failed',
    cancelled: 'Cancelled',
    interrupted: 'Interrupted',
    skipped: 'Skipped',
  };
  const label = $derived(LABEL[status] ?? status);
</script>

<!-- State is always given as words and a shape as well as a colour. -->
<span class="pill {status}" class:compact data-status={status}>
  {#if status === 'running'}<Flame size={13} strokeWidth={2.2} />
  {:else if status === 'succeeded'}<CircleCheck size={13} strokeWidth={2.2} />
  {:else if status === 'failed'}<CircleX size={13} strokeWidth={2.2} />
  {:else if status === 'cancelled' || status === 'interrupted'}<Ban size={13} strokeWidth={2.2} />
  {:else if status === 'skipped'}<CircleSlash size={13} strokeWidth={2.2} />
  {:else if status === 'queued'}<Clock size={13} strokeWidth={2.2} />
  {:else}<CircleDashed size={13} strokeWidth={2.2} />{/if}
  <span class:sr-only={compact}>{label}</span>
</span>

<style>
  .pill {
    --tone: var(--ink-3);
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 8px 2px 6px;
    border: 1px solid color-mix(in oklch, var(--tone) 45%, transparent);
    border-radius: var(--r-pill);
    background: color-mix(in oklch, var(--tone) 10%, transparent);
    color: var(--tone);
    font: 500 var(--text-xs) / 1.4 var(--font-mono);
    letter-spacing: 0.04em;
    white-space: nowrap;
  }
  .compact {
    padding: 3px;
  }
  .running {
    --tone: var(--ember);
  }
  .running :global(svg) {
    animation: flicker 1.1s ease-in-out infinite;
  }
  .succeeded {
    --tone: var(--ok);
  }
  .failed {
    --tone: var(--bad);
  }
  .cancelled,
  .interrupted {
    --tone: var(--warn);
  }
  .skipped {
    --tone: var(--skip);
  }
  .queued {
    --tone: var(--fam-flow);
  }
  @keyframes flicker {
    50% {
      opacity: 0.45;
      scale: 0.88;
    }
  }
</style>
