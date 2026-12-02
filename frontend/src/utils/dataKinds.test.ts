import { describe, it, expect } from 'vitest'
import { isDataKindCompatible } from './dataKinds'

describe('isDataKindCompatible', () => {
  it('accepts identical kinds', () => {
    expect(isDataKindCompatible('json', 'json')).toEqual({ compatible: true, confidence: 'exact' })
  })

  it('accepts declared subtypes', () => {
    expect(isDataKindCompatible('text/plain', 'text/markdown').confidence).toBe('subtype')
  })

  it('flags coercible kinds as needing an adapter', () => {
    const result = isDataKindCompatible('dom/clipboard', 'text/plain')
    expect(result.compatible).toBe(true)
    expect(result.adapterRequired).toBe(true)
    expect(result.coercionPath).toEqual(['dom/clipboard', 'text/plain'])
  })

  it('rejects unrelated kinds', () => {
    expect(isDataKindCompatible('boolean', 'bytes/blob').compatible).toBe(false)
  })
})
