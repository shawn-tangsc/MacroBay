import { describe, expect, it } from 'vitest'

import type { MarketCalendarOptionsExpiry } from '../../../contracts/macro/marketCalendarQueryContracts'
import { productText } from '../../shared/i18n/productText'
import { optionsExpiryDayCopy } from './optionsExpiryDayCopy'

/**
 * 期权到期那一行的取键与数字：四态各出各的词，`available` 才出两条腿。
 * 金额走 `formatDashboardNotional`，`{calls}`/`{puts}` 是 0–100 的整数、来自同一份快照。
 */
const calendarText = productText['zh-CN'].pages.intelligence.portal.calendar
const resolveKey = (key: string): string => {
  const suffix = 'pages.intelligence.portal.calendar.'
  if (!key.startsWith(suffix)) return ''
  let node: unknown = calendarText
  for (const part of key.slice(suffix.length).split('.')) {
    if (node === null || typeof node !== 'object') return ''
    node = (node as Record<string, unknown>)[part]
  }
  return typeof node === 'string' ? node : ''
}
const formatInstant = (instant: string): string => `T(${instant})`
const copy = (entry: Record<string, unknown>) =>
  optionsExpiryDayCopy({ day: '2026-11-13', ...entry } as MarketCalendarOptionsExpiry, resolveKey, formatInstant)

describe('options expiry day copy', () => {
  it('rounds the call/put split to whole percents from the same snapshot', () => {
    const result = copy({
      state: 'available', snapshotAt: '2026-11-12T08:00:00.000Z',
      btc: { notionalUsd: 1_200_000_000, callShare: 0.5234, putShare: 0.4766 },
      eth: { notionalUsd: 300_000_000, callShare: 0.4, putShare: 0.6 },
      totalNotionalUsd: 1_500_000_000
    })
    expect(result.label).toBe('Deribit 到期名义规模')
    expect(result.legs).toEqual([
      { symbol: 'BTC', amount: '$1.20B', share: '看涨 52% · 看跌 48%' },
      { symbol: 'ETH', amount: '$300M', share: '看涨 40% · 看跌 60%' }
    ])
    expect(result.helpLines).toEqual(['未平仓快照：T(2026-11-12T08:00:00.000Z)', calendarText.optionsExpiry.caveat])
    // 合计是卡片的：这里连字段都不带出去。
    expect(JSON.stringify(result)).not.toContain('1_500_000_000')
  })

  it('omits the split when this snapshot has no open interest split', () => {
    const result = copy({
      state: 'available', snapshotAt: '2026-11-12T08:00:00.000Z',
      btc: { notionalUsd: 1_200_000_000 }, eth: { notionalUsd: 300_000_000 },
      totalNotionalUsd: 1_500_000_000
    })
    expect(result.legs?.map((leg) => leg.share)).toEqual([undefined, undefined])
  })

  it('uses one word per state and never swaps them', () => {
    expect(copy({ state: 'not-collected' }).word).toBe('未接入')
    expect(copy({ state: 'unreadable' }).word).toBe('暂时读不到')
    expect(copy({ state: 'missing-underlying-price' }).word).toBe('未提供')
    for (const state of ['not-collected', 'unreadable', 'missing-underlying-price']) {
      expect(copy({ state }).legs, state).toBeUndefined()
      expect(copy({ state }).helpLines, state).toBeUndefined()
    }
  })
})