import type { Edge, Node } from '@xyflow/react'

/** Node data keys that only describe the current run; never saved or sent. */
export const RUN_LOCAL_KEYS = new Set(['run_status', 'run_error'])

const DEFAULT_EDGE_STYLE = { stroke: '#6366F1', strokeWidth: 2 }

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/**
 * Turn saved workflow nodes ({id, type, name, position, data}) into canvas nodes.
 * Unknown node types render with the generic card.
 */
export function toCanvasNodes(raw: Array<Record<string, unknown>>, knownTypes: string[]): Node[] {
  return raw.map((n, i) => {
    const data = isRecord(n.data) ? { ...n.data } : {}
    for (const key of RUN_LOCAL_KEYS) delete data[key]
    const nodeType = String(data.type || n.type || 'custom')
    const position = isRecord(n.position) && typeof n.position.x === 'number' && typeof n.position.y === 'number'
      ? { x: n.position.x, y: n.position.y }
      : { x: 200 + (i % 4) * 260, y: 120 + Math.floor(i / 4) * 160 }
    const name = String(data.name || n.name || n.id || `Node ${i + 1}`)
    return {
      id: String(n.id || `n-${i}`),
      type: knownTypes.includes(nodeType) ? nodeType : 'custom',
      position,
      data: { label: String(data.label || name), ...data, name, type: nodeType },
    }
  })
}

/** Turn saved edges into canvas edges, keeping the ports they connect. */
export function toCanvasEdges(raw: Array<Record<string, unknown>>): Edge[] {
  return raw
    .map((e, i) => {
      const source = String(e.source ?? e.from ?? '')
      const target = String(e.target ?? e.to ?? '')
      const meta = isRecord(e.meta) ? e.meta : {}
      const sourceHandle = (e.sourceHandle ?? meta.source_port) as string | undefined
      const targetHandle = (e.targetHandle ?? meta.target_port) as string | undefined
      const edge: Edge = { id: String(e.id || `e-${i}`), source, target, animated: true, style: DEFAULT_EDGE_STYLE }
      if (sourceHandle) edge.sourceHandle = String(sourceHandle)
      if (targetHandle) edge.targetHandle = String(targetHandle)
      return edge
    })
    .filter(e => e.source && e.target)
}

/** True when adding source -> target would close a loop (the target already reaches the source). */
export function wouldCreateCycle(edges: Array<Pick<Edge, 'source' | 'target'>>, source: string, target: string): boolean {
  if (source === target) return true
  const next = new Map<string, string[]>()
  for (const e of edges) {
    const list = next.get(e.source)
    if (list) list.push(e.target)
    else next.set(e.source, [e.target])
  }
  const seen = new Set<string>()
  const stack = [target]
  while (stack.length) {
    const id = stack.pop() as string
    if (id === source) return true
    if (seen.has(id)) continue
    seen.add(id)
    for (const n of next.get(id) || []) stack.push(n)
  }
  return false
}

/** The planner names expanded molecule steps "<node>__<inner>"; map them back to the canvas node. */
export const baseNodeId = (plannedId: string): string => {
  const cut = plannedId.indexOf('__')
  return cut > 0 ? plannedId.slice(0, cut) : plannedId
}
