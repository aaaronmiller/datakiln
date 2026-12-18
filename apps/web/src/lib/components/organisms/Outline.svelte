<script lang="ts">
  /**
   * The Script view: the same workflow as an ordered list, fully usable from
   * the keyboard. Every edit goes through the same editor as the canvas.
   */
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import type { Editor } from '#lib/assembler/editor.svelte.ts';
  import Button from '#lib/components/atoms/Button.svelte';
  import ElementTile from '#lib/components/atoms/ElementTile.svelte';
  import StatusPill from '#lib/components/atoms/StatusPill.svelte';
  import { library } from '#lib/state/library.svelte.ts';
  import { nodeTile } from '#lib/util/chem.ts';
  import { brief } from '#lib/util/format.ts';

  let { editor, oninspect }: { editor: Editor; oninspect?: () => void } = $props();

  let list = $state<HTMLOListElement>();

  const rows = $derived(
    editor.order.flatMap((id, index) => {
      const node = editor.node(id);
      if (!node) return [];
      const shape = editor.shape(node);
      const primary = shape?.atom?.primary;
      const from = editor.doc.edges.filter((e) => e.to.node === id).map((e) => `${e.from.node}.${e.from.port}`);
      const issues = editor.issuesFor(id);
      return [
        {
          node,
          index,
          title: node.label ?? shape?.title ?? node.ref,
          detail: shape?.molecule ? `${shape.molecule.steps.length} steps` : primary && node.params[primary] !== undefined && node.params[primary] !== '' ? brief(node.params[primary], 90) : '',
          from,
          errors: issues.filter((i) => i.severity === 'error').length,
          warnings: issues.filter((i) => i.severity === 'warning').length,
          tile: nodeTile(node, library.context),
        },
      ];
    }),
  );

  function focusRow(id: string): void {
    queueMicrotask(() => list?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"] .row`)?.focus());
  }

  function key(id: string, event: KeyboardEvent): void {
    const at = editor.order.indexOf(id);
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      if (editor.moveStep(id, event.key === 'ArrowUp' ? -1 : 1)) focusRow(id);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = editor.order[at + (event.key === 'ArrowDown' ? 1 : -1)];
      if (next) {
        editor.select(next);
        focusRow(next);
      }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      editor.select(id);
      oninspect?.();
    }
  }
</script>

<div class="outline">
  {#if rows.length === 0}
    <div class="empty">
      <p class="eyebrow">Empty script</p>
      <h2>Add the first step</h2>
      <p>Choose a primitive or a molecule on the left. Each new step goes after the selected one and receives its value.</p>
    </div>
  {:else}
    <p class="legend">
      Steps in the order the executor runs them.
      {#if editor.chain}Alt with the arrow keys moves a step.{:else}This workflow branches, so reorder it by rewiring in the inspector or on the canvas.{/if}
    </p>
    <ol bind:this={list} aria-label="Steps in run order">
      {#each rows as row (row.node.id)}
        <li data-row={row.node.id} class:selected={editor.selection.includes(row.node.id)} data-state={editor.states[row.node.id]}>
          <button type="button" class="row" aria-pressed={editor.selection.includes(row.node.id)} onclick={(e) => editor.select(row.node.id, e.shiftKey || e.metaKey || e.ctrlKey)} onkeydown={(e) => key(row.node.id, e)}>
            <span class="n mono">{String(row.index + 1).padStart(2, '0')}</span>
            <ElementTile symbol={row.tile.symbol} number={row.tile.number} family={row.tile.family} size="sm" />
            <span class="text">
              <span class="title">{row.title}</span>
              <span class="detail mono">{row.detail || row.node.ref}</span>
            </span>
            <span class="from mono">{row.from.length > 0 ? `from ${row.from.join(', ')}` : 'start'}</span>
            <span class="state">
              {#if editor.states[row.node.id]}
                <StatusPill status={editor.states[row.node.id]!} compact />
              {:else if row.errors > 0}
                <span class="flag bad"><TriangleAlert size={13} />{row.errors} to fix</span>
              {:else if row.warnings > 0}
                <span class="flag warn"><TriangleAlert size={13} />{row.warnings} to review</span>
              {/if}
            </span>
          </button>
          <span class="acts">
            <Button size="sm" variant="ghost" label="Move {row.title} earlier" disabled={!editor.chain || row.index === 0} onclick={() => editor.moveStep(row.node.id, -1) && focusRow(row.node.id)}><ArrowUp size={14} /></Button>
            <Button size="sm" variant="ghost" label="Move {row.title} later" disabled={!editor.chain || row.index === rows.length - 1} onclick={() => editor.moveStep(row.node.id, 1) && focusRow(row.node.id)}><ArrowDown size={14} /></Button>
            <Button
              size="sm"
              variant="ghost"
              label="Remove {row.title}"
              onclick={() => {
                editor.select(row.node.id);
                editor.removeSelection();
              }}><Trash2 size={14} /></Button
            >
          </span>
        </li>
      {/each}
    </ol>
  {/if}
</div>

<style>
  .outline {
    height: 100%;
    overflow: auto;
    padding: var(--s-5) var(--s-5) var(--s-7);
    background: var(--bg-0);
  }
  .legend {
    max-width: 880px;
    margin: 0 auto var(--s-3);
    color: var(--ink-3);
    font-size: var(--text-sm);
  }
  ol {
    display: grid;
    gap: 4px;
    max-width: 880px;
    margin: 0 auto;
    padding: 0;
    list-style: none;
  }
  li {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    border: 1px solid var(--line);
    border-radius: var(--r-2);
    background: var(--bg-1);
    transition:
      border-color var(--fast) var(--ease),
      background-color var(--fast) var(--ease);
  }
  li:hover {
    border-color: var(--line-strong);
  }
  li.selected {
    border-color: var(--ember);
    background: color-mix(in oklch, var(--ember) 7%, var(--bg-1));
  }
  li[data-state='running'] {
    border-color: var(--ember);
    animation: fire 1.6s var(--ease) infinite;
  }
  li[data-state='failed'] {
    border-color: var(--bad);
  }
  li + li::before {
    content: '';
    position: absolute;
    left: 44px;
    top: -6px;
    width: 2px;
    height: 6px;
    background: var(--line-strong);
  }
  .row {
    display: grid;
    grid-template-columns: 28px auto minmax(0, 1.4fr) minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--s-3);
    padding: 8px 12px;
    border: 0;
    border-radius: inherit;
    background: none;
    color: inherit;
    text-align: left;
  }
  .n {
    color: var(--ink-3);
    font-size: var(--text-xs);
  }
  .text {
    display: grid;
    min-width: 0;
  }
  .title {
    overflow: hidden;
    font: 600 var(--text-md) / 1.25 var(--font-display);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .detail,
  .from {
    overflow: hidden;
    font-size: var(--text-xs);
    color: var(--ink-2);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .from {
    color: var(--ink-3);
  }
  .flag {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font: 600 var(--text-xs) / 1 var(--font-mono);
    white-space: nowrap;
  }
  .flag.bad {
    color: var(--bad);
  }
  .flag.warn {
    color: var(--warn);
  }
  .acts {
    display: flex;
    gap: 2px;
    padding-right: 6px;
  }
  .empty {
    display: grid;
    justify-items: center;
    gap: var(--s-2);
    padding: 16vh var(--s-5) 0;
    text-align: center;
  }
  .empty h2 {
    font-size: var(--text-2xl);
  }
  .empty p:last-child {
    max-width: 44ch;
    color: var(--ink-2);
  }
  @media (max-width: 760px) {
    .row {
      grid-template-columns: 24px auto minmax(0, 1fr) auto;
    }
    .from {
      display: none;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    li[data-state='running'] {
      animation: none;
    }
  }
</style>
