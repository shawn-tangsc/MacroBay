import { describe, expect, it } from 'vitest'

import { crossingHintRows, latestCrossingSentence } from './crossAssetChartCrossings'

/**
 * ⓘ 里那几行换人，与图下那句同源。
 *
 * 「同源是结构保证」不是判据——这条用例守的是**映射**：谁超过谁的方向、读的是哪份记录。
 * 方向写反时，图上那句与 ⓘ 那行会互相矛盾，而两边各自单看都像对的。
 */
const crossing = {
  a: 'btc' as const,
  b: 'eth' as const,
  reason: 'btc-eth' as const,
  previousAhead: 'eth' as const,
  currentAhead: 'btc' as const,
  observedAt: '2026-11-28T01:15:00.000Z',
  dedupeKey: 'btc-eth@2026-11-28T01:15:00.000Z'
}

describe('crossingHintRows', () => {
  it('keeps the direction of every record: who is ahead now, who was ahead before', () => {
    const rows = crossingHintRows([crossing])
    expect(rows).toHaveLength(1)
    // 现在领先的是 btc、原来是 eth——写反了这句话就变成「ETH 超过 BTC」，两条记录都对不上。
    expect(rows[0]).toEqual({ currentAhead: 'btc', previousAhead: 'eth' })
  })

  it('keeps one row per record, in the order the snapshot carried them', () => {
    const second = { ...crossing, reason: 'leader-change' as const, a: 'gold' as const, b: 'btc' as const, previousAhead: 'btc' as const, currentAhead: 'gold' as const, observedAt: '2026-11-28T01:30:00.000Z', dedupeKey: 'btc-gold@2026-11-28T01:30:00.000Z' }
    const rows = crossingHintRows([crossing, second])
    expect(rows.map(row => row.currentAhead)).toEqual(['btc', 'gold'])
  })

  it('says nothing when the window had no crossing — no empty row, no placeholder', () => {
    // 24h 档但这一段确实没翻：ⓘ 里不许冒出一行空的换人。
    expect(crossingHintRows([])).toEqual([])
    expect(crossingHintRows(undefined)).toEqual([])
  })
})

describe('latestCrossingSentence', () => {
  it('stays absent when there is no record, and reads the newest one when there is', () => {
    const copy = { crossingLatest: '最近一次：{crossing} · {clock}', crossingName: '{current} 超过 {previous}' }
    const nameOf = (id: string) => ({ btc: 'BTC', eth: 'ETH', gold: '黄金' } as Record<string, string>)[id] ?? id
    expect(latestCrossingSentence({ crossings: [], copy, nameOf, clockOf: () => '11-28 05:15' })).toBeUndefined()
    expect(latestCrossingSentence({
      crossings: [crossing] as never, copy, nameOf, clockOf: () => '11-28 05:15'
    })).toBe('最近一次：BTC 超过 ETH · 11-28 05:15')
  })
})
