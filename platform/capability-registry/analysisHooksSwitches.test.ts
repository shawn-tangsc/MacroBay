import { describe, expect, it } from 'vitest'

import { analysisHooksSwitchRowsOf } from './generate'

describe('analysis hooks switch generation guard', () => {
  it('accepts an identity that is assembled in the capability hooks registry', () => {
    expect(analysisHooksSwitchRowsOf('derivatives', [{ analysisId: 'open-interest' }], new Set(['open-interest'])))
      .toEqual([{ capabilityId: 'derivatives', analysisId: 'open-interest' }])
  })

  it('rejects an identity missing from the assembled hooks registry', () => {
    expect(() => analysisHooksSwitchRowsOf('derivatives', [{ analysisId: 'unknown' }], new Set(['open-interest'])))
      .toThrow(/未在已装配的 hooks 注册表中/u)
  })

  it('rejects a malformed declaration and duplicates', () => {
    expect(() => analysisHooksSwitchRowsOf('derivatives', null, new Set(['open-interest'])))
      .toThrow(/hooksSwitch/u)
    expect(() => analysisHooksSwitchRowsOf('derivatives', [{ analysisId: '' }], new Set(['open-interest'])))
      .toThrow(/analysisId/u)
    expect(() => analysisHooksSwitchRowsOf(
      'derivatives',
      [{ analysisId: 'open-interest' }, { analysisId: 'open-interest' }],
      new Set(['open-interest'])
    )).toThrow(/重复/u)
  })
})
