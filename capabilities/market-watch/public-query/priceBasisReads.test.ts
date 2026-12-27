import { afterEach, describe, expect, it, vi } from 'vitest'

import type { CryptoSpotPriceBasis, PriceBasis } from '@capabilities/shared-contracts'
import {
  configureCryptoSpotSeriesReads,
  configureCryptoSpotSeriesReadsFromProfiles,
  marketWatchReadPorts,
  readPriceBasisSnapshot,
  readPriceSeries,
  readSigma20d,
  utcDayCloseSigmaWindow,
  type CryptoSpotSeriesBar, type CryptoSpotSeriesInput, type CryptoSpotSeriesResult
} from '@capabilities/market-watch'

const AS_OF = '2026-12-26T00:00:00.000Z'
const AS_OF_MS = Date.parse(AS_OF)
const HOUR = 3_600_000
const FIVE_MIN = 5 * 60_000

const spotBasis: CryptoSpotPriceBasis = {
  market: 'crypto-spot', instrument: 'btc', sourceId: 'binance-spot-market',
  venue: 'binance-spot', symbol: 'BTCUSDT', quoteCurrency: 'USDT'
}
const perpBasis = {
  market: 'crypto-perp', instrument: 'btc', sourceId: 'binance-futures-positioning',
  venue: 'binance-usdm-futures', symbol: 'BTCUSDT', quoteCurrency: 'USDT', priceKind: 'mark-price'
} as PriceBasis

function hourlyBar(openMs: number, close: number): CryptoSpotSeriesBar {
  return {
    openMs, closeMs: openMs + HOUR, open: close, high: close + 1, low: close - 1, close,
    volume: 2, sourceId: 'binance-spot-market'
  }
}

function fiveMinuteBar(openMs: number, close: number): CryptoSpotSeriesBar {
  return {
    openMs, closeMs: openMs + FIVE_MIN, open: close, high: close + 1, low: close - 1, close,
    volume: 3, sourceId: 'binance-spot-market'
  }
}

/** 21 天小时线：每天 24 根，23:00 那根收盘是这一天的日收盘（交替涨跌给非零方差）。 */
function threeWeeksOfHourlyBars(days = 21): CryptoSpotSeriesBar[] {
  const window = utcDayCloseSigmaWindow(AS_OF_MS)
  const bars: CryptoSpotSeriesBar[] = []
  let lastClose = 100
  for (let dayIndex = 0; dayIndex < days; dayIndex += 1) {
    const dayStart = window.fromDayStartMs + dayIndex * 86_400_000
    const dayClose = dayIndex % 2 === 0 ? lastClose * 1.02 : lastClose * 0.98
    for (let hour = 0; hour < 24; hour += 1) {
      bars.push(hourlyBar(dayStart + hour * HOUR, hour === 23 ? dayClose : lastClose))
    }
    lastClose = dayClose
  }
  return bars
}

/** 24h 的 5m 线：289 个收盘（窗口起点锚点 + 后面 288 根）。 */
function dayOfFiveMinuteBars(): CryptoSpotSeriesBar[] {
  const windowStartMs = AS_OF_MS - 288 * FIVE_MIN
  return Array.from({ length: 289 }, (_, index) =>
    fiveMinuteBar(windowStartMs - FIVE_MIN + index * FIVE_MIN, 100 + index))
}

function fakeReader(input: {
  hourly?: CryptoSpotSeriesResult
  fiveMinute?: CryptoSpotSeriesResult
} = {}) {
  const calls: CryptoSpotSeriesInput[] = []
  const readSeries = vi.fn(async (request: CryptoSpotSeriesInput) => {
    calls.push(request)
    if (request.interval === '5m') {
      return input.fiveMinute ?? {
        ok: true as const, bars: request.basis.instrument === 'btc' ? dayOfFiveMinuteBars() : dayOfFiveMinuteBars()
      }
    }
    return input.hourly ?? { ok: true as const, bars: threeWeeksOfHourlyBars() }
  })
  return { reader: { readSeries }, calls, readSeries }
}

afterEach(() => {
  configureCryptoSpotSeriesReads(undefined)
})

describe('价格基读口：未接线 / 永续基 / 参数错误都具名失败，不假装有数', () => {
  it('manifest 读口对象暴露 readPriceSeries / readSigma20d / readPriceBasisSnapshot', () => {
    expect(marketWatchReadPorts).toMatchObject({
      readPriceSeries: expect.any(Function),
      readSigma20d: expect.any(Function),
      readPriceBasisSnapshot: expect.any(Function)
    })
  })

  it('未接线：序列 not-wired，σ 同形缺失 + not-wired，快照 ok:false', async () => {
    await expect(readPriceSeries({ instrument: 'btc', priceBasis: spotBasis, range: '24h', asOf: AS_OF }))
      .resolves.toMatchObject({ ok: false, reason: 'not-wired' })
    const sigma = await readSigma20d({ instrument: 'btc', priceBasis: spotBasis, asOf: AS_OF })
    expect(sigma).toMatchObject({ value: null, sampleCount: 0, missingReason: 'not-wired', resolution: null })
    await expect(readPriceBasisSnapshot({ instrument: 'btc', priceBasis: spotBasis, asOf: AS_OF }))
      .resolves.toEqual({ ok: false, instrument: 'btc', reason: 'not-wired' })
  })

  it('装配助手：profileStore 缺席按未接线；源关着不发外呼、报 source-disabled', async () => {
    configureCryptoSpotSeriesReadsFromProfiles({ profileStore: undefined })
    await expect(readPriceSeries({ instrument: 'btc', range: '24h', asOf: AS_OF }))
      .resolves.toMatchObject({ ok: false, reason: 'not-wired' })

    const fetchSpy = vi.fn()
    configureCryptoSpotSeriesReadsFromProfiles({
      profileStore: { resolveProfile: async () => ({ enabled: false }) },
      fetch: fetchSpy as never
    })
    await expect(readPriceSeries({ instrument: 'btc', range: '24h', asOf: AS_OF }))
      .resolves.toMatchObject({ ok: false, reason: 'source-disabled' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('永续基不冒充现货：不给数、不发读请求', async () => {
    const { reader, readSeries } = fakeReader()
    configureCryptoSpotSeriesReads(reader)
    await expect(readPriceSeries({ instrument: 'btc', priceBasis: perpBasis, range: '24h', asOf: AS_OF }))
      .resolves.toMatchObject({ ok: false, reason: 'price-basis-unsupported' })
    await expect(readSigma20d({ instrument: 'btc', priceBasis: perpBasis, asOf: AS_OF }))
      .resolves.toMatchObject({ value: null, missingReason: 'price-basis-unsupported' })
    await expect(readPriceBasisSnapshot({ instrument: 'btc', priceBasis: perpBasis, asOf: AS_OF }))
      .resolves.toEqual({ ok: false, instrument: 'btc', reason: 'price-basis-unsupported' })
    expect(readSeries).not.toHaveBeenCalled()
  })

  it('asOf 不合法：序列拒、σ 具名缺失、快照 ok:false', async () => {
    const { reader, readSeries } = fakeReader()
    configureCryptoSpotSeriesReads(reader)
    await expect(readPriceSeries({ instrument: 'btc', priceBasis: spotBasis, range: '24h', asOf: 'not-a-time' }))
      .resolves.toMatchObject({ ok: false, reason: 'instrument-unsupported' })
    await expect(readSigma20d({ instrument: 'btc', priceBasis: spotBasis, asOf: 'not-a-time' }))
      .resolves.toMatchObject({ value: null, missingReason: 'instrument-unsupported' })
    expect(readSeries).not.toHaveBeenCalled()
  })
})

describe('价格基读口：24h/7d 序列与 σ', () => {
  it('24h：按 5m 取 289 点 + 已发生高低（含锚点与高低点时点）', async () => {
    const { reader, calls } = fakeReader()
    configureCryptoSpotSeriesReads(reader)
    const reading = await readPriceSeries({ instrument: 'btc', priceBasis: spotBasis, range: '24h', asOf: AS_OF })
    expect(reading.ok).toBe(true)
    if (!reading.ok) return
    expect(reading.points).toHaveLength(289)
    expect(reading.coverage).toEqual({ count: 289, expectedCount: 289, complete: true })
    expect(reading.extremes).toEqual({
      high: 100 + 288 + 1,
      low: 99,
      anchor: 100,
      highAt: AS_OF,
      lowAt: new Date(Date.parse(AS_OF) - 288 * FIVE_MIN).toISOString()
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      basis: spotBasis, interval: '5m',
      fromMs: AS_OF_MS - 288 * FIVE_MIN - FIVE_MIN,
      toMs: AS_OF_MS
    })
  })

  it('不传 priceBasis 时按共享币种配置缺省现货（BTCUSDT / ETHUSDT）；传永续基仍拒', async () => {
    const { reader, calls } = fakeReader()
    configureCryptoSpotSeriesReads(reader)
    const sigma = await readSigma20d({ instrument: 'eth', asOf: AS_OF })
    expect(sigma.sampleCount).toBe(20)
    expect(calls.every(call => call.basis.market === 'crypto-spot' && call.basis.symbol === 'ETHUSDT')).toBe(true)
    expect(calls[0]?.basis).toMatchObject({
      market: 'crypto-spot', instrument: 'eth', sourceId: 'binance-spot-market',
      venue: 'binance-spot', symbol: 'ETHUSDT', quoteCurrency: 'USDT'
    })
  })

  it('SOL 同走缺省现货基（SOLUSDT），序列/σ/快照都带同一份 basis', async () => {
    const { reader, calls } = fakeReader()
    configureCryptoSpotSeriesReads(reader)
    const reading = await readPriceSeries({ instrument: 'sol', range: '24h', asOf: AS_OF })
    expect(reading.ok).toBe(true)
    const sigma = await readSigma20d({ instrument: 'sol', asOf: AS_OF })
    expect(sigma.sampleCount).toBe(20)
    const snapshot = await readPriceBasisSnapshot({ instrument: 'sol', asOf: AS_OF })
    expect(snapshot.ok).toBe(true)
    expect(calls.every(call => call.basis.market === 'crypto-spot' && call.basis.symbol === 'SOLUSDT')).toBe(true)
    expect(calls[0]?.basis).toMatchObject({
      market: 'crypto-spot', instrument: 'sol', sourceId: 'binance-spot-market',
      venue: 'binance-spot', symbol: 'SOLUSDT', quoteCurrency: 'USDT'
    })
  })

  it('7d：按 1h 取 169 点；低于 7 天的点不补', async () => {
    const { reader, calls } = fakeReader()
    configureCryptoSpotSeriesReads(reader)
    const reading = await readPriceSeries({ instrument: 'btc', priceBasis: spotBasis, range: '7d', asOf: AS_OF })
    expect(reading.ok).toBe(true)
    if (!reading.ok) return
    expect(reading.points).toHaveLength(169)
    expect(reading.analysisEnd).toBe(AS_OF)
    expect(reading.windowStart).toBe(new Date(AS_OF_MS - 168 * HOUR).toISOString())
    expect(reading.extremes?.anchor).toBe(reading.points[0]?.close)
    expect(calls[0]).toMatchObject({ interval: '1h', toMs: AS_OF_MS })
  })

  it('σ：一次 1h 取回 21 根 UTC 日收盘，sampleCount 20、无缺失原因、不写 0', async () => {
    const { reader, calls } = fakeReader()
    configureCryptoSpotSeriesReads(reader)
    const sigma = await readSigma20d({ instrument: 'btc', priceBasis: spotBasis, asOf: AS_OF })
    expect(sigma.value).not.toBeNull()
    expect(sigma.value).not.toBe(0)
    expect(sigma.sampleCount).toBe(20)
    expect(sigma.method).toBe('utc-day-close-returns-20d-v1')
    expect(sigma.fromDay).toBe('2026-12-05')
    expect(sigma.toDay).toBe('2026-12-25')
    expect(sigma.resolution).toBe('1h')
    expect(sigma.missingReason).toBeUndefined()
    const window = utcDayCloseSigmaWindow(AS_OF_MS)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      basis: spotBasis, interval: '1h',
      fromMs: window.fromDayStartMs, toMs: window.toDayEndMs
    })
  })

  it('σ 不足 21 根收盘 → value null + insufficient-utc-day-closes，不写 0', async () => {
    const { reader } = fakeReader({ hourly: { ok: true, bars: threeWeeksOfHourlyBars(20) } })
    configureCryptoSpotSeriesReads(reader)
    const sigma = await readSigma20d({ instrument: 'btc', priceBasis: spotBasis, asOf: AS_OF })
    expect(sigma.value).toBeNull()
    expect(sigma.missingReason).toBe('insufficient-utc-day-closes')
    expect(sigma.sampleCount).toBeLessThan(20)
  })

  it('读历史失败（源关 / 超频 / 不可达）→ σ 具名缺失、序列同因失败', async () => {
    for (const reason of ['source-disabled', 'provider-rate-limited', 'provider-unavailable'] as const) {
      const { reader } = fakeReader({ hourly: { ok: false, reason } })
      configureCryptoSpotSeriesReads(reader)
      await expect(readPriceSeries({ instrument: 'btc', priceBasis: spotBasis, range: '7d', asOf: AS_OF }))
        .resolves.toMatchObject({ ok: false, reason })
      await expect(readSigma20d({ instrument: 'btc', priceBasis: spotBasis, asOf: AS_OF }))
        .resolves.toMatchObject({ value: null, missingReason: reason, sampleCount: 0 })
    }
  })

  it('源成功但一根都没有 → 序列 no-bar-at-or-before，σ 缺失 insufficient-utc-day-closes', async () => {
    const { reader } = fakeReader({ hourly: { ok: true, bars: [] }, fiveMinute: { ok: true, bars: [] } })
    configureCryptoSpotSeriesReads(reader)
    await expect(readPriceSeries({ instrument: 'btc', priceBasis: spotBasis, range: '7d', asOf: AS_OF }))
      .resolves.toMatchObject({ ok: false, reason: 'no-bar-at-or-before' })
    await expect(readSigma20d({ instrument: 'btc', priceBasis: spotBasis, asOf: AS_OF }))
      .resolves.toMatchObject({ value: null, missingReason: 'insufficient-utc-day-closes' })
  })
})

describe('价格基快照：一次 1h + 一次 5m 取齐', () => {
  it('两路各取一次；24h/7d 序列、σ、窗口成交量合计一并给出', async () => {
    const { reader, calls } = fakeReader()
    configureCryptoSpotSeriesReads(reader)
    const snapshot = await readPriceBasisSnapshot({ instrument: 'btc', priceBasis: spotBasis, asOf: AS_OF })
    expect(snapshot.ok).toBe(true)
    if (!snapshot.ok) return
    expect(calls.map(call => call.interval).sort()).toEqual(['1h', '5m'])
    expect(calls.filter(call => call.interval === '1h')).toHaveLength(1)
    expect(snapshot.series['24h'].ok).toBe(true)
    expect(snapshot.series['7d'].ok).toBe(true)
    expect(snapshot.sigma20d.sampleCount).toBe(20)
    if (!snapshot.series['24h'].ok) return
    expect(snapshot.volume['24h']).toEqual({ base: 289 * 3, observedAt: AS_OF, complete: true })
    if (!snapshot.series['7d'].ok) return
    expect(snapshot.volume['7d']).toEqual({ base: 169 * 2, observedAt: AS_OF, complete: true })
  })

  it('1h 那路读不到：只缺 7d 与 σ（带同因），24h 照给', async () => {
    const { reader } = fakeReader({ hourly: { ok: false, reason: 'source-disabled' } })
    configureCryptoSpotSeriesReads(reader)
    const snapshot = await readPriceBasisSnapshot({ instrument: 'btc', priceBasis: spotBasis, asOf: AS_OF })
    expect(snapshot.ok).toBe(true)
    if (!snapshot.ok) return
    expect(snapshot.series['24h'].ok).toBe(true)
    expect(snapshot.series['7d']).toMatchObject({ ok: false, reason: 'source-disabled' })
    expect(snapshot.sigma20d).toMatchObject({
      value: null, sampleCount: 0, missingReason: 'source-disabled', resolution: null
    })
    expect(snapshot.volume['24h']).not.toBeNull()
    expect(snapshot.volume['7d']).toBeNull()
  })

  it('5m 那路读不到：只缺 24h（带同因），7d 与 σ 照给', async () => {
    const { reader } = fakeReader({ fiveMinute: { ok: false, reason: 'provider-unavailable' } })
    configureCryptoSpotSeriesReads(reader)
    const snapshot = await readPriceBasisSnapshot({ instrument: 'btc', priceBasis: spotBasis, asOf: AS_OF })
    expect(snapshot.ok).toBe(true)
    if (!snapshot.ok) return
    expect(snapshot.series['24h']).toMatchObject({ ok: false, reason: 'provider-unavailable' })
    expect(snapshot.series['7d'].ok).toBe(true)
    expect(snapshot.sigma20d.value).not.toBeNull()
    expect(snapshot.volume['24h']).toBeNull()
  })

  it('reader 抛错当 provider-unavailable，不把异常泄给调用方', async () => {
    configureCryptoSpotSeriesReads({ readSeries: async () => { throw new Error('boom') } })
    await expect(readPriceSeries({ instrument: 'btc', priceBasis: spotBasis, range: '24h', asOf: AS_OF }))
      .resolves.toMatchObject({ ok: false, reason: 'provider-unavailable' })
    const snapshot = await readPriceBasisSnapshot({ instrument: 'btc', priceBasis: spotBasis, asOf: AS_OF })
    expect(snapshot.ok).toBe(true)
    if (!snapshot.ok) return
    expect(snapshot.sigma20d.missingReason).toBe('provider-unavailable')
  })
})
