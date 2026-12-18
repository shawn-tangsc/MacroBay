import { describe, expect, it } from 'vitest'

import { readNewsMagnitudeOf } from './newsSentimentMagnitudeReader'
import { createNewsSentimentSqliteStore } from '@capabilities/intelligence'

function base(overrides: Record<string, unknown> = {}) {
  return {
    itemId: 'item-a',
    sourceId: 'coindesk-rss',
    publishedAt: '2026-12-13T10:00:00.000Z',
    scoredAt: '2026-12-13T10:01:00.000Z',
    polarity: 'neutral' as const,
    strength: 4,
    symbols: [],
    reasonCode: 'news.general.v1',
    caveats: [],
    engine: 'model' as const,
    ...overrides
  }
}

describe('按新闻取量级（只读 scoring_json）', () => {
  it('有量级：三字段原样返回', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment({ ...base(), impactGrade: { score: 20, magnitude: 8, systemic: true, sensitivity: 'high' } } as never)
    expect(readNewsMagnitudeOf(store, { eventGroupId: 'eg-1', itemId: 'item-a' })).toEqual({
      score: 20,
      magnitude: 8,
      systemic: true,
      sensitivity: 'high'
    })
  })

  it('老行只有 strength → undefined（不读、不换算）', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment(base() as never)
    expect(readNewsMagnitudeOf(store, { eventGroupId: 'eg-1', itemId: 'item-a' })).toBeUndefined()
  })

  it('空对象 / 没有这一行 / 只给 eventGroupId → undefined', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment({ ...base(), impactGrade: {} } as never)
    expect(readNewsMagnitudeOf(store, { eventGroupId: 'eg-1', itemId: 'item-a' })).toBeUndefined()
    expect(readNewsMagnitudeOf(store, { eventGroupId: 'eg-1', itemId: 'item-missing' })).toBeUndefined()
    expect(readNewsMagnitudeOf(store, { eventGroupId: 'eg-1' })).toBeUndefined()
  })

  it('同一进程两个库各读各的（没有模块级状态、不串库）', () => {
    const one = createNewsSentimentSqliteStore(':memory:')
    const two = createNewsSentimentSqliteStore(':memory:')
    one.upsertSentiment({ ...base(), impactGrade: { score: 27, magnitude: 9 } } as never)
    two.upsertSentiment({ ...base(), impactGrade: { score: 12, magnitude: 4 } } as never)
    expect(readNewsMagnitudeOf(one, { eventGroupId: 'eg-1', itemId: 'item-a' })).toEqual({ score: 27, magnitude: 9 })
    expect(readNewsMagnitudeOf(two, { eventGroupId: 'eg-1', itemId: 'item-a' })).toEqual({ score: 12, magnitude: 4 })
  })
})
