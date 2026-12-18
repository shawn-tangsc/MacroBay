import { describe, expect, it } from 'vitest'

import {
  coversRatioWindow,
  hasAcceptableGaps,
  isLongShortRatioPoint,
  isLongShortRatioSeries,
  longShortRatioPolicy,
  longShortRatioUnavailable,
  longestConsecutiveGapMs
} from './longShortRatio'

const hour = 3_600_000
const at = (iso: string, ratio = 1.2) => ({ observedAt: iso, ratio })

describe('多空比契约', () => {
  it('三条序列的身份与 1 小时粒度是闭集', () => {
    expect(longShortRatioPolicy.series).toEqual(['topPositions', 'topAccounts', 'allAccounts'])
    expect(longShortRatioPolicy.barMs).toBe(hour)
    expect(longShortRatioPolicy.windowMs).toBe(7 * 24 * hour)
    expect(longShortRatioPolicy.maximumPoints).toBe(200)
  })

  it('首末盖满 7 天才算「近 7 天」', () => {
    const asOf = '2026-12-07T05:00:00.000Z'
    const sevenDays = 7 * 24 * hour
    expect(coversRatioWindow({
      firstObservedAt: '2026-11-30T05:00:00.000Z', lastObservedAt: '2026-12-07T05:00:00.000Z',
      asOf, barMs: hour, windowMs: sevenDays
    })).toBe(true)
    // 首点晚了 5 小时：只盖了 6 天多，不许叫近 7 天。
    expect(coversRatioWindow({
      firstObservedAt: '2026-11-30T10:00:00.000Z', lastObservedAt: '2026-12-07T05:00:00.000Z',
      asOf, barMs: hour, windowMs: sevenDays
    })).toBe(false)
  })

  it('缺口留在中间不影响覆盖判据，但末点不能落后太多', () => {
    const asOf = '2026-12-07T05:00:00.000Z'
    const sevenDays = 7 * 24 * hour
    // 中间缺小时：首末照样盖满。
    expect(coversRatioWindow({
      firstObservedAt: '2026-11-30T05:00:00.000Z', lastObservedAt: '2026-12-07T05:00:00.000Z',
      asOf, barMs: hour, windowMs: sevenDays
    })).toBe(true)
    // 落后两个桶允许：一刻钟那根还在形成，时间戳是起点（真机实测 17:23 最新已收盘是 16:00）。
    expect(coversRatioWindow({
      firstObservedAt: '2026-11-30T05:00:00.000Z', lastObservedAt: '2026-12-07T03:00:00.000Z',
      asOf, barMs: hour, windowMs: sevenDays
    })).toBe(true)
    // 落后三个桶：这段真的没数据，不能当成「到 now」。
    expect(coversRatioWindow({
      firstObservedAt: '2026-11-30T05:00:00.000Z', lastObservedAt: '2026-12-07T02:00:00.000Z',
      asOf, barMs: hour, windowMs: sevenDays
    })).toBe(false)
  })

  it('末点晚于 asOf 不是覆盖，是拿未来数据', () => {
    expect(coversRatioWindow({
      firstObservedAt: '2026-11-30T05:00:00.000Z', lastObservedAt: '2026-12-07T09:00:00.000Z',
      asOf: '2026-12-07T05:00:00.000Z', barMs: hour, windowMs: 7 * 24 * hour
    })).toBe(false)
  })

  it('一个点：时刻必须 canonical、比率必须为正且像比率', () => {
    expect(isLongShortRatioPoint(at('2026-12-07T05:00:00.000Z'))).toBe(true)
    expect(isLongShortRatioPoint(at('2026-12-07T05:00:00Z'))).toBe(false)
    expect(isLongShortRatioPoint({ observedAt: '2026-12-07T05:00:00.000Z', ratio: 0 })).toBe(false)
    expect(isLongShortRatioPoint({ observedAt: '2026-12-07T05:00:00.000Z', ratio: -1 })).toBe(false)
    // 过万说明字段拿错了（把价格当比值）。
    expect(isLongShortRatioPoint({ observedAt: '2026-12-07T05:00:00.000Z', ratio: 60_000 })).toBe(false)
    expect(isLongShortRatioPoint({ observedAt: '2026-12-07T05:00:00.000Z' })).toBe(false)
  })

  it('一条序列：升序、无重复、点数在上限内', () => {
    expect(isLongShortRatioSeries([at('2026-12-07T03:00:00.000Z'), at('2026-12-07T04:00:00.000Z')])).toBe(true)
    expect(isLongShortRatioSeries([at('2026-12-07T04:00:00.000Z'), at('2026-12-07T03:00:00.000Z')])).toBe(false)
    expect(isLongShortRatioSeries([at('2026-12-07T03:00:00.000Z'), at('2026-12-07T03:00:00.000Z')])).toBe(false)
    expect(isLongShortRatioSeries([])).toBe(false)
    expect(isLongShortRatioSeries([at('2026-12-07T03:00:00.000Z')], 0)).toBe(false)
  })


  it('连续缺口封顶在窗口的 1/5：到那程度「近 7 天」已经不成立', () => {
    const start = '2026-11-30T05:00:00.000Z'
    // 只量「相邻两点之间」，所以两点就够：多点会把剩余天数也算成一段空档。
    const gap = (hours: number) => [
      { observedAt: start, ratio: 1.2 },
      { observedAt: new Date(Date.parse(start) + hours * hour).toISOString(), ratio: 1.2 }
    ]
    // 7 天 / 5 = 33.6 小时：33 小时允许，34 小时判读不到。
    expect(longShortRatioPolicy.maximumConsecutiveGapMs).toBe((7 * 24 * hour) / 5)
    expect(longestConsecutiveGapMs(gap(33))).toBe(33 * hour)
    expect(hasAcceptableGaps(gap(33))).toBe(true)
    expect(hasAcceptableGaps(gap(34))).toBe(false)
    // 一个点、零点没有空档。
    expect(longestConsecutiveGapMs([])).toBe(0)
    expect(hasAcceptableGaps([{ observedAt: start, ratio: 1 }])).toBe(true)
  })

  it('读不到只有一种出口', () => {
    expect(longShortRatioUnavailable()).toEqual({
      state: 'unavailable', failureCode: 'long-short-ratio-query-unavailable'
    })
  })
})
