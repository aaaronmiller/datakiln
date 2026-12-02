/**
 * Typed connection helpers for workflow ports.
 * Ported from a retired fork of WorkflowEditor. Pure functions, no UI side effects.
 */

export type DataKind =
  | 'text/plain'
  | 'text/markdown'
  | 'text/semantic'
  | 'html/url'
  | 'uri'
  | 'json'
  | 'file/path'
  | 'dom/clipboard'
  | 'dom/element'
  | 'bytes/blob'
  | 'transcript/vtt'
  | 'artifact/ref'
  | 'boolean'
  | 'user-feedback'
  | 'merge-result'

interface DataKindInfo {
  color: string
  label: string
  /** Kinds this kind can be used as without conversion (source is a subtype of target). */
  subtyping: DataKind[]
}

export const DATA_KIND_REGISTRY: Record<DataKind, DataKindInfo> = {
  'text/plain': { color: '#3B82F6', label: 'Text', subtyping: ['text/markdown', 'text/semantic', 'json'] },
  'text/markdown': { color: '#8B5CF6', label: 'Markdown', subtyping: ['text/semantic'] },
  'text/semantic': { color: '#A855F7', label: 'Semantic', subtyping: [] },
  'html/url': { color: '#EF4444', label: 'URL', subtyping: ['uri'] },
  'uri': { color: '#F97316', label: 'URI', subtyping: [] },
  'json': { color: '#10B981', label: 'JSON', subtyping: [] },
  'file/path': { color: '#F59E0B', label: 'File Path', subtyping: [] },
  'dom/clipboard': { color: '#EC4899', label: 'Clipboard', subtyping: [] },
  'dom/element': { color: '#6366F1', label: 'DOM Element', subtyping: [] },
  'bytes/blob': { color: '#6B7280', label: 'Binary', subtyping: [] },
  'transcript/vtt': { color: '#14B8A6', label: 'Transcript', subtyping: [] },
  'artifact/ref': { color: '#84CC16', label: 'Artifact', subtyping: [] },
  'boolean': { color: '#F59E0B', label: 'Boolean', subtyping: [] },
  'user-feedback': { color: '#8B5CF6', label: 'Feedback', subtyping: [] },
  'merge-result': { color: '#06B6D4', label: 'Merge Result', subtyping: [] },
}

/** Kinds that can be converted to another kind through an adapter step. */
const COERCION_PATHS: Partial<Record<DataKind, DataKind[]>> = {
  'dom/clipboard': ['text/plain', 'html/url'],
  'text/plain': ['json'],
  'json': ['text/plain'],
  'html/url': ['uri'],
}

export interface DataKindCompatibility {
  compatible: boolean
  confidence: 'exact' | 'subtype' | 'coercible' | 'incompatible'
  coercionPath?: DataKind[]
  adapterRequired?: boolean
}

export function isDataKindCompatible(source: DataKind, target: DataKind): DataKindCompatibility {
  if (source === target) {
    return { compatible: true, confidence: 'exact' }
  }
  if (DATA_KIND_REGISTRY[source].subtyping.includes(target)) {
    return { compatible: true, confidence: 'subtype' }
  }
  if (COERCION_PATHS[source]?.includes(target)) {
    return {
      compatible: true,
      confidence: 'coercible',
      coercionPath: [source, target],
      adapterRequired: true,
    }
  }
  return { compatible: false, confidence: 'incompatible' }
}
