import { describe, expect, it } from 'vitest'

import {
  buildIndexPriceSeriesReading, indexPriceSeriesWindow,
  type IndexPriceSeriesSource, type IndexStoredBar
} from '@capabilities/market-watch'

const AS_OF = '2026-12-26T00:00:00.000Z'
const AS_OF_MS = Date.parse(AS_OF)
const FIVE_MIN = 5 * 60_000
const HOUR = 60 * 60_000

const PROXY: IndexPriceSeriesSource = {
  indexSource: 'proxy', proxy: true, symbol: 'QQQUSDT', sourceId: 'binance-futures-positioning'
}
const REAL: IndexPriceSeriesSource = {
  indexSource: 'real', proxy: false, symbol: 'USTEC', sourceId: 'realmarketapi-market'
}

function storedBar(openMs: number, close: number, overrides: { high?: number; low?: number; volume?: string } = {}): IndexStoredBar {
  const text = (value: number) => String(value)
  return {
    barOpenMs: openMs, barEndMs: openMs + FIVE_MIN,
    open: text(close), high: text(overrides.high ?? close + 1), low: text(overrides.low ?? close - 1),
    close: text(close), volume: overrides.volume ?? '2'
  }
}

/** 7d 窗口（含锚点）的 5m bar：k=0 收在窗口起点，k=2016 收在 asOf。 */
function threeWeeksBars(): IndexStoredBar[] {
  const window = indexPriceSeriesWindow('7d', AS_OF_MS)
  return Array.from({ length: 2017 }, (_, k) =>
    storedBar(window.windowStartMs - FIVE_MIN + k * FIVE_MIN, 100 + k * 0.1))
}

describe('纳指价格级序列：只从已落库 5m bar 取真实价格', () => {
  it('7d：169 个整点收盘点，锚点是窗口起点那根收盘；高低带时点', () => {
    const window = indexPriceSeriesWindow('7d', AS_OF_MS)
    expect(window.windowStartMs).toBe(AS_OF_MS - 168 * HOUR)
    expect(window.points).toBe(169)
    const reading = buildIndexPriceSeriesReading({
      range: '7d', asOf: AS_OF, asOfMs: AS_OF_MS, bars: threeWeeksBars(), ...PROXY
    })
    expect(reading.ok).toBe(true)
    expect(reading.points).toHaveLength(169)
    expect(reading.coverage).toEqual({ count: 169, expectedCount: 169, complete: true })
    expect(reading.points[0]).toMatchObject({
      at: new Date(window.windowStartMs).toISOString(), close: 100
    })
    // 每个整点取「收在整点上的那根 5m bar」的收盘
    expect(reading.points[1]).toMatchObject({
      at: new Date(window.windowStartMs + HOUR).toISOString(), close: 100 + 12 * 0.1
    })
    expect(reading.points.at(-1)).toMatchObject({ at: AS_OF, close: 100 + 2016 * 0.1 })
    expect(reading.extremes).toEqual({
      high: 100 + 2016 * 0.1 + 1,
      low: 99,
      anchor: 100,
      highAt: AS_OF,
      lowAt: new Date(window.windowStartMs).toISOString()
    })
    expect(reading.points.every(point => point.volume === 2)).toBe(true)
  })

  it('24h：289 个 5m 点，不聚合、不改时刻', () => {
    const window = indexPriceSeriesWindow('24h', AS_OF_MS)
    expect(window.windowStartMs).toBe(AS_OF_MS - 288 * FIVE_MIN)
    const bars = Array.from({ length: 289 }, (_, k) =>
      storedBar(window.windowStartMs - FIVE_MIN + k * FIVE_MIN, 200 + k))
    const reading = buildIndexPriceSeriesReading({
      range: '24h', asOf: AS_OF, asOfMs: AS_OF_MS, bars, ...PROXY
    })
    expect(reading.points).toHaveLength(289)
    expect(reading.points[0]).toMatchObject({ at: new Date(window.windowStartMs).toISOString(), close: 200 })
    expect(reading.points.at(-1)).toMatchObject({ at: AS_OF, close: 200 + 288 })
    expect(reading.coverage).toEqual({ count: 289, expectedCount: 289, complete: true })
  })

  it('真指数（USTEC）不报量：volume 为 null（不是 0）；代理带真实量', () => {
    const bars = threeWeeksBars().map(bar => ({ ...bar, volume: '0' }))
    const real = buildIndexPriceSeriesReading({
      range: '7d', asOf: AS_OF, asOfMs: AS_OF_MS, bars, ...REAL
    })
    expect(real.points.every(point => point.volume === null)).toBe(true)
    const proxy = buildIndexPriceSeriesReading({
      range: '7d', asOf: AS_OF, asOfMs: AS_OF_MS, bars, ...PROXY
    })
    expect(proxy.points.every(point => point.volume === 0)).toBe(true)
  })

  it('缺一个整点只缺那个点（不补点、不插值），覆盖率标不完整；pre-window / post-window bar 不进', () => {
    const window = indexPriceSeriesWindow('7d', AS_OF_MS)
    // 去掉收在 windowStart + 1h 的那根（k=12）
    const bars = threeWeeksBars().filter((_, k) => k !== 12)
    // 窗口外的一根（窗口起点之前两小时）与 asOf 之后的一根
    bars.push(storedBar(window.windowStartMs - 2 * HOUR, 1))
    bars.push(storedBar(AS_OF_MS, 999))
    const reading = buildIndexPriceSeriesReading({
      range: '7d', asOf: AS_OF, asOfMs: AS_OF_MS, bars, ...PROXY
    })
    expect(reading.points).toHaveLength(168)
    expect(reading.coverage).toEqual({ count: 168, expectedCount: 169, complete: false })
    expect(reading.points.some(point => point.at === new Date(window.windowStartMs + HOUR).toISOString())).toBe(false)
    expect(reading.points.some(point => point.close === 999)).toBe(false)
  })

  it('冷层折叠的整点 bar（收线不在整点网格）不冒充小时收盘；锚点缺了就没有 extremes', () => {
    const window = indexPriceSeriesWindow('7d', AS_OF_MS)
    const bars = threeWeeksBars()
    // 伪造一根冷层折叠形态：23:00 开、收于 23:05 的「整点 bar」
    bars.push({
      barOpenMs: window.windowStartMs + 2 * HOUR, barEndMs: window.windowStartMs + 2 * HOUR + FIVE_MIN,
      open: '777', high: '778', low: '776', close: '777', volume: '9'
    })
    const reading = buildIndexPriceSeriesReading({
      range: '7d', asOf: AS_OF, asOfMs: AS_OF_MS, bars, ...PROXY
    })
    expect(reading.points).toHaveLength(169)
    expect(reading.points.every(point => Date.parse(point.at) % HOUR === 0)).toBe(true)
    // 那个整点的点仍是收在整点上的那根 5m bar，不被 23:05 的那根顶掉
    expect(reading.points.find(point => point.at === new Date(window.windowStartMs + 2 * HOUR).toISOString())?.close)
      .toBeCloseTo(100 + 24 * 0.1, 10)

    // 去掉锚点（k=0）
    const noAnchor = threeWeeksBars().filter((_, k) => k !== 0)
    const missing = buildIndexPriceSeriesReading({
      range: '7d', asOf: AS_OF, asOfMs: AS_OF_MS, bars: noAnchor, ...PROXY
    })
    expect(missing.extremes).toBeNull()
    expect(missing.points).toHaveLength(168)
  })

  it('坏 bar（非正价 / 高低倒挂 / 收在高低外）丢弃，不参与点与高低', () => {
    const window = indexPriceSeriesWindow('7d', AS_OF_MS)
    const bars = threeWeeksBars()
    bars.push({
      barOpenMs: window.windowStartMs + 3 * HOUR - FIVE_MIN, barEndMs: window.windowStartMs + 3 * HOUR,
      open: '100', high: '90', low: '110', close: '100', volume: '2'
    })
    bars.push({
      barOpenMs: window.windowStartMs + 4 * HOUR - FIVE_MIN, barEndMs: window.windowStartMs + 4 * HOUR,
      open: '100', high: '101', low: '99', close: '-5', volume: '2'
    })
    const reading = buildIndexPriceSeriesReading({
      range: '7d', asOf: AS_OF, asOfMs: AS_OF_MS, bars, ...PROXY
    })
    expect(reading.points).toHaveLength(169)
    expect(reading.extremes?.high).toBeCloseTo(100 + 2016 * 0.1 + 1, 10)
  })
})
