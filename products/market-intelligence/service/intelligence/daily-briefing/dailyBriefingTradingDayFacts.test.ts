import { describe, expect, it } from 'vitest'

import type { DailyBriefingDocument } from '../../../contracts/dailyBriefing'
import {
  briefingSessionDay,
  lastCompletedSessionDay,
  missingTradingDayDate,
  staleTradingDayFacts,
  tradingDayDateHints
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

const doc = (
  rows: readonly unknown[],
  windowEnd = '2026-11-29T00:30:00.000Z',
  session: DailyBriefingDocument['session'] | null = { dayType: 'closed', weekend: true, readingsDate: '2026-11-27' }
): DailyBriefingDocument => ({
  edition: { date: '2026-11-29', locale: 'zh-CN', generatedAt: windowEnd, windowStart: windowEnd, windowEnd, timeZone: 'Asia/Shanghai' },
  session,
  data: { market: [...rows], funds: [] }
}) as unknown as DailyBriefingDocument

describe('交易日窗口的读数属于哪一天', () => {
  it('日期戳读数取日期本身：11-27 那一场不是 ET 换算出来的 11-26', () => {
    const document = doc([etfRow('2026-11-27T00:00:00.000Z')])
    expect(briefingSessionDay(document)).toBe('2026-11-28')
    expect(staleTradingDayFacts(document)).toMatchObject([{ factId: 'data:etf-btc', day: '2026-11-27', token: '11-27' }])
    // 11-29 那一期：最近一场是 11-27，所以这四个字正是「上一交易日」。
    expect(lastCompletedSessionDay(document)).toBe('2026-11-27')
    expect(tradingDayDateHints(document)).toEqual({ 'data:etf-btc': { token: '11-27', lastSession: true } })
  })

  it('带时刻的读数按交易所当地日：美东 11-28 那一刻是本期那天的数，不算旧', () => {
    const document = doc([dollarRow('2026-11-29T00:15:00.000Z')])
    expect(staleTradingDayFacts(document)).toEqual([])
  })

  it('本期那天的数不要求日期：交易日、读数就是那一场', () => {
    const document = doc([etfRow('2026-11-26T00:00:00.000Z')], '2026-11-27T00:30:00.000Z', null)
    expect(briefingSessionDay(document)).toBe('2026-11-26')
    expect(staleTradingDayFacts(document)).toEqual([])
  })

  it('ETF 再迟一场时不配说「上一交易日」：只给日期，关系词由 lastSession 挡住', () => {
    // 没有 session 字段的那一期（旧 schema，或闭市表没读到）：只能退回截止那一刻的交易所日历日，
    // 11-25 不等于它，于是 lastSession=false —— 结论是「只写日期」，不会把两场前说成上一场。
    // 库里的 11-26/11-27/11-28 三期 session 为空是**旧 schema 17/18**，不是当天读表失败。
    const document = doc([etfRow('2026-11-25T00:00:00.000Z')], '2026-11-27T00:30:00.000Z', null)
    expect(lastCompletedSessionDay(document)).toBe('2026-11-26')
    expect(tradingDayDateHints(document)).toEqual({ 'data:etf-btc': { token: '11-25', lastSession: false } })

    // 闭市表读到了的那一期：上一场就是 11-25（11-26 感恩节休市），这四个字成立。
    const withCalendar = doc([etfRow('2026-11-25T00:00:00.000Z')], '2026-11-27T00:30:00.000Z', {
      dayType: 'closed', readingsDate: '2026-11-25'
    })
    expect(tradingDayDateHints(withCalendar)).toEqual({ 'data:etf-btc': { token: '11-25', lastSession: true } })
  })

  it('一段里引用两条不同交易日的事实：各自都带自己的日期才算过', () => {
    // 12-03 那期的形态：同一段里既引 10Y（12-01 那一场）又引 ETF（11-27 那一场）。
    const mixed = doc([
      etfRow('2026-11-27T00:00:00.000Z'),
      {
        id: 'us10y', labelKey: 'dailyBriefing.row.us10y',
        importance: { tier: 'support', source: 'rule', reasonCode: 'context' },
        state: 'available', value: { number: 5.06, format: 'yield' }, change: null,
        window: 'trading-day', observedAt: '2026-12-01T00:00:00.000Z'
      }
    ] as never, '2026-12-03T00:30:00.000Z', { dayType: 'closed', readingsWeekend: true, readingsDate: '2026-12-02' } as never)
    const facts = staleTradingDayFacts(mixed)
    // 两个日期都写了 → 过。
    expect(missingTradingDayDate('summary',
      '10 年期 5.06%（12-01），ETF 净流出 -3.89 亿美元（11-27）。', facts)).toBeUndefined()
    // 只写了一个 → 另一个仍被点名（防「只带一个日期」蒙混过关）。
    const onlyOne = missingTradingDayDate('summary', '10 年期 5.06%（12-01），ETF 净流出 -3.89 亿美元。', facts)
    expect(onlyOne).toContain('11-27')
  })

  it('同一天的几种正常写法都算说清了（12-03 那次就是只认 `12-01` 死的）', () => {
    const facts = staleTradingDayFacts(doc([etfRow('2026-12-01T00:00:00.000Z')], '2026-12-03T00:30:00.000Z', {
      dayType: 'closed', readingsDate: '2026-12-02'
    }))
    const number = 'ETF 净流出 -3.89 亿美元'
    for (const spelled of ['12-01 那一场', '12 月 1 日', '12月1日', '12/1', '2026-12-01 收盘']) {
      expect(missingTradingDayDate('watch', `${spelled} ${number}`, facts), spelled).toBeUndefined()
    }
    // 没写的照样拒；写了别的日期也不行。
    expect(missingTradingDayDate('watch', number, facts)).toContain('12-01')
    expect(missingTradingDayDate('watch', `11-27 ${number}`, facts)).toContain('12-01')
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
