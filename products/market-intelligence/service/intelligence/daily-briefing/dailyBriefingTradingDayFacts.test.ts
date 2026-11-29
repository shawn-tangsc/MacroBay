import { describe, expect, it } from 'vitest'

import type { DailyBriefingDocument } from '../../../contracts/dailyBriefing'
import {
  briefingSessionDay,
  missingTradingDayDate,
  staleTradingDayFacts,
  tradingDaySessionDates
} from './dailyBriefingTradingDayFacts'

/**
 * 「这条读数属于哪个交易日」的两种存法（用户 2026-11-29 的缺陷就出在这里）：
 *
 * - 日收盘读数（ETF 净流、10Y）存成 `YYYY-MM-DDT00:00:00.000Z` 的**日期戳**，日期本身就是那一场；
 * - 带时刻的读数（黄金、合成美元）存的是**那一刻**，要按交易所当地日判。
 *
 * 拿 ET 去换算日期戳会把 11-27 那场算成 11-26 —— 正文就会被要求写一个错的日期。
 */
const etfRow = (observedAt: string) => ({
  id: 'etf-btc', group: 'funds', labelKey: 'dailyBriefing.row.etfBtc',
  importance: { tier: 'must', source: 'rule', reasonCode: 'largest-move' },
  state: 'available', value: { number: -389_100_000, format: 'flow-usd' }, change: null,
  window: 'trading-day', observedAt
})

const dollarRow = (observedAt: string) => ({
  id: 'dxy', labelKey: 'dailyBriefing.row.dxySynthetic',
  importance: { tier: 'reference', source: 'rule', reasonCode: 'context' },
  state: 'available', value: { number: 104.01, format: 'level' },
  change: { value: 0.0023, unit: 'percent', window: '24h' },
  window: 'trading-day', observedAt
})

const doc = (rows: readonly unknown[], windowEnd = '2026-11-29T00:30:00.000Z'): DailyBriefingDocument => ({
  edition: { date: '2026-11-29', locale: 'zh-CN', generatedAt: windowEnd, windowStart: windowEnd, windowEnd, timeZone: 'Asia/Shanghai' },
  data: { market: [...rows], funds: [] }
}) as unknown as DailyBriefingDocument

describe('交易日窗口的读数属于哪一天', () => {
  it('日期戳读数取日期本身：11-27 那一场不是 ET 换算出来的 11-26', () => {
    const document = doc([etfRow('2026-11-27T00:00:00.000Z')])
    expect(briefingSessionDay(document)).toBe('2026-11-28')
    expect(staleTradingDayFacts(document)).toMatchObject([{ factId: 'data:etf-btc', day: '2026-11-27', token: '11-27' }])
    expect(tradingDaySessionDates(document)).toEqual({ 'data:etf-btc': '11-27' })
  })

  it('带时刻的读数按交易所当地日：美东 11-28 那一刻是本期那天的数，不算旧', () => {
    const document = doc([dollarRow('2026-11-29T00:15:00.000Z')])
    expect(staleTradingDayFacts(document)).toEqual([])
  })

  it('本期那天的数不要求日期：交易日、读数就是那一场', () => {
    const document = doc([etfRow('2026-11-26T00:00:00.000Z')], '2026-11-27T00:30:00.000Z')
    expect(briefingSessionDay(document)).toBe('2026-11-26')
    expect(staleTradingDayFacts(document)).toEqual([])
  })

  it('引用了数字却没写那天 → 点名那条事实与那一天；写了就放行', () => {
    const facts = staleTradingDayFacts(doc([etfRow('2026-11-27T00:00:00.000Z')]))
    const missing = missingTradingDayDate('summary', '比特币现货 ETF 净流出 -3.89 亿美元，卖压主导。', facts)
    expect(missing).toContain('data:etf-btc')
    expect(missing).toContain('11-27')
    expect(missingTradingDayDate('summary', '上一交易日（11-27）ETF 净流出 -3.89 亿美元。', facts)).toBeUndefined()
    // 没引用它就不该被要求：同一句里的钱是稳定币的数。
    expect(missingTradingDayDate('summary', '稳定币规模回落 -0.20%。', facts)).toBeUndefined()
  })
})
