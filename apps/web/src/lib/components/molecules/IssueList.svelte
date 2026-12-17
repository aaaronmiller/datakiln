<script lang="ts">
  import CircleX from '@lucide/svelte/icons/circle-x';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import type { Issue } from '@datakiln/schema';

  let { issues, onpick }: { issues: Issue[]; onpick?: (issue: Issue) => void } = $props();
  const sorted = $derived([...issues].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1)));
</script>

{#if sorted.length === 0}
  <p class="clear">No issues. This document is ready to run.</p>
{:else}
  <ul class="issues">
    {#each sorted as issue, i (i)}
      <li class={issue.severity}>
        <button type="button" disabled={!onpick} onclick={() => onpick?.(issue)}>
          <span class="icon">{#if issue.severity === 'error'}<CircleX size={15} />{:else}<TriangleAlert size={15} />{/if}</span>
          <span class="text">
            <span class="message">{issue.message}</span>
            {#if issue.hint}<span class="hint">{issue.hint}</span>{/if}
            {#if issue.adapter}<span class="hint">The primitive <code>{issue.adapter}</code> converts between the two.</span>{/if}
          </span>
          <span class="meta"><code>{issue.code}</code>{#if issue.node}<span>{issue.node}{issue.param ? `.${issue.param}` : ''}</span>{/if}</span>
        </button>
      </li>
    {/each}
  </ul>
{/if}

<style>
  .clear {
    color: var(--ok);
    font-size: var(--text-md);
  }
  .issues {
    display: grid;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  button {
    display: grid;
    grid-template-columns: 18px minmax(0, 1fr) auto;
    align-items: start;
    gap: var(--s-2);
    width: 100%;
    padding: 7px 8px;
    border: 0;
    border-radius: var(--r-2);
    background: none;
    text-align: left;
    cursor: pointer;
    transition: background-color var(--fast) var(--ease);
  }
  button:disabled {
    cursor: default;
  }
  button:not(:disabled):hover {
    background: var(--bg-2);
  }
  .icon {
    margin-top: 2px;
    color: var(--warn);
  }
  .error .icon {
    color: var(--bad);
  }
  .text {
    display: grid;
    gap: 2px;
  }
  .hint {
    color: var(--ink-3);
    font-size: var(--text-sm);
  }
  .meta {
    display: grid;
    justify-items: end;
    gap: 2px;
    font-size: var(--text-xs);
    color: var(--ink-3);
  }
  .meta code {
    letter-spacing: 0.03em;
  }
</style>
