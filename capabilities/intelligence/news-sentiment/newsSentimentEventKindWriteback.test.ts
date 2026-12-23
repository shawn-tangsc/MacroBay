import { describe, expect, it } from 'vitest'

import type { NewsSentimentRecord } from '@capabilities/intelligence'
import { createNewsSentimentSqliteStore } from '@capabilities/intelligence'
import { createNewsMaterialStore, readNewsMaterialsOf } from '@capabilities/intelligence'

function sentiment(overrides: Partial<NewsSentimentRecord>): NewsSentimentRecord {
  return {
    itemId: 'item-a',
    sourceId: 'binance-square-news',
    publishedAt: '2026-12-24T01:00:00.000Z',
    scoredAt: '2026-12-24T01:01:00.000Z',
    polarity: 'neutral',
    strength: 3,
    confidence: 70,
    symbols: [],
    reasonCode: 'other',
    caveats: [],
    engine: 'model',
    modelRef: 'p:m',
    promptVersion: 'news-admission-v1',
    eventKind: 'other',
    ...overrides
  }
}

describe('event_kind 回写（S4，2026-12-24）', () => {
  it('updateEventKind 只改最新那一行，历史行原样保留', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment(sentiment({}))
    store.upsertSentiment(sentiment({
      scoredAt: '2026-12-24T01:05:00.000Z',
      promptVersion: 'news-admission-v2'
    }))

    expect(store.updateEventKind('item-a', 'corporate')).toBe(1)
    expect(store.getLatestSentiment('item-a', '2026-12-24T01:02:00.000Z')?.eventKind).toBe('other')
    expect(store.getLatestSentiment('item-a', '2026-12-24T01:10:00.000Z')?.eventKind).toBe('corporate')
  })

  it('模型没答出类时写回 NULL：不保留准入占位的 other', () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment(sentiment({}))
    store.updateEventKind('item-a', undefined)
    expect(store.getLatestSentiment('item-a', '2026-12-24T02:00:00.000Z')?.eventKind).toBeUndefined()
  })

  it('素材表同一字段后写的判读行覆盖准入占位的 other（按 at 先后合并）', () => {
    const material = createNewsMaterialStore(':memory:')
    material.append([
      { itemId: 'item-a', field: 'event_kind', source: 'scoring', textValue: 'other', at: '2026-12-24T01:01:00.000Z' },
      { itemId: 'item-a', field: 'event_kind', source: 'interpretation', textValue: 'corporate', at: '2026-12-24T01:10:00.000Z' }
    ])
    expect(readNewsMaterialsOf(material, 'item-a')?.text.event_kind).toBe('corporate')
  })
})
