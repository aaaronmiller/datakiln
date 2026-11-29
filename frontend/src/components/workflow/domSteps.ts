/**
 * The DOM step grammar the backend engine runs (backend/app/services/dom_engine.py).
 * A dom_action node stores its steps in data.dom_action_sequence.
 */

export const DOM_VERBS = [
  'goto', 'click', 'fill', 'type', 'press', 'select', 'check', 'uncheck', 'hover',
  'upload', 'wait', 'capture', 'screenshot', 'assert', 'scroll', 'copy',
] as const
export type DomVerb = typeof DOM_VERBS[number]

export const WAIT_UNTIL = [
  'visible', 'hidden', 'attached', 'detached', 'url', 'load', 'domcontentloaded', 'networkidle', 'text', 'timeout',
] as const

export const CAPTURE_KINDS = ['text', 'html', 'value', 'attr', 'count'] as const

export interface DomStep {
  action: DomVerb
  target?: string
  fallback_targets?: string[]
  value?: string
  key?: string
  files?: string[]
  until?: string
  match?: string
  mode?: string
  attr?: string
  save_as?: string
  timeout_ms?: number
  delay_before_ms?: number
  optional?: boolean
  [extra: string]: unknown
}

/** Which fields a verb uses, so the editor only shows what matters. */
export const VERB_FIELDS: Record<DomVerb, Array<'target' | 'value' | 'key' | 'files' | 'until' | 'match' | 'mode' | 'save_as'>> = {
  goto: ['target'],
  click: ['target'],
  fill: ['target', 'value'],
  type: ['target', 'value'],
  press: ['target', 'key'],
  select: ['target', 'value'],
  check: ['target'],
  uncheck: ['target'],
  hover: ['target'],
  upload: ['target', 'files'],
  wait: ['until', 'target', 'match'],
  capture: ['target', 'mode', 'save_as'],
  screenshot: ['value', 'save_as'],
  assert: ['target', 'match'],
  scroll: ['target', 'value'],
  copy: ['target', 'save_as'],
}

const LEGACY_ACTION_MAP: Record<string, DomVerb> = {
  type: 'fill', input: 'fill', navigate: 'goto', open: 'goto', extract: 'capture', read: 'capture', waitFor: 'wait',
}

/** Read steps from a node's data, converting the older {selector, actionType, value, delay} list. */
export function readDomSteps(data: Record<string, unknown> | undefined): DomStep[] {
  if (!data) return []
  const seq = data.dom_action_sequence
  if (Array.isArray(seq)) return seq.filter((s): s is DomStep => !!s && typeof s === 'object' && 'action' in (s as object)) as DomStep[]
  const legacy = data.actions
  if (!Array.isArray(legacy)) return []
  const steps: DomStep[] = []
  const url = typeof data.url === 'string' ? data.url : ''
  if (url) steps.push({ action: 'goto', target: url })
  for (const raw of legacy) {
    if (!raw || typeof raw !== 'object') continue
    const a = raw as Record<string, unknown>
    const verb = String(a.action ?? a.actionType ?? 'click')
    const action = (DOM_VERBS as readonly string[]).includes(verb) && verb !== 'type' ? verb as DomVerb : (LEGACY_ACTION_MAP[verb] || 'click')
    const selector = String(a.target ?? a.selector ?? '')
    const step: DomStep = { action }
    if (selector) step.target = selector.startsWith('@') || /[#.[\]>:\s=]/.test(selector) ? selector : `@${selector}`
    if (a.value !== undefined && a.value !== '') step.value = String(a.value)
    if (typeof a.delay === 'number' && a.delay > 0) step.delay_before_ms = a.delay
    steps.push(step)
  }
  return steps
}

/** Drop empty fields so saved workflows stay readable. */
export function cleanStep(step: DomStep): DomStep {
  const out: DomStep = { action: step.action }
  for (const [k, v] of Object.entries(step)) {
    if (k === 'action' || v === undefined || v === null || v === '' || v === false) continue
    if (Array.isArray(v) && v.length === 0) continue
    out[k] = v
  }
  return out
}

export function describeStep(step: DomStep): string {
  const bits: string[] = [step.action]
  if (step.action === 'wait' && step.until) bits.push(step.until)
  if (step.target) bits.push(step.target)
  if (step.value) bits.push(`"${step.value}"`)
  if (step.save_as) bits.push(`→ ${step.save_as}`)
  return bits.join(' ')
}
