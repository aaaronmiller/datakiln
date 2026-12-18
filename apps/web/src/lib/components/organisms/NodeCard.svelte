<script lang="ts">
  /** One step on the canvas. Its ports, title and state all come from the registry and the run. */
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import type { Issue, Node, NodeShape, StepStatus } from '@datakiln/schema';
  import { NODE_H, NODE_W, PORT_GAP } from '#lib/assembler/editor.svelte.ts';
  import ElementTile from '#lib/components/atoms/ElementTile.svelte';
  import StatusPill from '#lib/components/atoms/StatusPill.svelte';
  import type { Tile } from '#lib/util/chem.ts';
  import { brief } from '#lib/util/format.ts';

  type Props = {
    node: Node;
    shape: NodeShape | null;
    tile: Tile;
    selected: boolean;
    state?: StepStatus;
    issues: Issue[];
    index: number;
    /** True while a wire is being dragged and this node could receive it. */
    receiving?: boolean;
    onpointerdown: (event: PointerEvent) => void;
    onportdown: (port: string, event: PointerEvent) => void;
    onkeydown: (event: KeyboardEvent) => void;
    onfocus: () => void;
  };
  let { node, shape, tile, selected, state, issues, index, receiving = false, onpointerdown, onportdown, onkeydown, onfocus }: Props = $props();

  const title = $derived(node.label ?? shape?.title ?? node.ref);
  const errors = $derived(issues.filter((i) => i.severity === 'error').length);
  const warnings = $derived(issues.length - errors);
  const subtitle = $derived.by(() => {
    if (!shape) return node.kind === 'atom' ? 'This primitive is not in the registry' : 'This molecule is not in the library';
    if (shape.molecule) return `${shape.molecule.steps.length} steps`;
    const primary = shape.atom?.primary;
    const value = primary ? node.params[primary] : undefined;
    return value === undefined || value === '' ? node.ref : brief(value, 60);
  });
  const outputs = $derived(shape?.outputs ?? []);
  const described = $derived(
    [`Step ${index + 1}: ${title}`, shape?.atom ? shape.atom.id : 'molecule', state ? `state ${state}` : '', errors > 0 ? `${errors} error${errors === 1 ? '' : 's'}` : '', warnings > 0 ? `${warnings} warning${warnings === 1 ? '' : 's'}` : '']
      .filter(Boolean)
      .join(', '),
  );
</script>

<div
  class="node {tile.family}"
  class:selected
  class:broken={!shape}
  class:receiving
  data-node={node.id}
  data-state={state}
  style:left="{node.position.x}px"
  style:top="{node.position.y}px"
  style:width="{NODE_W}px"
  style:height="{NODE_H}px"
>
  <button type="button" class="body" aria-label={described} aria-pressed={selected} {onpointerdown} {onkeydown} {onfocus}>
    <ElementTile symbol={tile.symbol} number={tile.number} family={tile.family} size="md" />
    <span class="text">
      <span class="title">{title}</span>
      <span class="sub mono">{subtitle}</span>
      <span class="meta">
        <span class="id mono">{node.id}</span>
        {#if state}
          <StatusPill status={state} compact />
        {:else if errors > 0}
          <span class="flag bad"><TriangleAlert size={12} />{errors} to fix</span>
        {:else if warnings > 0}
          <span class="flag warn"><TriangleAlert size={12} />{warnings} to review</span>
        {/if}
      </span>
    </span>
  </button>

  {#if (shape?.inputs.length ?? 0) > 0}
    <span class="port in" style:top="{NODE_H / 2}px" title="Receives: {shape!.inputs[0]!.kind}"></span>
  {/if}
  {#each outputs as port, i (port.name)}
    <span
      class="port out"
      role="presentation"
      data-port={port.name}
      style:top="{NODE_H / 2 - ((outputs.length - 1) * PORT_GAP) / 2 + i * PORT_GAP}px"
      title="{port.name}: {port.kind}. Drag to another step to connect."
      onpointerdown={(e) => onportdown(port.name, e)}
    >
      {#if outputs.length > 1}<span class="port-name mono">{port.name}</span>{/if}
    </span>
  {/each}
</div>

<style>
  .node {
    --fam: var(--fam-page);
    position: absolute;
    border-radius: var(--r-3);
    background: linear-gradient(180deg, var(--bg-2), var(--bg-1));
    border: 1px solid var(--line-strong);
    box-shadow: var(--shadow-1);
    transition:
      border-color var(--fast) var(--ease),
      box-shadow var(--base) var(--ease);
  }
  .node.data {
    --fam: var(--fam-data);
  }
  .node.flow {
    --fam: var(--fam-flow);
  }
  .node.ai {
    --fam: var(--fam-ai);
  }
  .node.io {
    --fam: var(--fam-io);
  }
  .node.molecule {
    --fam: var(--ink-2);
    border-style: double;
    border-width: 3px;
  }
  .node::before {
    content: '';
    position: absolute;
    inset: 0 auto 0 0;
    width: 3px;
    border-radius: var(--r-3) 0 0 var(--r-3);
    background: var(--fam);
    opacity: 0.85;
  }
  .node:hover {
    border-color: color-mix(in oklch, var(--fam) 55%, var(--line-strong));
  }
  .node.selected {
    border-color: var(--ember);
    box-shadow:
      0 0 0 2px var(--ember-soft),
      var(--shadow-2);
  }
  .node.receiving {
    border-color: var(--glaze);
    box-shadow: 0 0 0 3px var(--glaze-soft);
  }
  .node.broken {
    border-style: dashed;
    border-color: var(--bad);
  }
  .node[data-state='running'] {
    border-color: var(--ember);
    animation: fire 1.6s var(--ease) infinite;
  }
  .node[data-state='succeeded'] {
    border-color: color-mix(in oklch, var(--ok) 70%, var(--line-strong));
  }
  .node[data-state='failed'] {
    border-color: var(--bad);
  }
  .node[data-state='skipped'] {
    opacity: 0.62;
  }
  .body {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: var(--s-3);
    width: 100%;
    height: 100%;
    padding: 0 14px 0 14px;
    border: 0;
    border-radius: inherit;
    background: none;
    color: inherit;
    text-align: left;
    cursor: grab;
    touch-action: none;
  }
  .body:active {
    cursor: grabbing;
  }
  .text {
    display: grid;
    gap: 2px;
    min-width: 0;
  }
  .title {
    overflow: hidden;
    font: 600 var(--text-md) / 1.2 var(--font-display);
    letter-spacing: -0.01em;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sub {
    overflow: hidden;
    font-size: var(--text-xs);
    color: var(--ink-2);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-2);
    min-height: 16px;
  }
  .id {
    overflow: hidden;
    font-size: 0.6875rem;
    color: var(--ink-3);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .flag {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font: 600 0.6875rem / 1 var(--font-mono);
    white-space: nowrap;
  }
  .flag.bad {
    color: var(--bad);
  }
  .flag.warn {
    color: var(--warn);
  }
  .port {
    position: absolute;
    width: 14px;
    height: 14px;
    margin-top: -7px;
    border: 2px solid var(--bg-0);
    border-radius: 50%;
    background: var(--ink-3);
    transition:
      background-color var(--fast) var(--ease),
      box-shadow var(--fast) var(--ease);
  }
  .port.in {
    left: -8px;
  }
  .port.out {
    right: -8px;
    background: var(--fam);
    cursor: crosshair;
    touch-action: none;
  }
  .port.out::after {
    content: '';
    position: absolute;
    inset: -8px;
  }
  .port.out:hover {
    box-shadow: 0 0 0 4px color-mix(in oklch, var(--fam) 30%, transparent);
  }
  .port-name {
    position: absolute;
    left: 18px;
    top: -3px;
    padding: 1px 5px;
    border-radius: var(--r-1);
    background: var(--bg-0);
    border: 1px solid var(--line);
    font-size: 0.625rem;
    color: var(--ink-2);
    white-space: nowrap;
    pointer-events: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .node[data-state='running'] {
      animation: none;
      box-shadow: 0 0 0 3px var(--ember-soft);
    }
  }
</style>
