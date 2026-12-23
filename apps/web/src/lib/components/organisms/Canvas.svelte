<script lang="ts">
  /**
   * The assembler's canvas. Steps are placed and wired here; every change goes
   * through the editor, so the Script view and the inspector stay in step.
   *
   * By default the steps wrap: they read left to right and continue on a new row
   * to suit the width of the window. That is only how they are drawn. Placing
   * them by hand instead uses the positions stored in the workflow.
   */
  import Maximize from '@lucide/svelte/icons/maximize';
  import Minus from '@lucide/svelte/icons/minus';
  import Plus from '@lucide/svelte/icons/plus';
  import Rows3 from '@lucide/svelte/icons/rows-3';
  import TextWrap from '@lucide/svelte/icons/text-wrap';
  import { type FlowBox, type Node, type Point, type StepStatus, roundedPath, stepGrid, wrapLayout, wrapRoute } from '@datakiln/schema';
  import { type Editor, NODE_H, NODE_W, inputPoint, outputPoint, wirePath } from '#lib/assembler/editor.svelte.ts';
  import Button from '#lib/components/atoms/Button.svelte';
  import ColourKey from '#lib/components/molecules/ColourKey.svelte';
  import { library } from '#lib/state/library.svelte.ts';
  import { toasts } from '#lib/state/toasts.svelte.ts';
  import { DOES, atomDoes, moleculeCells, nodeTile } from '#lib/util/chem.ts';
  import NodeCard from './NodeCard.svelte';

  let { editor, oninspect }: { editor: Editor; oninspect?: () => void } = $props();

  let el = $state<HTMLDivElement>();
  let pending = $state<{ from: string; port: string; x: number; y: number } | null>(null);
  let hover = $state<string | null>(null);
  let panning = $state(false);

  const MIN_K = 0.35;
  const MAX_K = 1.75;
  /** Space beside the wrapped rows. A wire that carries on to the next row runs through it. */
  const PAD = 32;
  /** Space below the rows that the canvas tools cover. */
  const BOTTOM = 56;
  const FLOW = { gapX: 44, gapY: 56, lane: 28 };
  /** An expanded molecule: its header is a node card and its steps are cells below. */
  const GRID = { minWidth: NODE_W, header: NODE_H, cellWidth: 188, cellHeight: 48, gapX: 22, gapY: 18, pad: 10 };

  function recall(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function keep(key: string, value: string): void {
    try {
      localStorage.setItem(key, value);
    } catch {
      // A browser that refuses storage only forgets the choice between visits.
    }
  }

  function list(text: string | null): string[] {
    try {
      const value: unknown = JSON.parse(text ?? '[]');
      return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
    } catch {
      return [];
    }
  }

  let size = $state({ width: 0, height: 0 });
  let keyHeight = $state(0);
  let wrap = $state(recall('datakiln.canvas.wrap') !== 'off');
  /** Molecules start open. The ones closed by hand are remembered for each workflow. */
  let folded = $state<Record<string, string[]>>({});
  const foldKey = $derived(`datakiln.canvas.collapsed.${editor.doc.id}`);
  const collapsed = $derived(folded[editor.doc.id] ?? list(recall(foldKey)));

  const byId = $derived(new Map(editor.doc.nodes.map((n) => [n.id, n])));
  const badEdges = $derived(new Set(editor.issues.filter((i) => i.edge).map((i) => i.edge!)));
  const zoom = $derived(editor.view.k);

  /** The molecule steps a node shows inside its frame, or null when it is a single card. */
  function openSteps(node: Node | undefined) {
    if (!node || node.kind !== 'molecule' || collapsed.includes(node.id)) return null;
    return editor.shape(node)?.molecule?.steps ?? null;
  }

  function sizeOf(id: string, room: number): { width: number; height: number } {
    const steps = openSteps(byId.get(id));
    return steps ? stepGrid(steps.length, room, GRID) : { width: NODE_W, height: NODE_H };
  }

  /** Width of a row, in canvas units, for a canvas this many pixels wide. */
  const rowWidth = (pixels: number, k: number): number => Math.max(NODE_W, Math.floor((pixels - PAD * 2) / k));

  function rowsFor(width: number) {
    return wrapLayout(editor.doc, {
      width,
      ...FLOW,
      size: sizeOf,
      // A molecule is squeezed into the end of a row only while three of its steps still fit side by side.
      minWidth: (id) => {
        const steps = openSteps(byId.get(id));
        return steps ? Math.min(width, stepGrid(Math.min(3, steps.length), Infinity, GRID).width) : NODE_W;
      },
    });
  }

  const flow = $derived(wrap ? rowsFor(rowWidth(size.width || 1000, zoom)) : null);
  /** Where every node is drawn. */
  const boxes = $derived<Record<string, FlowBox>>(
    flow ? flow.boxes : Object.fromEntries(editor.doc.nodes.map((n) => [n.id, { ...sizeOf(n.id, NODE_W), x: n.position.x, y: n.position.y, row: 0 }])),
  );

  const stepStates = $derived<Record<string, StepStatus>>(Object.fromEntries((editor.run?.steps ?? []).map((s) => [s.step, s.status])));

  function innerOf(node: Node, width: number) {
    const steps = openSteps(node);
    return steps ? { cells: moleculeCells(node.id, steps, stepStates), grid: stepGrid(steps.length, width, GRID) } : null;
  }

  /** The colours on screen, for the key. */
  const colours = $derived.by(() => {
    const seen = new Set<string>();
    for (const node of editor.doc.nodes) {
      if (node.kind === 'atom') seen.add(atomDoes(node.ref));
      else for (const step of editor.shape(node)?.molecule?.steps ?? []) seen.add(atomDoes(step.atom));
    }
    return DOES.filter((d) => seen.has(d));
  });

  function outputAt(node: Node, box: FlowBox, port: string): Point {
    const outputs = editor.shape(node)?.outputs ?? [];
    const index = Math.max(0, outputs.findIndex((p) => p.name === port));
    return outputPoint(box, index, Math.max(1, outputs.length));
  }

  const wires = $derived(
    editor.doc.edges.flatMap((edge) => {
      const from = byId.get(edge.from.node);
      const to = byId.get(edge.to.node);
      const source = boxes[edge.from.node];
      const target = boxes[edge.to.node];
      if (!from || !to || !source || !target) return [];
      const a = outputAt(from, source, edge.from.port);
      const b = inputPoint(target);
      let d = wirePath(a, b);
      let turn: Point | null = null;
      if (flow && target.row > source.row) {
        const column = Object.values(boxes).filter((o) => o.row === source.row && o.x === source.x);
        const route = wrapRoute({ ...a, row: source.row }, { ...b, row: target.row }, flow.rows, { gapY: FLOW.gapY, stub: 18, margin: -24, clear: Math.max(...column.map((o) => o.x + o.width)) });
        d = roundedPath(route);
        turn = route[1]!;
      }
      return [{ edge, d, turn, from, to, done: editor.states[from.id] === 'succeeded', bad: badEdges.has(edge.id) }];
    }),
  );
  const pendingPath = $derived.by(() => {
    if (!pending) return '';
    const from = byId.get(pending.from);
    const source = boxes[pending.from];
    if (!from || !source) return '';
    return wirePath(outputAt(from, source, pending.port), { x: pending.x, y: pending.y });
  });

  function world(event: { clientX: number; clientY: number }): { x: number; y: number } {
    const r = el!.getBoundingClientRect();
    return { x: (event.clientX - r.left - editor.view.x) / editor.view.k, y: (event.clientY - r.top - editor.view.y) / editor.view.k };
  }

  /** Room kept above the rows for the colour key. */
  const headroom = (): number => Math.max(48, keyHeight + 28);

  function zoomAt(clientX: number, clientY: number, factor: number): void {
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = clientX - r.left;
    const py = clientY - r.top;
    const k = Math.min(MAX_K, Math.max(MIN_K, editor.view.k * factor));
    const ratio = k / editor.view.k;
    // Wrapped rows re-flow as the zoom changes, so they stay against the left edge and grow from the top.
    if (wrap) editor.view = { x: PAD, y: headroom() - (headroom() - editor.view.y) * ratio, k };
    else editor.view = { x: px - (px - editor.view.x) * ratio, y: py - (py - editor.view.y) * ratio, k };
  }

  function zoomBy(factor: number): void {
    if (!el) return;
    const r = el.getBoundingClientRect();
    zoomAt(r.left + r.width / 2, r.top + r.height / 2, factor);
  }

  /**
   * Show every step, as large as fits. With `readable`, never shrink below a size at which step
   * names can be read: a long workflow then starts at its first step and is panned.
   */
  export function fit(readable = false): void {
    if (!el || editor.doc.nodes.length === 0) {
      editor.view = { x: 48, y: 48, k: 1 };
      return;
    }
    const r = el.getBoundingClientRect();
    if (wrap) {
      let k = 1;
      while (!readable && k > MIN_K && rowsFor(rowWidth(r.width, k)).height * k > r.height - headroom() - BOTTOM) k = Math.max(MIN_K, Math.round((k - 0.05) * 100) / 100);
      editor.view = { x: PAD, y: headroom(), k };
      return;
    }
    const all = Object.values(boxes);
    const left = Math.min(...all.map((b) => b.x));
    const top = Math.min(...all.map((b) => b.y));
    const width = Math.max(...all.map((b) => b.x + b.width)) - left;
    const height = Math.max(...all.map((b) => b.y + b.height)) - top;
    const pad = 48;
    const k = Math.min(1, Math.max(readable ? 0.8 : 0.3, Math.min((r.width - pad * 2) / width, (r.height - pad * 2 - 40) / height)));
    const x = width * k > r.width - pad * 2 ? pad - left * k : (r.width - width * k) / 2 - left * k;
    const y = height * k > r.height - pad * 2 - 40 ? pad - top * k : (r.height - 40 - height * k) / 2 - top * k;
    editor.view = { x: Math.round(x), y: Math.round(y), k };
  }

  /** Bring one step's header into view without changing the zoom. */
  function reveal(id: string): void {
    const box = boxes[id];
    if (!el || !box) return;
    const r = el.getBoundingClientRect();
    const { x, y, k } = editor.view;
    const left = box.x * k + x;
    const top = box.y * k + y;
    const margin = 32;
    let nx = x;
    let ny = y;
    if (left < margin) nx += margin - left;
    else if (left + box.width * k > r.width - margin) nx -= Math.min(left - margin, left + box.width * k - (r.width - margin));
    if (top < margin) ny += margin - top;
    else if (top + NODE_H * k > r.height - margin - BOTTOM) ny -= top + NODE_H * k - (r.height - margin - BOTTOM);
    if (nx !== x || ny !== y) editor.view = { x: nx, y: ny, k };
  }

  function toggleWrap(): void {
    wrap = !wrap;
    keep('datakiln.canvas.wrap', wrap ? 'on' : 'off');
    queueMicrotask(() => fit(true));
  }

  function fold(id: string): void {
    const next = collapsed.includes(id) ? collapsed.filter((c) => c !== id) : [...collapsed, id];
    keep(foldKey, JSON.stringify(next));
    folded = { ...folded, [editor.doc.id]: next };
  }

  // Re-wrap when the canvas changes size: the window, the side panels or the drawer.
  $effect(() => {
    if (!el) return;
    size = { width: el.clientWidth, height: el.clientHeight };
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect;
      if (width === 0 || (width === size.width && height === size.height)) return;
      const rewrapped = width !== size.width;
      size = { width, height };
      if (!wrap || !rewrapped) return;
      editor.view = { ...editor.view, x: PAD };
      if (editor.selected) reveal(editor.selected.id);
    });
    observer.observe(el);
    return () => observer.disconnect();
  });

  let lastRevealed = '';
  $effect(() => {
    const node = editor.selected;
    if (!node || node.id === lastRevealed) {
      if (!node) lastRevealed = '';
      return;
    }
    lastRevealed = node.id;
    reveal(node.id);
  });

  $effect(() => {
    if (!el) return;
    const onwheel = (event: WheelEvent): void => {
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) zoomAt(event.clientX, event.clientY, Math.exp(-event.deltaY * 0.0022));
      else editor.view = { ...editor.view, x: editor.view.x - event.deltaX, y: editor.view.y - event.deltaY };
    };
    // A browser scrolls a clipped box to bring a focused step into view. The canvas moves its content
    // by panning, so that scroll is turned into a pan and the box is put back where it was.
    const onscroll = (): void => {
      if (!el || (el.scrollLeft === 0 && el.scrollTop === 0)) return;
      editor.view = { ...editor.view, x: editor.view.x - el.scrollLeft, y: editor.view.y - el.scrollTop };
      el.scrollLeft = 0;
      el.scrollTop = 0;
    };
    el.addEventListener('wheel', onwheel, { passive: false });
    el.addEventListener('scroll', onscroll);
    return () => {
      el?.removeEventListener('wheel', onwheel);
      el?.removeEventListener('scroll', onscroll);
    };
  });

  /** Drag the whole canvas. `onclick` runs when the pointer did not move. */
  function pan(event: PointerEvent, onclick?: () => void): void {
    const start = { x: event.clientX, y: event.clientY, vx: editor.view.x, vy: editor.view.y };
    let moved = false;
    const move = (e: PointerEvent): void => {
      if (!moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 4) return;
      moved = true;
      panning = true;
      editor.view = { ...editor.view, x: start.vx + e.clientX - start.x, y: start.vy + e.clientY - start.y };
    };
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      panning = false;
      if (!moved) onclick?.();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  function backgroundDown(event: PointerEvent): void {
    if (event.button !== 0 && event.button !== 1) return;
    const target = event.target as Element;
    if (target.closest('[data-node], .tools, .wire-hit')) return;
    pan(event, () => editor.clearSelection());
  }

  function nodeDown(node: Node, event: PointerEvent): void {
    if (event.button !== 0) return;
    const additive = event.shiftKey || event.metaKey || event.ctrlKey;
    const wasSelected = editor.selection.includes(node.id);
    if (additive) editor.select(node.id, true);
    else if (!wasSelected) editor.select(node.id);
    else editor.selectedEdge = null;
    const narrow = (): void => {
      if (!additive && wasSelected && editor.selection.length > 1) editor.select(node.id);
    };
    // A wrapped step has no place of its own to be dragged to, so dragging it moves the view.
    if (wrap) return pan(event, narrow);

    const start = { x: event.clientX, y: event.clientY };
    let applied = { x: 0, y: 0 };
    let moved = false;
    const move = (e: PointerEvent): void => {
      if (!moved) {
        if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < 4) return;
        moved = true;
        editor.beginMove();
      }
      const total = { x: Math.round((e.clientX - start.x) / editor.view.k), y: Math.round((e.clientY - start.y) / editor.view.k) };
      editor.moveBy(editor.selection, total.x - applied.x, total.y - applied.y);
      applied = total;
    };
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (!moved) narrow();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  function nodeAt(event: { clientX: number; clientY: number }): string | null {
    return document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-node]')?.getAttribute('data-node') ?? null;
  }

  function portDown(node: Node, port: string, event: PointerEvent): void {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    pending = { from: node.id, port, ...world(event) };
    const move = (e: PointerEvent): void => {
      pending = { from: node.id, port, ...world(e) };
      const over = nodeAt(e);
      hover = over && over !== node.id ? over : null;
    };
    const up = (e: PointerEvent): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      const to = nodeAt(e);
      pending = null;
      hover = null;
      if (to && to !== node.id) {
        const refusal = editor.connect(node.id, port, to);
        if (refusal) toasts.bad(refusal);
      }
    };
    const cancel = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      pending = null;
      hover = null;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  }

  /** In wrapped rows the arrow keys go to the neighbouring step: along the plan, or up and down a row. */
  function walk(from: string, key: string): void {
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      if (!editor.selection.includes(from)) editor.select(from);
      editor.step(key === 'ArrowRight' ? 1 : -1);
    } else {
      const at = boxes[from]!;
      const beyond = Object.entries(boxes).filter(([, b]) => (key === 'ArrowDown' ? b.y > at.y : b.y < at.y));
      beyond.sort(([, a], [, b]) => Math.abs(a.y - at.y) - Math.abs(b.y - at.y) || Math.abs(a.x - at.x) - Math.abs(b.x - at.x));
      if (beyond[0]) editor.select(beyond[0][0]);
    }
    queueMicrotask(() => el?.querySelector<HTMLElement>(`[data-node="${editor.selection[0]}"] button.body`)?.focus({ preventScroll: true }));
  }

  function nodeKey(node: Node, event: KeyboardEvent): void {
    const step = event.shiftKey ? 64 : 16;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const delta = moves[event.key];
    if (delta && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      if (wrap) return walk(node.id, event.key);
      if (!editor.selection.includes(node.id)) editor.select(node.id);
      editor.nudge(delta[0], delta[1]);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      editor.select(node.id);
      oninspect?.();
    }
  }

  function drop(event: DragEvent): void {
    const raw = event.dataTransfer?.getData('application/x-datakiln-node');
    if (!raw) return;
    event.preventDefault();
    try {
      const { kind, ref } = JSON.parse(raw) as { kind: 'atom' | 'molecule'; ref: string };
      const at = world(event);
      editor.clearSelection();
      // Wrapped rows choose the place themselves, so the step is added at the end.
      editor.addNode(kind, ref, wrap ? undefined : { x: at.x - NODE_W / 2, y: at.y - NODE_H / 2 });
    } catch {
      toasts.bad('That could not be dropped here.');
    }
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="canvas"
  class:panning
  data-layout={wrap ? 'wrap' : 'free'}
  bind:this={el}
  role="group"
  aria-label="Workflow canvas. {editor.doc.nodes.length} steps."
  style:background-size="{24 * editor.view.k}px {24 * editor.view.k}px"
  style:background-position="{editor.view.x}px {editor.view.y}px"
  onpointerdown={backgroundDown}
  ondragover={(e) => {
    if (e.dataTransfer?.types.includes('application/x-datakiln-node')) e.preventDefault();
  }}
  ondrop={drop}
>
  <div class="world" style:transform="translate({editor.view.x}px, {editor.view.y}px) scale({editor.view.k})">
    <svg class="wires" aria-hidden={wires.length === 0 ? 'true' : undefined}>
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 1 L 9 5 L 0 9 z" fill="context-stroke" />
        </marker>
      </defs>
      {#each wires as wire (wire.edge.id)}
        <g class="wire" class:selected={editor.selectedEdge === wire.edge.id} class:done={wire.done} class:bad={wire.bad} data-edge={wire.edge.id}>
          <path class="line" d={wire.d} marker-end="url(#arrow)" />
          {#if wire.turn}
            <!-- Marks where a wire leaves its row to carry on below. -->
            <g class="turn" transform="translate({wire.turn.x} {wire.turn.y})" aria-hidden="true">
              <circle r="9" />
              <path d="M -4 -1.5 L 0 3 L 4 -1.5" />
            </g>
          {/if}
          <path
            class="wire-hit"
            d={wire.d}
            role="button"
            tabindex="0"
            aria-label="Wire from {wire.from.label ?? wire.from.id} ({wire.edge.from.port}) to {wire.to.label ?? wire.to.id}. Press Delete to remove."
            aria-pressed={editor.selectedEdge === wire.edge.id}
            onclick={(e) => {
              e.stopPropagation();
              editor.selectEdge(wire.edge.id);
            }}
            onfocus={() => editor.selectEdge(wire.edge.id)}
            onkeydown={(e) => {
              if (e.key === 'Delete' || e.key === 'Backspace') {
                e.preventDefault();
                e.stopPropagation();
                editor.disconnect(wire.edge.id);
              }
            }}
          />
        </g>
      {/each}
      {#if pendingPath}<path class="pending" d={pendingPath} />{/if}
    </svg>

    {#each editor.doc.nodes as node (node.id)}
      {@const box = boxes[node.id]!}
      <NodeCard
        {node}
        {box}
        shape={editor.shape(node)}
        tile={nodeTile(node, library.context)}
        inner={innerOf(node, box.width)}
        onfold={editor.shape(node)?.molecule ? () => fold(node.id) : undefined}
        movable={!wrap}
        selected={editor.selection.includes(node.id)}
        state={editor.states[node.id]}
        issues={editor.issuesFor(node.id)}
        index={editor.order.indexOf(node.id)}
        receiving={hover === node.id}
        onpointerdown={(e) => nodeDown(node, e)}
        onportdown={(port, e) => portDown(node, port, e)}
        onkeydown={(e) => nodeKey(node, e)}
        onfocus={() => {
          if (!editor.selection.includes(node.id)) editor.select(node.id);
        }}
      />
    {/each}
  </div>

  {#if editor.doc.nodes.length === 0}
    <div class="empty">
      <p class="eyebrow">Empty kiln</p>
      <h2>Load the first step</h2>
      <p>Choose a primitive or a molecule on the left. Each new step is placed after the selected one and wired to it.</p>
    </div>
  {/if}

  {#if colours.length > 0}
    <div class="colours" bind:clientHeight={keyHeight}><ColourKey does={colours} /></div>
  {/if}

  <div class="tools" data-print="hide">
    <Button size="sm" variant="ghost" label="Zoom out" onclick={() => zoomBy(1 / 1.2)}><Minus size={15} /></Button>
    <button type="button" class="zoom mono" disabled={Math.abs(zoom - 1) < 0.001} onclick={() => zoomBy(1 / editor.view.k)} title="Reset zoom to 100%">{Math.round(zoom * 100)}%</button>
    <Button size="sm" variant="ghost" label="Zoom in" onclick={() => zoomBy(1.2)}><Plus size={15} /></Button>
    <span class="sep"></span>
    <Button size="sm" variant="ghost" label="Fit every step in view" onclick={() => fit()}><Maximize size={15} /></Button>
    <Button size="sm" variant="ghost" label="Wrap steps to the window" aria-pressed={wrap} onclick={toggleWrap}><TextWrap size={15} /></Button>
    {#if !wrap}
      <Button size="sm" variant="ghost" label="Tidy the layout" onclick={() => (editor.tidy((id) => sizeOf(id, NODE_W)), queueMicrotask(() => fit(true)))}><Rows3 size={15} /></Button>
    {/if}
  </div>
</div>

<style>
  .canvas {
    position: relative;
    height: 100%;
    overflow: hidden;
    background-color: var(--bg-0);
    background-image: radial-gradient(circle at 1px 1px, var(--line-strong) 1px, transparent 0);
    cursor: default;
    touch-action: none;
    user-select: none;
  }
  .canvas.panning {
    cursor: grabbing;
  }
  .world {
    position: absolute;
    inset: 0 auto auto 0;
    width: 0;
    height: 0;
    transform-origin: 0 0;
  }
  .wires {
    position: absolute;
    inset: 0 auto auto 0;
    width: 1px;
    height: 1px;
    overflow: visible;
  }
  .line {
    fill: none;
    stroke: var(--ink-3);
    stroke-width: 2;
    transition: stroke var(--fast) var(--ease);
    pointer-events: none;
  }
  .wire-hit {
    fill: none;
    stroke: transparent;
    stroke-width: 16;
    cursor: pointer;
    outline: none;
  }
  .wire:hover .line {
    stroke: var(--ink);
  }
  .wire.done .line {
    stroke: var(--glaze);
  }
  .wire.bad .line {
    stroke: var(--bad);
    stroke-dasharray: 6 5;
  }
  .wire.selected .line,
  .wire:has(.wire-hit:focus-visible) .line {
    stroke: var(--ember);
    stroke-width: 3;
  }
  .turn {
    pointer-events: none;
  }
  .turn circle {
    fill: var(--bg-1);
    stroke: var(--ink-3);
    stroke-width: 1.5;
  }
  .turn path {
    fill: none;
    stroke: var(--ink);
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .wire.done .turn circle {
    stroke: var(--glaze);
  }
  .colours {
    position: absolute;
    top: var(--s-3);
    left: var(--s-3);
    max-width: calc(100% - 2 * var(--s-3));
    padding: 5px 10px;
    border: 1px solid var(--line);
    border-radius: var(--r-2);
    background: color-mix(in oklch, var(--bg-1) 92%, transparent);
    pointer-events: none;
  }
  .tools :global(button[aria-pressed='true']) {
    background: var(--bg-3);
    color: var(--ember);
  }
  .pending {
    fill: none;
    stroke: var(--glaze);
    stroke-width: 2;
    stroke-dasharray: 5 5;
    pointer-events: none;
  }
  .empty {
    position: absolute;
    inset: 0;
    display: grid;
    align-content: center;
    justify-items: center;
    gap: var(--s-2);
    padding: var(--s-6);
    text-align: center;
    pointer-events: none;
  }
  .empty h2 {
    font-size: var(--text-2xl);
  }
  .empty p:last-child {
    max-width: 44ch;
    color: var(--ink-2);
  }
  .tools {
    position: absolute;
    left: var(--s-3);
    bottom: var(--s-3);
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 3px;
    border: 1px solid var(--line);
    border-radius: var(--r-2);
    background: color-mix(in oklch, var(--bg-1) 92%, transparent);
    box-shadow: var(--shadow-1);
    backdrop-filter: blur(6px);
  }
  .zoom {
    min-width: 52px;
    height: 28px;
    border: 0;
    border-radius: var(--r-1);
    background: none;
    color: var(--ink-2);
    font-size: var(--text-xs);
  }
  .zoom:hover:not(:disabled) {
    background: var(--bg-2);
    color: var(--ink);
  }
  .sep {
    width: 1px;
    height: 18px;
    margin: 0 3px;
    background: var(--line);
  }
</style>
