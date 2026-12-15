import { describe, expect, it } from 'vitest'

import type { NewsSentimentRecord } from '../schema/newsSentiment'
import { createNewsSentimentSqliteStore } from '../news-sentiment/newsSentimentStore'
import { createNewsDetailMagnitudeOf } from './analysisNewsPushMagnitudeWiring'

/**
 * 殿详情量级读口（用户 2026-12-13：「为什么值得分析」看量级三字段）。
 *
 * 两条硬规矩都在这里钉住：
 * 1. **每次现取 store**：评分库重建会换实例，缓存构造那一刻的指针会让重建后永远读不到量级；
 * 2. 读不到 / 只有老 strength 的行 → `undefined`，**不回落 strength、不换算**。
 */

const ITEM_ID = 'item-binance-square-news:398176303996591'

function record(overrides: Partial<NewsSentimentRecord> = {}): NewsSentimentRecord {
  return {
    itemId: ITEM_ID,
    sourceId: 'binance-square-news',
    publishedAt: '2026-12-13T10:50:00.000Z',
    scoredAt: '2026-12-13T10:51:00.000Z',
    polarity: 'bearish',
    symbols: ['BTC'],
    reasonCode: 'news.exploit.v1',
    caveats: [],
    engine: 'model',
    ...overrides
  }
}

function storeWith(overrides: Partial<NewsSentimentRecord> = {}) {
  const store = createNewsSentimentSqliteStore(':memory:')
  store.upsertSentiment(record(overrides))
  return store
}

describe('殿详情量级读口：每次现取 store', () => {
  it('评分库重建换实例后仍读得到新库里的量级（缓存旧指针会红）', () => {
    let current = storeWith({ impactGrade: { score: 18, magnitude: 7, systemic: false, sensitivity: 'medium' } })
    const magnitudeOf = createNewsDetailMagnitudeOf(() => current)
    expect(magnitudeOf(ITEM_ID)).toEqual({ score: 18, magnitude: 7,systemic: false, sensitivity: 'medium' })

    // 重建：旧实例被换掉，新库里同一条的判定不同。
    current = storeWith({ impactGrade: { score: 27, magnitude: 9, systemic: true, sensitivity: 'high' } })
    expect(magnitudeOf(ITEM_ID)).toEqual({ score: 27, magnitude: 9,systemic: true, sensitivity: 'high' })
  })

  it('库缺席 / 条目没有记录 / 只有老 strength → undefined，不回落、不抛', () => {
    const missingStore = createNewsDetailMagnitudeOf(() => undefined)
    expect(missingStore(ITEM_ID)).toBeUndefined()

    const legacy = createNewsDetailMagnitudeOf(() => storeWith({ strength: 5 }))
    // 老行只有 strength：按不知道处理，绝不换算成量级。
    expect(legacy(ITEM_ID)).toBeUndefined()

    const other = createNewsDetailMagnitudeOf(() => storeWith({ impactGrade: { score: 18, magnitude: 7 } }))
    expect(other('item-not-scored')).toBeUndefined()
  })
})
