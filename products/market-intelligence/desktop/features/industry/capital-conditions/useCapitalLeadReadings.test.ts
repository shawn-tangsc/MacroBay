import { describe, expect, it } from 'vitest'

import { macroMarketDailySeries } from '../../../../service/intelligence/macro-market/macroMarketSeries'
import { capitalLeadGroupsOf } from './capitalLeadReadings'
import { leadSeries } from './useCapitalLeadReadings'

/**
 * 读口序列键 vs 卡上行键（界面设计 2026-12-13 复核时点出的静默风险）。
 *
 * 日元在库里有两条：`usd-jpy`（盘中 15 分钟 bar）与 `usd-jpy-official`（FRED 日线）。
 * 读口只认注册过的那条，请求写回 `usd-jpy` 会返回 `unknown-series`，随后被模型判成
 * 「未接入」——屏幕上写着「没接」，而真库有 382 天。这条用例就是为了让下次改回去时变红。
 */
describe('外部资金条件的序列键', () => {
  it('日元请求的是官方日线 usd-jpy-official，落到行键 usd-jpy', () => {
    const jpy = leadSeries.find(([, rowKey]) => rowKey === 'usd-jpy')
    expect(jpy?.[0]).toBe('usd-jpy-official')
    expect((leadSeries as readonly (readonly [string, string])[]).map(([series]) => series)).not.toContain('usd-jpy')
  })

  it('四条序列都在，行键与卡上的四行一一对应', () => {
    expect([...leadSeries].map(([, rowKey]) => rowKey).sort())
      .toEqual(['credit-spread-hy', 'credit-spread-ig', 'reverse-repo', 'usd-jpy'])
  })

  it('库里真有 382 天日线时，行是「有数」而不是「未接入」（今天的故障形态）', () => {
    // 请求键必须等于登记表里 DEXJPUS 落库的那条序列；写回 `usd-jpy` 就回 unknown-series，
    // 屏幕上会变成「未接入」——而库里明明有 382 天。
    const request = leadSeries.find(([, rowKey]) => rowKey === 'usd-jpy')?.[0]
    expect(request).toBe(macroMarketDailySeries.DEXJPUS)
    const readings = Array.from({ length: 382 }, (_, index) => {
      const date = new Date(Date.parse('2026-12-04T00:00:00.000Z') - index * 86_400_000).toISOString().slice(0, 10)
      return { date, value: 157.84 - index * 0.01 }
    })
    const groups = capitalLeadGroupsOf({
      'usd-jpy': { state: 'available', series: String(request), readings }
    })
    const row = groups.usd.rows.find((candidate) => candidate.id === 'usd-jpy')
    expect(row?.state).toBe('value')
    if (row?.state !== 'value') throw new Error('unreachable')
    expect(row.observedAt).toBe('2026-12-04')
    // 自然日窗口：382 天里只有最后 90 天进窗。
    expect(row.window.length).toBeLessThanOrEqual(90)
    expect(row.window.length).toBeGreaterThan(80)
  })
})
