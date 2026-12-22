import { describe, expect, it } from 'vitest'

import {
  applyNewsSentimentSettingsPatch,
  createDefaultNewsSentimentSettings,
  resolveNewsSentimentModel
} from './newsSentimentSettings'

describe('newsSentimentSettings', () => {
  it('defaults to model scoring enabled and no explicit binding', () => {
    const settings = createDefaultNewsSentimentSettings('2026-10-24T00:00:00.000Z')
    expect(settings).toEqual({
      modelScoringEnabled: true,
      providerId: '',
      modelId: '',
      updatedAt: '2026-10-24T00:00:00.000Z'
    })
  })

  it('uses the explicit binding and is unavailable when nothing is bound (no fast-model fallback)', () => {
    const unbound = resolveNewsSentimentModel({
      settings: createDefaultNewsSentimentSettings('2026-10-24T00:00:00.000Z')
    })
    expect(unbound).toEqual({ source: 'unavailable' })

    const bound = resolveNewsSentimentModel({
      settings: { providerId: 'p', modelId: 'explicit-model' }
    })
    expect(bound).toEqual({ source: 'explicit', providerId: 'p', modelId: 'explicit-model' })
  })

  it('applies a paired patch and keeps updatedAt fresh', () => {
    const current = createDefaultNewsSentimentSettings('2026-10-24T00:00:00.000Z')
    const next = applyNewsSentimentSettingsPatch(
      current,
      { providerId: 'p', modelId: 'm', modelScoringEnabled: false },
      '2026-10-24T01:00:00.000Z'
    )
    expect(next).toEqual({
      modelScoringEnabled: false,
      providerId: 'p',
      modelId: 'm',
      updatedAt: '2026-10-24T01:00:00.000Z'
    })
  })

  it('refuses a half-bound model and allows clearing both halves', () => {
    const current = createDefaultNewsSentimentSettings('2026-10-24T00:00:00.000Z')
    expect(() => applyNewsSentimentSettingsPatch(current, { providerId: 'p2' }, '2026-10-24T01:00:00.000Z')).toThrow()
    const bound = applyNewsSentimentSettingsPatch(
      current,
      { providerId: 'p', modelId: 'm' },
      '2026-10-24T00:30:00.000Z'
    )
    const cleared = applyNewsSentimentSettingsPatch(
      bound,
      { providerId: '', modelId: '' },
      '2026-10-24T01:00:00.000Z'
    )
    expect(cleared.providerId).toBe('')
    expect(cleared.modelId).toBe('')
  })
})
