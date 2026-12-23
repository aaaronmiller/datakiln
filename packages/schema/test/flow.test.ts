import { describe, expect, test } from 'bun:test';
import { type FlowOptions, roundedPath, stepGrid, wrapLayout, wrapRoute } from '../src/index.ts';
import { edge, node, workflow } from './helpers.ts';

const chain = (...ids: string[]) =>
  workflow(
    ids.map((id) => node(id, 'page.click')),
    ids.slice(1).map((id, i) => edge(ids[i]!, id)),
  );

const options: FlowOptions = { width: 500, gapX: 40, gapY: 60, lane: 20, size: () => ({ width: 100, height: 50 }) };

describe('wrapLayout', () => {
  test('keeps a chain that fits on one row', () => {
    const flow = wrapLayout(chain('a', 'b', 'c'), options);
    expect(flow.rows).toEqual([{ y: 0, height: 50 }]);
    expect(['a', 'b', 'c'].map((id) => flow.boxes[id]!.x)).toEqual([0, 140, 280]);
  });

  test('continues on new rows, in reading order, without passing the width', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const flow = wrapLayout(chain(...ids), options);
    expect(ids.map((id) => flow.boxes[id]!.row)).toEqual([0, 0, 0, 1, 1, 1, 2]);
    expect(flow.rows.map((r) => r.y)).toEqual([0, 110, 220]);
    expect(flow.boxes['d']).toMatchObject({ x: 0, y: 110 });
    for (const box of Object.values(flow.boxes)) expect(box.x + box.width).toBeLessThanOrEqual(options.width);
  });

  test('uses more room when it is given more', () => {
    const wf = chain('a', 'b', 'c', 'd', 'e', 'f', 'g');
    expect(wrapLayout(wf, { ...options, width: 240 }).rows.length).toBe(4);
    expect(wrapLayout(wf, { ...options, width: 2000 }).rows.length).toBe(1);
  });

  test('always places a step that is wider than the row', () => {
    const flow = wrapLayout(chain('a', 'b'), { ...options, width: 60 });
    expect([flow.boxes['a']!.x, flow.boxes['b']!.x]).toEqual([0, 0]);
    expect(flow.rows.length).toBe(2);
  });

  test('stacks branches in one column and makes the row tall enough for them', () => {
    const wf = workflow([node('a', 'page.click'), node('b', 'page.click'), node('c', 'page.click'), node('d', 'page.click')], [edge('a', 'b'), edge('a', 'c'), edge('b', 'd'), edge('c', 'd')]);
    const flow = wrapLayout(wf, options);
    expect(flow.boxes['b']!.x).toBe(flow.boxes['c']!.x);
    expect(flow.boxes['c']!.y).toBe(70);
    expect(flow.rows).toEqual([{ y: 0, height: 120 }]);
    expect(flow.height).toBe(120);
  });

  test('puts the branch that carries on above the one that ends', () => {
    const wf = workflow([node('a', 'page.click'), node('side', 'page.click'), node('main', 'page.click'), node('end', 'page.click')], [edge('a', 'side'), edge('a', 'main'), edge('main', 'end')]);
    const flow = wrapLayout(wf, options);
    expect([flow.boxes['main']!.y, flow.boxes['side']!.y, flow.boxes['end']!.y]).toEqual([0, 70, 0]);
  });

  test('places a step that is not wired after the wired ones', () => {
    const wf = workflow([node('loose', 'page.click'), node('a', 'page.click'), node('b', 'page.click')], [edge('a', 'b')]);
    const flow = wrapLayout(wf, options);
    expect(flow.boxes['a']!.x).toBeGreaterThan(flow.boxes['loose']!.x);
    expect(flow.boxes['b']!.x).toBeGreaterThan(flow.boxes['a']!.x);
  });

  test('narrows a step into the room left on a row, down to its minimum', () => {
    const wf = chain('a', 'wide');
    const size = (id: string, room: number) => ({ width: id === 'wide' ? Math.min(400, room) : 100, height: 50 });
    const roomy = wrapLayout(wf, { ...options, size, minWidth: (id) => (id === 'wide' ? 300 : 100) });
    expect(roomy.boxes['wide']).toMatchObject({ x: 140, width: 360, row: 0 });
    const tight = wrapLayout(wf, { ...options, size, minWidth: (id) => (id === 'wide' ? 380 : 100) });
    expect(tight.boxes['wide']).toMatchObject({ x: 0, width: 400, row: 1 });
  });

  test('is empty for an empty workflow', () => {
    expect(wrapLayout(workflow([]), options)).toEqual({ boxes: {}, rows: [], width: 0, height: 0 });
  });
});

describe('wrapRoute', () => {
  const rows = [
    { y: 0, height: 50 },
    { y: 110, height: 50 },
    { y: 220, height: 50 },
  ];
  const at = { gapY: 60, stub: 18, margin: -24 };

  test('runs through the space under the row it leaves', () => {
    expect(wrapRoute({ x: 400, y: 25, row: 0 }, { x: 0, y: 135, row: 1 }, rows, at)).toEqual([
      { x: 400, y: 25 },
      { x: 418, y: 25 },
      { x: 418, y: 80 },
      { x: -18, y: 80 },
      { x: -18, y: 135 },
      { x: 0, y: 135 },
    ]);
  });

  test('goes down the margin to pass whole rows', () => {
    const points = wrapRoute({ x: 400, y: 25, row: 0 }, { x: 140, y: 245, row: 2 }, rows, at);
    expect(points.slice(3, 6)).toEqual([
      { x: -24, y: 80 },
      { x: -24, y: 190 },
      { x: 122, y: 190 },
    ]);
  });

  test('drops beside a wider step in the same column', () => {
    const points = wrapRoute({ x: 232, y: 25, row: 0 }, { x: 0, y: 135, row: 1 }, rows, { ...at, clear: 420 });
    expect([points[1]!.x, points[2]!.x]).toEqual([438, 438]);
  });

  test('draws from the first point to the last', () => {
    const d = roundedPath(wrapRoute({ x: 400, y: 25, row: 0 }, { x: 0, y: 135, row: 1 }, rows, at));
    expect(d.startsWith('M 400 25 ')).toBe(true);
    expect(d.endsWith(' L 0 135')).toBe(true);
    expect(d).not.toContain('NaN');
    expect(roundedPath([])).toBe('');
  });
});

describe('stepGrid', () => {
  const metrics = { minWidth: 232, header: 76, cellWidth: 100, cellHeight: 40, gapX: 20, gapY: 10, pad: 10 };

  test('wraps the steps of a molecule into lines that fit', () => {
    const grid = stepGrid(5, 360, metrics);
    expect(grid.perLine).toBe(3);
    expect(grid.width).toBe(360);
    expect(grid.height).toBe(76 + 20 + 40 * 2 + 10);
    expect(grid.cells[3]).toEqual({ x: 10, y: 136, width: 100, height: 40 });
  });

  test('falls back to one column and widens the cells to the frame', () => {
    const grid = stepGrid(3, 120, metrics);
    expect(grid.perLine).toBe(1);
    expect(grid.width).toBe(232);
    expect(grid.cells.map((c) => c.width)).toEqual([212, 212, 212]);
  });

  test('is only the header when there are no steps', () => {
    expect(stepGrid(0, 1000, metrics)).toMatchObject({ width: 232, height: 76, cells: [] });
  });
});
