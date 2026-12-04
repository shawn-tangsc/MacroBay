import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { tierCoverageOf, unregisteredHighImportanceIndicators, untieredByDesign }
  from './marketCalendarTierCoverage'
import { marketCalendarTierByMetricKey } from './marketCalendarMetricTiers'

/**
 * **分级缺口守卫**（用户 2026-12-02：「那么重要的指标，怎么能漏掉呢」）。
 *
 * 判据只有一句话：**源自己标了 `high` 的美国经济指标，必须在分级表里，或在这张「有意不纳入」
 * 清单里并带理由**。缺一个就红——ADP 小非农在库里躺了几个月、值也有，格子与「最新已公布」
 * 里一次都没露过面，就是因为分级表漏了它、而表本身没有守卫。
 *
 * 两条用例各钉一半：
 * 1. **纯函数**：造一个既没分级、也不在清单里的码 → 报出来（这就是「第一次就红」）；
 *    登记进分级表、或进清单并写理由 → 不再报。
 * 2. **真库**：拿标准表里 real 的高重要性美国指标跑一遍，必须是空的（本机没有库就跳过）。
 */
describe('分级缺口守卫', () => {
  it('没分级也没理由的码会被报出来', () => {
    expect(unregisteredHighImportanceIndicators(['US.SOME_NEW_READING.SA.LEVEL']))
      .toEqual(['US.SOME_NEW_READING.SA.LEVEL'])
  })

  it('登记了分级就不再报', () => {
    // ADP 就是这条判据抓出来的那一个：2026-12-02 之前它既没分级、也不在任何清单里。
    expect(tierCoverageOf('US.ADP.SA.CHANGE')).toEqual({ kind: 'tiered', tier: 2 })
    expect(unregisteredHighImportanceIndicators(['US.ADP.SA.CHANGE'])).toEqual([])
  })

  it('命中「有意不纳入」的族就不再报——但每条规则的理由不许是空的', () => {
    // 按前缀命中：这一族里将来新增的测度自动落进同一条理由，不必逐码再登记。
    expect(tierCoverageOf('US.API_CRUDE_STOCKS.NONE.CHANGE')).toMatchObject({ kind: 'excluded' })
    expect(tierCoverageOf('US.API_CUSHING_STOCKS.NONE.CHANGE')).toMatchObject({ kind: 'excluded' })
    expect(unregisteredHighImportanceIndicators(['US.API_CRUDE_STOCKS.NONE.CHANGE'])).toEqual([])
    for (const rule of untieredByDesign) {
      expect(rule.reason.trim().length, `${rule.prefix} 的理由是空的`).toBeGreaterThan(4)
      // 前缀必须是「码族前缀」：以 `US.` 开头，且不以完整码段的形态冒充某个具体码。
      expect(rule.prefix.startsWith('US.')).toBe(true)
    }
  })

  it('同一支码不可能既分级又命中「不纳入」规则：两处各说一套，界面会跟着清单走', () => {
    const both = Object.keys(marketCalendarTierByMetricKey).filter((code) => (
      untieredByDesign.some((rule) => code.startsWith(rule.prefix))))
    expect(both).toEqual([])
  })
})

const databasePath = process.env.MACRO_CALENDAR_DB
  ?? `${process.env.HOME ?? ''}/Library/Application Support/MacroBay/products/market-intelligence/macro-calendar.sqlite`

describe.skipIf(!existsSync(databasePath))('真库：高重要性美国指标全都得有分级或理由', () => {
  it('标准表里 source 标了 high 的每一条，都能说出「为什么露/为什么不露」', () => {
    const database = new DatabaseSync(databasePath, { readOnly: true })
    try {
      const rows = database.prepare(`select distinct metric_key from mi_calendar_events
        where country_code = 'US' and event_type = 'economic-indicator' and importance = 'high'
          and metric_key like 'US.%'`).all() as { metric_key: string }[]
      const missing = unregisteredHighImportanceIndicators(rows.map((row) => row.metric_key))
      // 红的时候把缺的那些一并打出来：只说「有一条红」帮不了下一个人。
      expect(missing, `未登记分级的美国高重要性指标：${missing.join(', ')}`).toEqual([])
    } finally {
      database.close()
    }
  })
})