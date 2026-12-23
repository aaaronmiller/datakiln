<script lang="ts">
  /**
   * One node on the canvas. Its ports, title and state all come from the registry and the run.
   * An expanded molecule is a frame: the same card as its header, with its steps inside.
   */
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import CornerDownLeft from '@lucide/svelte/icons/corner-down-left';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import type { Issue, Node, NodeShape, StepGrid, StepStatus } from '@datakiln/schema';
  import { NODE_H, PORT_GAP } from '#lib/assembler/editor.svelte.ts';
  import ElementTile from '#lib/components/atoms/ElementTile.svelte';
  import StatusPill from '#lib/components/atoms/StatusPill.svelte';
  import type { Cell, Tile } from '#lib/util/chem.ts';
  import { brief } from '#lib/util/format.ts';

  type Props = {
    node: Node;
    shape: NodeShape | null;
    tile: Tile;
    box: { x: number; y: number; width: number; height: number };
    /** The steps of an expanded molecule and where they sit; null for a single card. */
    inner?: { cells: Cell[]; grid: StepGrid } | null;
    /** Present for a molecule: opens and closes its steps. */
    onfold?: (() => void) | undefined;
    /** True when the node can be dragged to a new place. */
    movable: boolean;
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
  let { node, shape, tile, box, inner = null, onfold, movable, selected, state, issues, index, receiving = false, onpointerdown, onportdown, onkeydown, onfocus }: Props = $props();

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
  class="node"
  class:expanded={inner !== null}
  class:movable
  class:selected
  class:broken={!shape}
  class:receiving
  data-node={node.id}
  data-does={tile.does}
  data-state={state}
  style:left="{box.x}px"
  style:top="{box.y}px"
  style:width="{box.width}px"
  style:height="{box.height}px"
>
  <button type="button" class="body" class:foldable={onfold !== undefined} style:height={inner ? `${NODE_H - 2}px` : '100%'} aria-label={described} aria-pressed={selected} {onpointerdown} {onkeydown} {onfocus}>
    <ElementTile symbol={tile.symbol} number={tile.number} does={tile.does} size="md" />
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

  {#if onfold}
    <button type="button" class="fold" aria-expanded={inner !== null} aria-label="{inner ? 'Collapse' : 'Expand'} the steps of {title}" title="{inner ? 'Collapse' : 'Expand'} steps" onclick={onfold}>
      {#if inner}<ChevronDown size={15} />{:else}<ChevronRight size={15} />{/if}
    </button>
  {/if}

  {#if inner}
    <!-- Dragging or clicking a step inside the frame acts on the molecule, whose header is the control for keys. -->
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <ol class="steps" style:top="{inner.grid.cells[0] ? NODE_H - 1 : 0}px" aria-label="Steps of {title}" {onpointerdown}>
      {#each inner.cells as cell, i (cell.id)}
        {@const at = inner.grid.cells[i]!}
        <li
          class="cell"
          class:conditional={cell.conditional !== undefined}
          data-does={cell.does}
          data-step={cell.id}
          data-step-state={cell.state}
          title={[cell.title, cell.detail, cell.conditional ? `Runs only when ${cell.conditional}` : ''].filter(Boolean).join('\n')}
          style:left="{at.x}px"
          style:top="{at.y - NODE_H}px"
          style:width="{at.width}px"
          style:height="{at.height}px"
        >
          <ElementTile symbol={cell.symbol} does={cell.does} size="xs" />
          <span class="words">
            <span class="label">{cell.title}</span>
            <span class="detail mono">{cell.detail}</span>
          </span>
          {#if cell.state}<StatusPill status={cell.state} compact />{/if}
          {#if i < inner.cells.length - 1}
            {#if inner.grid.perLine === 1}
              <span class="arrow below" aria-hidden="true"><ChevronDown size={15} /></span>
            {:else if (i + 1) % inner.grid.perLine === 0}
              <span class="arrow down" aria-hidden="true"><CornerDownLeft size={13} /></span>
            {:else}
              <span class="arrow next" aria-hidden="true"><ChevronRight size={16} /></span>
            {/if}
          {/if}
        </li>
      {/each}
    </ol>
  {/if}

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
    position: absolute;
    border-radius: var(--r-3);
    background: linear-gradient(180deg, var(--bg-2), var(--bg-1));
    border: 1px solid var(--line-strong);
    box-shadow: var(--shadow-1);
    transition:
      border-color var(--fast) var(--ease),
      box-shadow var(--base) var(--ease);
  }
  .node[data-does='molecule']:not(.expanded) {
    border-style: double;
    border-width: 3px;
  }
  .node.expanded {
    background: var(--bg-1);
  }
  .node::before {
    content: '';
    position: absolute;
    inset: 0 auto 0 0;
    width: 4px;
    border-radius: var(--r-3) 0 0 var(--r-3);
    background: var(--hue);
  }
  .node:hover {
    border-color: color-mix(in oklch, var(--hue) 55%, var(--line-strong));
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
    padding: 0 14px 0 14px;
    border: 0;
    border-radius: inherit;
    background: none;
    color: inherit;
    text-align: left;
    cursor: pointer;
    touch-action: none;
  }
  .body.foldable {
    padding-right: 36px;
  }
  .movable .body,
  .movable .steps {
    cursor: grab;
  }
  .movable .body:active,
  .movable .steps:active {
    cursor: grabbing;
  }
  .fold {
    position: absolute;
    top: 7px;
    right: 9px;
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 1px solid var(--line);
    border-radius: var(--r-1);
    background: var(--bg-1);
    color: var(--ink-2);
    cursor: pointer;
  }
  .fold:hover {
    border-color: var(--line-strong);
    color: var(--ink);
  }
  .steps {
    position: absolute;
    right: -1px;
    bottom: -1px;
    left: -1px;
    margin: 0;
    padding: 0;
    border-top: 1px dashed var(--line);
    list-style: none;
    touch-action: none;
  }
  .cell {
    position: absolute;
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 0 7px 0 10px;
    border: 1px solid color-mix(in oklch, var(--hue) 45%, var(--line));
    border-radius: var(--r-2);
    background: color-mix(in oklch, var(--hue) 9%, var(--bg-0));
  }
  .cell::before {
    content: '';
    position: absolute;
    inset: -1px auto -1px -1px;
    width: 4px;
    border-radius: var(--r-2) 0 0 var(--r-2);
    background: var(--hue);
  }
  .cell.conditional {
    border-style: dashed;
  }
  .words {
    display: grid;
    flex: 1;
    gap: 2px;
    min-width: 0;
  }
  .label,
  .detail {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .label {
    font: 600 var(--text-sm) / 1.2 var(--font-display);
  }
  .detail {
    font-size: 0.6875rem;
    color: var(--ink-2);
  }
  .arrow {
    position: absolute;
    display: grid;
    place-items: center;
    color: var(--ink-3);
    pointer-events: none;
  }
  /* Between two steps on a line, and under the last step of a line that carries on. */
  .arrow.next {
    top: 50%;
    right: -20px;
    translate: 0 -50%;
  }
  .arrow.down {
    right: 6px;
    bottom: -16px;
  }
  .arrow.below {
    bottom: -17px;
    left: 50%;
    translate: -50% 0;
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
    background: var(--hue);
    cursor: crosshair;
    touch-action: none;
  }
  .port.out::after {
    content: '';
    position: absolute;
    inset: -8px;
  }
  .port.out:hover {
    box-shadow: 0 0 0 4px color-mix(in oklch, var(--hue) 30%, transparent);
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
    opacity: 0;
    transition: opacity var(--fast) var(--ease);
  }
  /* Port names are wider than the space between cards, so they show for the node in hand. */
  .node:hover,
  .node.selected {
    z-index: 1;
  }
  .node:hover .port-name,
  .node.selected .port-name {
    opacity: 1;
  }
  @media (prefers-reduced-motion: reduce) {
    .node[data-state='running'] {
      animation: none;
      box-shadow: 0 0 0 3px var(--ember-soft);
    }
  }
</style>
