import { describe, expect, it } from 'vitest'

import { resolveTranslationModel } from './intelligenceTranslationModel'

describe('resolveTranslationModel', () => {
  it('uses the explicit binding when both halves are present', () => {
    expect(resolveTranslationModel({ settings: { providerId: 'p', modelId: 'm' } })).toEqual({
      source: 'explicit', providerId: 'p', modelId: 'm'
    })
  })

  it('falls back when nothing is bound (no platform default translation model)', () => {
    expect(resolveTranslationModel({ settings: { providerId: '', modelId: '' } })).toEqual({ source: 'fallback' })
    expect(resolveTranslationModel({ settings: { providerId: 'p' } })).toEqual({ source: 'fallback' })
  })
})
