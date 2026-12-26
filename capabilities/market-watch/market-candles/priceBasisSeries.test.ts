import { describe, expect, it } from 'vitest'

import type { CryptoSpotPriceBasis } from '@capabilities/shared-contracts'
import {
  buildPriceSeriesReading, priceSeriesWindow, sigma20dFromHourlyBars,
  utcDayCloseSigmaWindow, utcDayClosesFromHourlyBars, volumeSummaryOf,
  type CryptoSpotSeriesBar, type SigmaDayClose
} from '@capabilities/market-watch'

const AS_OF = '2026-12-26T00:00:00.000Z'
const AS_OF_MS = Date.parse(AS_OF)
const FIVE_MIN = 5 * 60_000
const HOUR = 60 * 60_000

const basis: CryptoSpotPriceBasis = {
  market: 'crypto-spot', instrument: 'btc', sourceId: 'binance-spot-market',
  venue: 'binance-spot', symbol: 'BTCUSDT', quoteCurrency: 'USDT'
}

function bar(openMs: number, close: number, overrides: Partial<CryptoSpotSeriesBar> = {}): CryptoSpotSeriesBar {
  return {
    openMs, closeMs: openMs + FIVE_MIN, open: close, high: close + 1, low: close - 1, close,
    volume: 2, sourceId: 'binance-spot-market', ...overrides
  }
}

function hourly(openMs: number, close: number): CryptoSpotSeriesBar {
  return {
    openMs, closeMs: openMs + HOUR, open: close, high: close + 1, low: close - 1, close,
    volume: 2, sourceId: 'binance-spot-market'
  }
}

describe('价格基序列：24h 5m 点 + 已发生高低（锚点、高低点时点）', () => {
  it('24h 窗口 289 点、锚点是窗口起点那根收盘，高低带时点；窗口外与未收盘的 bar 不进', () => {
    const window = priceSeriesWindow('24h', AS_OF_MS)
    expect(window.analysisEndMs).toBe(AS_OF_MS)
    expect(window.windowStartMs).toBe(AS_OF_MS - 288 * FIVE_MIN)

    const bars: CryptoSpotSeriesBar[] = []
    for (let index = 0; index <= 288; index += 1) {
      const openMs = window.windowStartMs - FIVE_MIN + index * FIVE_MIN
      const close = 100 + index
      bars.push({
        // 第 0 根是收在窗口起点的那根锚点 bar；最后一根收在 analysisEnd
        openMs, closeMs: openMs + FIVE_MIN, open: close, high: close + (index === 150 ? 50 : 1),
        low: close - (index === 40 ? 60 : 1), close, volume: 2 + index % 3, sourceId: 'binance-spot-market'
      })
    }
    // 更早的一根与未收线的一根都不许进
    bars.unshift(bar(window.windowStartMs - 2 * FIVE_MIN, 50))
    bars.push(bar(window.analysisEndMs, 999))

    const reading = buildPriceSeriesReading({
      instrument: 'btc', priceBasis: basis, range: '24h', asOf: AS_OF, asOfMs: AS_OF_MS, bars
    })
    expect(reading.ok).toBe(true)
    if (!reading.ok) return
    expect(reading.points).toHaveLength(289)
    expect(reading.points[0]).toMatchObject({ at: new Date(window.windowStartMs).toISOString(), close: 100 })
    expect(reading.points.at(-1)).toMatchObject({ at: AS_OF, close: 388 })
    expect(reading.coverage).toEqual({ count: 289, expectedCount: 289, complete: true })
    expect(reading.extremes).toEqual({
      high: 389,
      low: 80, // index=40 那根 close 140 - 60
      anchor: 100,
      highAt: AS_OF,
      lowAt: new Date(window.windowStartMs + 40 * FIVE_MIN).toISOString()
    })
  })

  it('缺 bar 只缺该点（不补点、不插值）；覆盖率标 complete=false', () => {
    const window = priceSeriesWindow('24h', AS_OF_MS)
    const bars: CryptoSpotSeriesBar[] = []
    for (let index = 0; index <= 288; index += 1) {
      if (index === 10) continue // 缺一根
      const openMs = window.windowStartMs - FIVE_MIN + index * FIVE_MIN
      bars.push(bar(openMs, 100 + index))
    }
    const reading = buildPriceSeriesReading({
      instrument: 'btc', priceBasis: basis, range: '24h', asOf: AS_OF, asOfMs: AS_OF_MS, bars
    })
    expect(reading.ok).toBe(true)
    if (!reading.ok) return
    expect(reading.points).toHaveLength(288)
    expect(reading.coverage).toEqual({ count: 288, expectedCount: 289, complete: false })
    expect(reading.points.some(point => point.close === 110)).toBe(false)
  })

  it('锚点那根缺了就没有 extremes（不拿最近一根顶替）', () => {
    const window = priceSeriesWindow('24h', AS_OF_MS)
    const bars = Array.from({ length: 288 }, (_, index) =>
      bar(window.windowStartMs + index * FIVE_MIN, 100 + index))
    const reading = buildPriceSeriesReading({
      instrument: 'btc', priceBasis: basis, range: '24h', asOf: AS_OF, asOfMs: AS_OF_MS, bars
    })
    expect(reading.ok).toBe(true)
    if (!reading.ok) return
    expect(reading.extremes).toBeNull()
  })

  it('7d：169 个 1h 点，锚点是 7 天前那一根的收盘；高点 / 低点时刻是所在小时末', () => {
    const window = priceSeriesWindow('7d', AS_OF_MS)
    expect(window.windowStartMs).toBe(AS_OF_MS - 168 * HOUR)
    const bars: CryptoSpotSeriesBar[] = []
    for (let index = 0; index <= 168; index += 1) {
      const openMs = window.windowStartMs - HOUR + index * HOUR
      bars.push(hourly(openMs, 200 + index))
    }
    const reading = buildPriceSeriesReading({
      instrument: 'btc', priceBasis: basis, range: '7d', asOf: AS_OF, asOfMs: AS_OF_MS, bars
    })
    expect(reading.ok).toBe(true)
    if (!reading.ok) return
    expect(reading.points).toHaveLength(169)
    expect(reading.extremes).toMatchObject({
      anchor: 200,
      high: 200 + 168 + 1,
      low: 199,
      highAt: AS_OF,
      lowAt: new Date(window.windowStartMs).toISOString()
    })
  })

  it('成交量合计只加基础币 volume；一个 volume 都没有就返回 null（不写 0）', () => {
    const window = priceSeriesWindow('24h', AS_OF_MS)
    const bars = Array.from({ length: 289 }, (_, index) =>
      bar(window.windowStartMs - FIVE_MIN + index * FIVE_MIN, 100 + index))
    const reading = buildPriceSeriesReading({
      instrument: 'btc', priceBasis: basis, range: '24h', asOf: AS_OF, asOfMs: AS_OF_MS, bars
    })
    expect(volumeSummaryOf(reading)).toEqual({ base: 289 * 2, observedAt: AS_OF, complete: true })

    const noVolume = bars.map(entry => ({ ...entry, volume: Number.NaN }))
    const empty = buildPriceSeriesReading({
      instrument: 'btc', priceBasis: basis, range: '24h', asOf: AS_OF, asOfMs: AS_OF_MS, bars: noVolume
    })
    if (!empty.ok) throw new Error('unexpected')
    expect(empty.points.every(point => point.volume === null)).toBe(true)
    expect(volumeSummaryOf(empty)).toBeNull()
  })
})

describe('UTC 日收盘（现货小时线）→ 日线 → σ', () => {
  function closesForDays(values: readonly number[]): CryptoSpotSeriesBar[] {
    const window = utcDayCloseSigmaWindow(AS_OF_MS)
    const bars: CryptoSpotSeriesBar[] = []
    values.forEach((value, dayIndex) => {
      const dayStart = window.fromDayStartMs + dayIndex * 86_400_000
      for (let hour = 0; hour < 24; hour += 1) {
        bars.push(hourly(dayStart + hour * HOUR, hour === 23 ? value : value / 2))
      }
    })
    return bars
  }

  it('逐日走 closeAtUtcDay 取 23:00 小时线收盘，粒度如实标 1h（热层也不误标 5m）', () => {
    const values = Array.from({ length: 21 }, (_, index) => 100 + index)
    const bars = closesForDays(values)
    const window = utcDayCloseSigmaWindow(AS_OF_MS)
    const closes = utcDayClosesFromHourlyBars({
      bars, asOfMs: AS_OF_MS, symbol: 'BTCUSDT', days: window.days
    })
    expect(closes.size).toBe(21)
    expect(closes.get('2026-12-25')).toMatchObject({ value: 120, resolution: '1h' })
    // 热层内（最后 8 天）也不误标 5m
    expect(closes.get('2026-12-24')?.resolution).toBe('1h')
    expect(closes.get(window.days[0]!)).toMatchObject({ value: 100, resolution: '1h' })
  })

  it('缺一天 → σ 缺失 + 原因；21 天齐 → σ 数值与 n−1 样本标准差一致', () => {
    const values = Array.from({ length: 21 }, (_, index) => 100 + index)
    const complete = sigma20dFromHourlyBars({ instrument: 'btc', bars: closesForDays(values), asOfMs: AS_OF_MS })
    expect(complete.sampleCount).toBe(20)
    expect(complete.missingReason).toBeUndefined()
    const returns = values.slice(1).map((value, index) => value / values[index]! - 1)
    const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length
    const expected = Math.sqrt(returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / 19)
    expect(complete.value!).toBeCloseTo(expected * 100, 12)

    const missingDay = closesForDays(values).filter(bar => {
      const dayStart = utcDayCloseSigmaWindow(AS_OF_MS).fromDayStartMs + 3 * 86_400_000
      return bar.openMs < dayStart || bar.openMs >= dayStart + 86_400_000
    })
    const missing = sigma20dFromHourlyBars({ instrument: 'btc', bars: missingDay, asOfMs: AS_OF_MS })
    expect(missing.value).toBeNull()
    expect(missing.missingReason).toBe('insufficient-utc-day-closes')
    expect(missing.sampleCount).toBe(18)
  })

  it('收盘来自小时线不是合成日线：逐日只看收线不晚于次日零点的那一根', () => {
    const window = utcDayCloseSigmaWindow(AS_OF_MS)
    const bars = closesForDays(Array.from({ length: 21 }, (_, index) => 100 + index))
    const closes = utcDayClosesFromHourlyBars({
      bars, asOfMs: AS_OF_MS, symbol: 'BTCUSDT', days: window.days
    }) as ReadonlyMap<string, SigmaDayClose>
    const last = closes.get('2026-12-25')!
    expect(last).toEqual({ day: '2026-12-25', value: 120, resolution: '1h' })
  })
})
