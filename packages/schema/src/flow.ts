/**
 * Word-wrap layout for the workflow canvas. Steps flow left to right by their
 * distance from the start and continue on a new row when the next one does not
 * fit the width available. Nothing here is written back to the workflow: the
 * same input always gives the same positions.
 */
import { topologicalOrder } from './compile.ts';
import type { Workflow } from './documents.ts';

export interface Point {
  x: number;
  y: number;
}

export interface FlowSize {
  width: number;
  height: number;
}

export interface FlowBox extends FlowSize, Point {
  row: number;
}

export interface FlowRow {
  y: number;
  height: number;
}

export interface FlowLayout {
  boxes: Record<string, FlowBox>;
  rows: FlowRow[];
  width: number;
  height: number;
}

export interface FlowOptions {
  /** Width available for one row. */
  width: number;
  /** Space between columns. */
  gapX: number;
  /** Space between rows. A wire that continues runs through the middle of it. */
  gapY: number;
  /** Space between steps stacked in one column. */
  lane: number;
  /** The size of a step when it may be no wider than `room`. */
  size: (id: string, room: number) => FlowSize;
  /** The narrowest a step may be made to share a row. Below it, the step starts a new row. */
  minWidth?: (id: string) => number;
}

/**
 * Columns in reading order: each connected group of steps in turn, and within a
 * group by distance from its start. Steps at the same distance share a column,
 * with the branch that goes furthest on top so that the main line reads straight.
 */
function columnsOf(wf: Pick<Workflow, 'nodes' | 'edges'>): string[][] {
  const parent = new Map(wf.nodes.map((n) => [n.id, n.id]));
  const find = (id: string): string => {
    let at = id;
    while (parent.get(at) !== at) at = parent.get(at)!;
    parent.set(id, at);
    return at;
  };
  for (const e of wf.edges) if (parent.has(e.from.node) && parent.has(e.to.node)) parent.set(find(e.from.node), find(e.to.node));

  const order = topologicalOrder(wf);
  const depth = new Map<string, number>();
  for (const id of order) {
    let d = 0;
    for (const e of wf.edges) if (e.to.node === id && depth.has(e.from.node)) d = Math.max(d, depth.get(e.from.node)! + 1);
    depth.set(id, d);
  }
  const reach = new Map<string, number>();
  for (const id of [...order].reverse()) {
    let r = 0;
    for (const e of wf.edges) if (e.from.node === id && reach.has(e.to.node)) r = Math.max(r, reach.get(e.to.node)! + 1);
    reach.set(id, r);
  }

  const groups = new Map<string, Map<number, string[]>>();
  for (const node of wf.nodes) {
    const root = find(node.id);
    const columns = groups.get(root) ?? new Map<number, string[]>();
    groups.set(root, columns);
    const d = depth.get(node.id) ?? 0;
    columns.set(d, [...(columns.get(d) ?? []), node.id]);
  }
  const further = (a: string, b: string): number => (reach.get(b) ?? 0) - (reach.get(a) ?? 0);
  return [...groups.values()].flatMap((columns) => [...columns.keys()].sort((a, b) => a - b).map((d) => columns.get(d)!.sort(further)));
}

export function wrapLayout(wf: Pick<Workflow, 'nodes' | 'edges'>, options: FlowOptions): FlowLayout {
  const boxes: Record<string, FlowBox> = {};
  const rows: FlowRow[] = [];
  let x = 0;
  let y = 0;
  let height = 0;
  let width = 0;
  for (const ids of columnsOf(wf)) {
    const min = Math.max(...ids.map((id) => options.minWidth?.(id) ?? options.size(id, options.width).width));
    if (x > 0 && options.width - x < min) {
      rows.push({ y, height });
      y += height + options.gapY;
      x = 0;
      height = 0;
    }
    const room = options.width - x;
    let top = y;
    let wide = 0;
    for (const id of ids) {
      const size = options.size(id, room);
      boxes[id] = { x, y: top, row: rows.length, width: size.width, height: size.height };
      top += size.height + options.lane;
      wide = Math.max(wide, size.width);
    }
    height = Math.max(height, top - options.lane - y);
    width = Math.max(width, x + wide);
    x += wide + options.gapX;
  }
  if (wf.nodes.length > 0) rows.push({ y, height });
  return { boxes, rows, width, height: y + height };
}

/**
 * The corner points of a wire that continues on a later row: out of the source,
 * down into the space under its row, back to the left, then into the target.
 * A wire that passes over whole rows runs down the left margin.
 */
export function wrapRoute(from: Point & { row: number }, to: Point & { row: number }, rows: readonly FlowRow[], options: { gapY: number; stub: number; margin: number; clear?: number }): Point[] {
  const source = rows[from.row]!;
  const under = source.y + source.height + options.gapY / 2;
  // `clear` is the right edge of the source's column, so the drop passes beside a wider step below.
  const out = Math.max(from.x, options.clear ?? from.x) + options.stub;
  const into = to.x - options.stub;
  const points: Point[] = [
    { x: from.x, y: from.y },
    { x: out, y: from.y },
    { x: out, y: under },
  ];
  if (to.row > from.row + 1) {
    const over = rows[to.row]!.y - options.gapY / 2;
    points.push({ x: options.margin, y: under }, { x: options.margin, y: over }, { x: into, y: over });
  } else points.push({ x: into, y: under });
  points.push({ x: into, y: to.y }, { x: to.x, y: to.y });
  return points;
}

/** An SVG path along the points with each corner rounded. */
export function roundedPath(points: readonly Point[], radius = 10): string {
  const first = points[0];
  if (!first) return '';
  const toward = (a: Point, b: Point, by: number): Point => {
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: a.x + ((b.x - a.x) / length) * by, y: a.y + ((b.y - a.y) / length) * by };
  };
  let d = `M ${first.x} ${first.y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const before = points[i - 1]!;
    const corner = points[i]!;
    const after = points[i + 1]!;
    const r = Math.min(radius, Math.hypot(corner.x - before.x, corner.y - before.y) / 2, Math.hypot(after.x - corner.x, after.y - corner.y) / 2);
    const a = toward(corner, before, r);
    const b = toward(corner, after, r);
    d += ` L ${a.x} ${a.y} Q ${corner.x} ${corner.y} ${b.x} ${b.y}`;
  }
  const last = points[points.length - 1]!;
  return `${d} L ${last.x} ${last.y}`;
}

export interface GridMetrics {
  /** The frame is never narrower than this. */
  minWidth: number;
  /** Height of the frame's own title, above its steps. */
  header: number;
  cellWidth: number;
  cellHeight: number;
  gapX: number;
  gapY: number;
  pad: number;
}

export interface StepGrid extends FlowSize {
  perLine: number;
  cells: (FlowSize & Point)[];
}

/** Steps inside a molecule's frame, wrapped into as many lines as the room needs. */
export function stepGrid(count: number, room: number, m: GridMetrics): StepGrid {
  const fits = Math.floor((room - 2 * m.pad + m.gapX) / (m.cellWidth + m.gapX));
  const perLine = Math.max(1, Math.min(fits, count));
  const width = Math.max(m.minWidth, perLine * m.cellWidth + (perLine - 1) * m.gapX + 2 * m.pad);
  const cellWidth = (width - 2 * m.pad - (perLine - 1) * m.gapX) / perLine;
  const lines = Math.ceil(count / perLine);
  const height = count === 0 ? m.header : m.header + 2 * m.pad + lines * m.cellHeight + (lines - 1) * m.gapY;
  const cells = Array.from({ length: count }, (_, i) => ({
    x: m.pad + (i % perLine) * (cellWidth + m.gapX),
    y: m.header + m.pad + Math.floor(i / perLine) * (m.cellHeight + m.gapY),
    width: cellWidth,
    height: m.cellHeight,
  }));
  return { width, height, perLine, cells };
}
