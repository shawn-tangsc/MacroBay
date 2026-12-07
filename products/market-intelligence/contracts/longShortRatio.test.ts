import { describe, expect, it } from 'vitest'

import {
  coversRatioWindow,
  isLongShortRatioPoint,
  isLongShortRatioSeries,
  longShortRatioPolicy,
  longShortRatioUnavailable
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
    // 末点落后两个桶：这段没数据，不能当成「到 now」。
    expect(coversRatioWindow({
      firstObservedAt: '2026-11-30T05:00:00.000Z', lastObservedAt: '2026-12-07T03:00:00.000Z',
      asOf, barMs: hour, windowMs: sevenDays
    })).toBe(false)
    // 落后一个桶允许（最近一小时的结算还没出来）。
    expect(coversRatioWindow({
      firstObservedAt: '2026-11-30T05:00:00.000Z', lastObservedAt: '2026-12-07T04:00:00.000Z',
      asOf, barMs: hour, windowMs: sevenDays
    })).toBe(true)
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

  it('读不到只有一种出口', () => {
    expect(longShortRatioUnavailable()).toEqual({
      state: 'unavailable', failureCode: 'long-short-ratio-query-unavailable'
    })
  })
})
