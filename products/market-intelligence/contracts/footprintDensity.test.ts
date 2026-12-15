import { describe, expect, it } from 'vitest'

import {
  coversWindow,
  footprintDensityPolicy,
  footprintUnavailable,
  isFootprintBands,
  isFootprintPriceBand
} from './footprintDensity'

const band = (lowPrice: number, highPrice: number, buyVolume = 10, sellVolume = 20) =>
  ({ lowPrice, highPrice, buyVolume, sellVolume })

describe('足迹图契约', () => {
  it('7 天窗口用 1 小时根，168 根正好盖满', () => {
    expect(footprintDensityPolicy.windowMs).toBe(7 * 24 * 60 * 60 * 1_000)
    expect(footprintDensityPolicy.barMs).toBe(60 * 60 * 1_000)
    expect(footprintDensityPolicy.bars).toBe(168)
    // 168 × 1h = 604,800,000ms = 正好 7 天；少一根就不满。
    expect(coversWindow({ bars: 168, barMs: 3_600_000, windowMs: 604_800_000 })).toBe(true)
    expect(coversWindow({ bars: 167, barMs: 3_600_000, windowMs: 604_800_000 })).toBe(false)
  })

  it('盖不满窗口就是读不到，不是「少了几天也能看」', () => {
    // 这条守的是「行头写 7 天、图上只有 3 天」那种静默缩水。
    expect(coversWindow({ bars: 300, barMs: 900_000, windowMs: 604_800_000 })).toBe(false)
    expect(coversWindow({ bars: 672, barMs: 900_000, windowMs: 604_800_000 })).toBe(true)
    expect(coversWindow({ bars: 0, barMs: 3_600_000, windowMs: 604_800_000 })).toBe(false)
    expect(coversWindow({ bars: Number.NaN, barMs: 3_600_000, windowMs: 604_800_000 })).toBe(false)
  })

  it('一档必须有宽度、有成交、值都有限且非负', () => {
    expect(isFootprintPriceBand(band(100, 200))).toBe(true)
    // 零宽、倒挂：图上画不出来，也说不清它归哪个价位。
    expect(isFootprintPriceBand(band(200, 200))).toBe(false)
    expect(isFootprintPriceBand(band(300, 200))).toBe(false)
    // 两侧都是 0：没成交的价位不该有带（补 0 只是让图多一根看不见的柱）。
    expect(isFootprintPriceBand(band(100, 200, 0, 0))).toBe(false)
    expect(isFootprintPriceBand(band(100, 200, -1, 5))).toBe(false)
    expect(isFootprintPriceBand(band(100, 200, Number.NaN, 5))).toBe(false)
    expect(isFootprintPriceBand({ lowPrice: 100 })).toBe(false)
    expect(isFootprintPriceBand(null)).toBe(false)
  })

  it('一组档必须升序且不重叠——重叠会把两档之和画成一条不存在的带', () => {
    expect(isFootprintBands([band(100, 200), band(200, 300)])).toBe(true)
    // 相接（200 起于上一档终点）允许；真正重叠才拒。
    expect(isFootprintBands([band(100, 200), band(199, 300)])).toBe(false)
    expect(isFootprintBands([band(200, 300), band(100, 200)])).toBe(false)
    // 空组合法：该资产一整个窗口没有成交 —— 那是「确实没有」，不是坏数据。
    expect(isFootprintBands([])).toBe(true)
    expect(isFootprintBands([band(100, 200)], 0)).toBe(false)
  })

  it('档数超上限只做结构拒绝，不许合并凑数', () => {
    const many = Array.from({ length: 121 }, (_, index) => band(index * 10, index * 10 + 10))
    expect(footprintDensityPolicy.maximumPriceBands).toBe(120)
    expect(isFootprintBands(many)).toBe(false)
    expect(isFootprintBands(many.slice(0, 120))).toBe(true)
  })

  it('量是 base 币，读不到只有一种出口', () => {
    expect(footprintDensityPolicy.quantityUnit).toBe('base')
    expect(footprintUnavailable()).toEqual({
      state: 'unavailable',
      failureCode: 'footprint-density-query-unavailable'
    })
  })
})
