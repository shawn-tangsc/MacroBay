import { afterEach, describe, expect, it } from 'vitest'

import {
  configureCryptoSpotSeriesReads,
  readPriceSeries,
  utcDayCloseSigmaWindow,
  type CryptoSpotSeriesBar,
  type CryptoSpotSeriesInput
} from '@capabilities/market-watch'
import type { CryptoSpotPriceBasis } from '@capabilities/shared-contracts'
import { buildFrozenChartSeries } from './dailyStrategyChartSeries'

const AS_OF = '2026-12-26T00:00:00.000Z'
const AS_OF_MS = Date.parse(AS_OF)
const HOUR = 3_600_000
const FIVE_MIN = 5 * 60_000

function hourlyBar(openMs: number, close: number): CryptoSpotSeriesBar {
  return { openMs, closeMs: openMs + HOUR, open: close, high: close + 1, low: close - 1, close, volume: 2, sourceId: 'binance-spot-market' }
}

function fiveMinuteBar(openMs: number, close: number): CryptoSpotSeriesBar {
  return { openMs, closeMs: openMs + FIVE_MIN, open: close, high: close + 1, low: close - 1, close, volume: 3, sourceId: 'binance-spot-market' }
}

function threeWeeksOfHourlyBars(): CryptoSpotSeriesBar[] {
  const window = utcDayCloseSigmaWindow(AS_OF_MS)
  const bars: CryptoSpotSeriesBar[] = []
  let lastClose = 100
  for (let dayIndex = 0; dayIndex < 21; dayIndex += 1) {
    const dayStart = window.fromDayStartMs + dayIndex * 86_400_000
    const dayClose = dayIndex % 2 === 0 ? lastClose * 1.02 : lastClose * 0.98
    for (let hour = 0; hour < 24; hour += 1) bars.push(hourlyBar(dayStart + hour * HOUR, hour === 23 ? dayClose : lastClose))
    lastClose = dayClose
  }
  return bars
}

function dayOfFiveMinuteBars(): CryptoSpotSeriesBar[] {
  const windowStartMs = AS_OF_MS - 288 * FIVE_MIN
  return Array.from({ length: 289 }, (_, index) => fiveMinuteBar(windowStartMs - FIVE_MIN + index * FIVE_MIN, 100 + index))
}

afterEach(() => { configureCryptoSpotSeriesReads(undefined) })

function lookupOf(ports: Record<string, unknown>) {
  return { get: <T = unknown>(capabilityId: string): T | undefined => ports[capabilityId] as T | undefined }
}

describe('酉鸡冻结图表序列：纳指价格级读口与真实粒度', () => {
  it('ndx-7d 读口缺失 → not-wired；读口返回 index-level-series-unavailable → 原样标缺、不画线', async () => {
    const noReader = await buildFrozenChartSeries({
      asOf: AS_OF, instruments: [], readPorts: lookupOf({ 'market-watch': {} })
    })
    expect(noReader.series.find((entry) => entry.key === 'ndx-7d')).toMatchObject({ state: 'missing', reasonCode: 'not-wired', points: [] })

    const failed = await buildFrozenChartSeries({
      asOf: AS_OF, instruments: [],
      readPorts: lookupOf({
        'market-watch': {
          readIndexPriceSeries: () => ({ ok: false, instrument: 'index', range: '7d', asOf: AS_OF, reason: 'index-level-series-unavailable' })
        }
      })
    })
    expect(failed.series.find((entry) => entry.key === 'ndx-7d')).toMatchObject({
      state: 'missing', reasonCode: 'index-level-series-unavailable', points: []
    })
  })

  it('ndx-7d 成功：收盘价映射成 value，带 sourceId、proxy 标志与 1h 粒度', async () => {
    const block = await buildFrozenChartSeries({
      asOf: AS_OF, instruments: [],
      readPorts: lookupOf({
        'market-watch': {
          readIndexPriceSeries: () => ({
            ok: true, instrument: 'index', indexSource: 'real', proxy: false, symbol: 'USTEC',
            sourceId: 'realmarketapi-market', range: '7d', asOf: AS_OF,
            points: [{ at: '2026-12-25T23:00:00.000Z', close: 21500.5 }, { at: '2026-12-26T00:00:00.000Z', close: 21560.2 }]
          })
        }
      })
    })
    expect(block.series.find((entry) => entry.key === 'ndx-7d')).toMatchObject({
      state: 'available', sourceId: 'realmarketapi-market', resolution: '1h', flags: { proxy: false }
    })
    expect(block.series.find((entry) => entry.key === 'ndx-7d')?.points).toEqual([
      { at: '2026-12-25T23:00:00.000Z', value: 21500.5 },
      { at: '2026-12-26T00:00:00.000Z', value: 21560.2 }
    ])
  })

  it('黄金 15m 原始点、DXY 5m 原始点按真实粒度标，不统一写成 1d', async () => {
    const block = await buildFrozenChartSeries({
      asOf: AS_OF, instruments: [],
      readPorts: lookupOf({
        'market-watch': {
          readMacroMarketSeries: () => ({
            ok: true, seriesId: 'xau-usd', synthetic: false,
            points: [
              { at: '2026-12-25T23:30:00.000Z', value: 2650 },
              { at: '2026-12-25T23:45:00.000Z', value: 2651 },
              { at: '2026-12-26T00:00:00.000Z', value: 2652 }
            ]
          })
        },
        'event-trade': {
          queryDxyHistory: () => ({
            state: 'available', seriesId: 'dxy-synthetic', synthetic: true, to: AS_OF,
            points: [
              { at: '2026-12-25T23:50:00.000Z', value: 100.1 },
              { at: '2026-12-25T23:55:00.000Z', value: 100.2 },
              { at: '2026-12-26T00:00:00.000Z', value: 100.3 }
            ]
          })
        }
      })
    })
    expect(block.series.find((entry) => entry.key === 'gold-7d')).toMatchObject({ state: 'available', resolution: '15m' })
    expect(block.series.find((entry) => entry.key === 'dxy-7d')).toMatchObject({
      state: 'available', resolution: '5m', flags: { synthetic: true }
    })
  })

  it('缺读口时：资金费率/OI/爆仓/ETF/稳定币/恐贪/偏斜/DVOL 各自显式标缺并写明能力，不画假线', async () => {
    const block = await buildFrozenChartSeries({
      asOf: AS_OF, instruments: [], readPorts: lookupOf({
        'derivatives': {},
        'funds-ledger': {},
        'sentiment': {}
      })
    })
    for (const key of [
      'funding-btc-7d', 'funding-eth-7d', 'oi-btc-7d', 'oi-eth-7d', 'liquidation-btc-24h', 'liquidation-eth-24h',
      'etf-btc-20d', 'etf-eth-20d', 'stablecoin-30d', 'feargreed-30d', 'skew-7d', 'dvol-btc-7d', 'dvol-eth-7d'
    ]) {
      const entry = block.series.find((series) => series.key === key)
      expect(entry?.state).toBe('missing')
      expect(entry?.points).toEqual([])
      expect(entry?.reasonCode).toBeDefined()
    }
    expect(block.series.find((entry) => entry.key === 'funding-btc-7d')?.reasonCode).toContain('derivatives')
    expect(block.series.find((entry) => entry.key === 'etf-btc-20d')?.reasonCode).toContain('funds-ledger')
    expect(block.series.find((entry) => entry.key === 'feargreed-30d')?.reasonCode).toContain('sentiment')
    expect(block.series.find((entry) => entry.key === 'dvol-btc-7d')?.reasonCode).toContain('sentiment')
  })

  it('四组新序列成功：映射真实点、源与粒度；形状不合的读口落 missing 不抛', async () => {
    const fundingPoints = [
      { observedAt: '2026-12-25T16:00:00.000Z', ratePercent: 0.01 },
      { observedAt: '2026-12-26T00:00:00.000Z', ratePercent: -0.02 }
    ]
    const oiPoints = [
      { observedAt: '2026-12-25T22:00:00.000Z', notionalUsd: 1000 },
      { observedAt: '2026-12-25T23:00:00.000Z', notionalUsd: 1100 },
      { observedAt: '2026-12-26T00:00:00.000Z', notionalUsd: 1200 }
    ]
    const liquidationBars = [
      { bucketAt: '2026-12-25T23:00:00.000Z', longUsd: 10, shortUsd: 5 },
      { bucketAt: '2026-12-26T00:00:00.000Z', longUsd: 20, shortUsd: 30 }
    ]
    const block = await buildFrozenChartSeries({
      asOf: AS_OF, instruments: [],
      readPorts: lookupOf({
        'derivatives': {
          funding: {
            queryFundingRateHistory: async () => ({ state: 'available', btc: fundingPoints, eth: fundingPoints }),
            queryOpenInterestHistory: async () => ({ state: 'available', btc: oiPoints, eth: oiPoints })
          },
          readLiquidationBars: async ({ asset }: { asset: 'btc' | 'eth' }) => asset === 'btc'
            ? { state: 'available', stale: false, value: liquidationBars }
            : { state: 'unavailable' }
        },
        'funds-ledger': {
          queryCapitalConditionsSnapshot: async () => ({
            state: 'available',
            etf: {
              state: 'available', sourceId: 'cryptoetf-etf-flows',
              btc: { rows: [
                { tradingDate: '2026-12-23', netFlowUsd: 100, observedAt: '2026-12-24T00:00:00.000Z' },
                { tradingDate: '2026-12-24', netFlowUsd: -50, observedAt: '2026-12-25T00:00:00.000Z' }
              ] },
              eth: { rows: [
                { tradingDate: '2026-12-24', netFlowUsd: 25, observedAt: '2026-12-25T00:00:00.000Z' }
              ] }
            },
            coreStablecoins: {
              observedAt: '2026-12-26T00:00:00.000Z',
              dailyFlows: [
                { tradingDate: '2026-12-24', netFlowUsd: 10, totalUsd: 2000 },
                { tradingDate: '2026-12-25', netFlowUsd: 20, totalUsd: 2020 }
              ]
            }
          })
        },
        'sentiment': {
          querySentimentOptionsCard: async () => ({
            fearGreed: { state: 'available', points: [
              { day: '2026-12-25', observedAt: '2026-12-25T00:00:00.000Z', score: 55 },
              { day: '2026-12-26', observedAt: '2026-12-26T00:00:00.000Z', score: 61 }
            ] },
            optionSkew: { state: 'available', points: [
              { day: '2026-12-25', observedAt: '2026-12-25T00:00:00.000Z', riskReversal: 1.2 },
              { day: '2026-12-26', observedAt: '2026-12-26T00:00:00.000Z', riskReversal: 1.5 }
            ] }
          }),
          readDvolSeries: async ({ index }: { index: 'BTC' | 'ETH' }) => ({
            state: 'available', points: [
              { day: '2026-12-25', observedAt: '2026-12-25T00:00:00.000Z', value: index === 'BTC' ? 55 : 60 },
              { day: '2026-12-26', observedAt: '2026-12-26T00:00:00.000Z', value: index === 'BTC' ? 57 : 62 }
            ]
          })
        }
      })
    })
    expect(block.series.find((entry) => entry.key === 'funding-btc-7d')).toMatchObject({
      state: 'available', sourceId: 'binance-futures-positioning', resolution: '8h'
    })
    expect(block.series.find((entry) => entry.key === 'funding-btc-7d')?.points.map((point) => point.value)).toEqual([0.01, -0.02])
    expect(block.series.find((entry) => entry.key === 'oi-btc-7d')).toMatchObject({ state: 'available', resolution: '1h' })
    expect(block.series.find((entry) => entry.key === 'oi-btc-7d')?.points.map((point) => point.value)).toEqual([1000, 1100, 1200])
    expect(block.series.find((entry) => entry.key === 'liquidation-btc-24h')).toMatchObject({ state: 'available', resolution: '1h' })
    expect(block.series.find((entry) => entry.key === 'liquidation-btc-24h')?.points.map((point) => point.value)).toEqual([15, 50])
    expect(block.series.find((entry) => entry.key === 'liquidation-eth-24h')).toMatchObject({ state: 'missing', reasonCode: 'derivatives-liquidation-unavailable' })
    expect(block.series.find((entry) => entry.key === 'etf-btc-20d')).toMatchObject({
      state: 'available', sourceId: 'cryptoetf-etf-flows', resolution: '1d'
    })
    expect(block.series.find((entry) => entry.key === 'etf-btc-20d')?.points.map((point) => point.value)).toEqual([100, -50])
    expect(block.series.find((entry) => entry.key === 'stablecoin-30d')).toMatchObject({
      state: 'available', sourceId: 'defillama-stablecoins', resolution: '1d'
    })
    expect(block.series.find((entry) => entry.key === 'stablecoin-30d')?.points.map((point) => point.value)).toEqual([2000, 2020])
    expect(block.series.find((entry) => entry.key === 'feargreed-30d')).toMatchObject({ state: 'available', sourceId: 'alternative-fear-greed' })
    expect(block.series.find((entry) => entry.key === 'feargreed-30d')?.points.map((point) => point.value)).toEqual([55, 61])
    expect(block.series.find((entry) => entry.key === 'skew-7d')).toMatchObject({ state: 'available', sourceId: 'deribit-options' })
    expect(block.series.find((entry) => entry.key === 'dvol-btc-7d')).toMatchObject({ state: 'available', sourceId: 'deribit-options' })
    expect(block.series.find((entry) => entry.key === 'dvol-btc-7d')?.points.map((point) => point.value)).toEqual([55, 57])
    expect(block.series.find((entry) => entry.key === 'dvol-eth-7d')?.points.map((point) => point.value)).toEqual([60, 62])
  })

  it('每条序列带原主 owner / sourceId / observedAt；价格序列把 revision 价基转成读口 CryptoSpotPriceBasis 后取数', async () => {
    const seen: unknown[] = []
    const spotBasis = { sourceId: 'binance-spot-market', symbol: 'BTCUSDT', kind: 'spot' as const, quoteCurrency: 'USDT' as const }
    const block = await buildFrozenChartSeries({
      asOf: AS_OF, instruments: ['btc'],
      priceBases: { btc: spotBasis },
      readPorts: lookupOf({
        'market-watch': {
          readPriceSeries: (request: { priceBasis?: unknown; instrument?: string; range?: string }) => {
            seen.push(request)
            return {
              ok: true,
              points: [
                { at: '2026-12-25T23:00:00.000Z', close: 90000 },
                { at: '2026-12-26T00:00:00.000Z', close: 91000 }
              ],
              priceBasis: { sourceId: 'binance-spot-market', symbol: 'BTCUSDT', kind: 'spot' },
              range: request.range
            }
          },
          readIndexPriceSeries: () => ({
            ok: true, instrument: 'index', indexSource: 'real', proxy: false, symbol: 'USTEC',
            sourceId: 'realmarketapi-market', range: '7d', asOf: AS_OF,
            points: [{ at: '2026-12-26T00:00:00.000Z', close: 21560.2 }]
          })
        },
        'derivatives': {},
        'funds-ledger': {},
        'sentiment': {}
      })
    })
    expect(seen[0]).toMatchObject({
      instrument: 'btc', range: '24h',
      priceBasis: {
        market: 'crypto-spot', instrument: 'btc', sourceId: 'binance-spot-market',
        venue: 'binance-spot', symbol: 'BTCUSDT', quoteCurrency: 'USDT'
      }
    })
    expect(block.series.find((entry) => entry.key === 'btc-24h')).toMatchObject({
      state: 'available', owner: 'market-watch', sourceId: 'binance-spot-market', observedAt: AS_OF,
      priceBasis: { sourceId: 'binance-spot-market', symbol: 'BTCUSDT', kind: 'spot' }
    })
    expect(block.series.find((entry) => entry.key === 'ndx-7d')).toMatchObject({
      owner: 'market-watch', sourceId: 'realmarketapi-market', observedAt: AS_OF
    })
    expect(block.series.find((entry) => entry.key === 'funding-btc-7d')).toMatchObject({
      state: 'missing', owner: 'derivatives'
    })
    expect(block.series.find((entry) => entry.key === 'feargreed-30d')).toMatchObject({ owner: 'sentiment' })
    expect(block.series.find((entry) => entry.key === 'etf-btc-20d')).toMatchObject({ owner: 'funds-ledger' })
  })

  it('永续价基不冒充现货：价格序列显式标 price-basis-unsupported，不把被拒形状传给读口', async () => {
    const seen: unknown[] = []
    const block = await buildFrozenChartSeries({
      asOf: AS_OF, instruments: ['btc', 'eth'],
      priceBases: {
        btc: { sourceId: 'binance-futures-positioning', symbol: 'BTCUSDT', kind: 'perp', quoteCurrency: 'USDT' },
        eth: { sourceId: 'binance-futures-positioning', symbol: 'ETHUSDT', kind: 'perp', quoteCurrency: 'USDT' }
      },
      readPorts: lookupOf({ 'market-watch': { readPriceSeries: async (request: unknown) => { seen.push(request); return { ok: false, reason: 'not-wired' } } } })
    })
    expect(seen.filter((request) => (request as { instrument?: string }).instrument !== 'sol')).toEqual([])
    for (const key of ['btc-24h', 'btc-7d', 'eth-24h', 'eth-7d']) {
      expect(block.series.find((entry) => entry.key === key)).toMatchObject({
        state: 'missing', reasonCode: 'price-basis-unsupported', owner: 'market-watch', points: [],
        priceBasis: { sourceId: 'binance-futures-positioning', kind: 'perp' }
      })
    }
  })

  it('走真实 readPriceSeries：BTC/ETH 24h·7d 四条价格序列 available 且价格点有值', async () => {
    configureCryptoSpotSeriesReads({
      readSeries: async (request: CryptoSpotSeriesInput) => ({
        ok: true as const,
        bars: request.interval === '5m' ? dayOfFiveMinuteBars() : threeWeeksOfHourlyBars()
      })
    })
    const spotBasis = (instrument: 'btc' | 'eth'): CryptoSpotPriceBasis => ({
      market: 'crypto-spot', instrument, sourceId: 'binance-spot-market', venue: 'binance-spot',
      symbol: instrument === 'btc' ? 'BTCUSDT' : 'ETHUSDT', quoteCurrency: 'USDT'
    })
    const block = await buildFrozenChartSeries({
      asOf: AS_OF, instruments: ['btc', 'eth'],
      priceBases: {
        btc: { sourceId: 'binance-spot-market', symbol: 'BTCUSDT', kind: 'spot', quoteCurrency: 'USDT' },
        eth: { sourceId: 'binance-spot-market', symbol: 'ETHUSDT', kind: 'spot', quoteCurrency: 'USDT' }
      },
      readPorts: lookupOf({
        'market-watch': {
          readPriceSeries: (request: Readonly<{ instrument: 'btc' | 'eth'; range: '24h' | '7d'; asOf: string; priceBasis?: CryptoSpotPriceBasis }>) =>
            readPriceSeries({ instrument: request.instrument, range: request.range, asOf: request.asOf, priceBasis: request.priceBasis ?? spotBasis(request.instrument) })
        }
      })
    })
    for (const key of ['btc-24h', 'btc-7d', 'eth-24h', 'eth-7d']) {
      const entry = block.series.find((series) => series.key === key)
      expect(entry, key).toMatchObject({
        state: 'available', owner: 'market-watch', sourceId: 'binance-spot-market', resolution: key.endsWith('24h') ? '5m' : '1h'
      })
      expect(entry?.points.length, key).toBeGreaterThan(0)
      expect(entry?.points.every((point) => Number.isFinite(point.value)), key).toBe(true)
    }
  })

  it('SOL 行情带：走同一现货读口取 sol-24h（SOLUSDT 现货基），且不把 SOL 加进判断输入 instruments', async () => {
    configureCryptoSpotSeriesReads({
      readSeries: async (request: CryptoSpotSeriesInput) => ({
        ok: true as const,
        bars: request.interval === '5m' ? dayOfFiveMinuteBars() : threeWeeksOfHourlyBars()
      })
    })
    const seen: unknown[] = []
    const block = await buildFrozenChartSeries({
      asOf: AS_OF, instruments: ['btc', 'eth'],
      priceBases: {
        btc: { sourceId: 'binance-spot-market', symbol: 'BTCUSDT', kind: 'spot', quoteCurrency: 'USDT' },
        eth: { sourceId: 'binance-spot-market', symbol: 'ETHUSDT', kind: 'spot', quoteCurrency: 'USDT' }
      },
      readPorts: lookupOf({
        'market-watch': {
          readPriceSeries: (request: Readonly<{ instrument: 'btc' | 'eth' | 'sol'; range: '24h' | '7d'; asOf: string; priceBasis?: CryptoSpotPriceBasis }>) => {
            seen.push(request)
            return readPriceSeries({
              instrument: request.instrument, range: request.range, asOf: request.asOf,
              ...(request.priceBasis === undefined ? {} : { priceBasis: request.priceBasis })
            })
          }
        }
      })
    })
    const sol = block.series.find((entry) => entry.key === 'sol-24h')
    expect(sol).toMatchObject({
      state: 'available', owner: 'market-watch', sourceId: 'binance-spot-market', resolution: '5m',
      priceBasis: { sourceId: 'binance-spot-market', symbol: 'SOLUSDT', kind: 'spot' }
    })
    expect(sol?.points.length).toBeGreaterThan(0)
    expect(sol?.points.every((point) => Number.isFinite(point.value))).toBe(true)
    expect(block.series.some((entry) => entry.key === 'sol-7d')).toBe(false)
    expect(seen.filter((request) => (request as { instrument?: string }).instrument === 'sol'))
      .toEqual([expect.objectContaining({
        instrument: 'sol', range: '24h',
        priceBasis: {
          market: 'crypto-spot', instrument: 'sol', sourceId: 'binance-spot-market',
          venue: 'binance-spot', symbol: 'SOLUSDT', quoteCurrency: 'USDT'
        }
      })])
  })

  it('SOL 行情带：缺读口或读不到时显式标缺（not-wired / 原原因），不补点', async () => {
    const noReader = await buildFrozenChartSeries({
      asOf: AS_OF, instruments: [], readPorts: lookupOf({ 'market-watch': {} })
    })
    expect(noReader.series.find((entry) => entry.key === 'sol-24h')).toMatchObject({
      state: 'missing', owner: 'market-watch', reasonCode: 'not-wired', points: []
    })
    const failed = await buildFrozenChartSeries({
      asOf: AS_OF, instruments: [],
      readPorts: lookupOf({
        'market-watch': {
          readPriceSeries: async () => ({ ok: false, reason: 'source-disabled' })
        }
      })
    })
    expect(failed.series.find((entry) => entry.key === 'sol-24h')).toMatchObject({
      state: 'missing', owner: 'market-watch', reasonCode: 'source-disabled', points: []
    })
  })

  it('实际利率 / 期限利差 30 天序列来自同一份 macro rates 快照：最后 30 个交易日、源/owner/粒度正确、利差转 bp', async () => {
    const days = Array.from({ length: 35 }, (_, index) => new Date(Date.UTC(2026, 10, 1 + index)).toISOString().slice(0, 10))
    const windowOf = (valueAt: (index: number) => number) => days.map((period, index) => ({ period, value: valueAt(index) }))
    const block = await buildFrozenChartSeries({
      asOf: AS_OF,
      instruments: [],
      readPorts: lookupOf({
        'macro-research': {
          queryMacroRatesSnapshot: () => ({
            state: 'available',
            readings: [
              { seriesId: 'DGS10', metricKey: 'US_10Y_YIELD', window: windowOf((index) => 4 + index / 100) },
              { seriesId: 'DFII10', metricKey: 'US_REAL_YIELD_10Y', window: windowOf((index) => 2 + index / 100) }
            ],
            spreads: [{
              key: 'us10y-minus-us2y',
              window: windowOf((index) => (18 + index) / 100)
            }]
          })
        }
      })
    })
    const dates = days.slice(-30)
    for (const [key, valueAt] of [
      ['ust10-30d', (index: number): number => 4 + (index + 5) / 100],
      ['ust10-real-30d', (index: number): number => 2 + (index + 5) / 100],
      ['ust10-spread-30d', (index: number): number => 18 + index + 5]
    ] as const) {
      const entry = block.series.find((series) => series.key === key)
      expect(entry, key).toMatchObject({ state: 'available', owner: 'macro-research', sourceId: 'fred-rates-liquidity', resolution: '1d' })
      expect(entry?.points, key).toEqual(dates.map((period, index) => ({ at: `${period}T00:00:00.000Z`, value: valueAt(index) })))
    }
  })

  it('实际利率 / 期限利差缺窗口或缺读口时显式 missing，不补点、不拿别的序列顶', async () => {
    const window = [{ period: '2026-12-17', value: 4.9 }]
    const partial = await buildFrozenChartSeries({
      asOf: AS_OF,
      instruments: [],
      readPorts: lookupOf({
        'macro-research': {
          queryMacroRatesSnapshot: () => ({
            state: 'available',
            readings: [{ seriesId: 'DGS10', metricKey: 'US_10Y_YIELD', window }],
            spreads: []
          })
        }
      })
    })
    expect(partial.series.find((entry) => entry.key === 'ust10-30d')).toMatchObject({ state: 'available' })
    expect(partial.series.find((entry) => entry.key === 'ust10-real-30d')).toMatchObject({ state: 'missing', reasonCode: 'rates-real-empty', points: [] })
    expect(partial.series.find((entry) => entry.key === 'ust10-spread-30d')).toMatchObject({ state: 'missing', reasonCode: 'rates-spread-empty', points: [] })

    const noPort = await buildFrozenChartSeries({ asOf: AS_OF, instruments: [], readPorts: lookupOf({}) })
    for (const key of ['ust10-30d', 'ust10-real-30d', 'ust10-spread-30d']) {
      expect(noPort.series.find((entry) => entry.key === key), key).toMatchObject({ state: 'missing', reasonCode: 'not-wired', points: [] })
    }
  })

  it('加密总市值 / BTC 市占率：从 market-watch CoinGecko 序列读口冻结 total-24h、dom-24h（10m，null 点跳过不补）', async () => {
    const seen: unknown[] = []
    const points = [
      { at: '2026-12-25T00:00:00.000Z', totalMarketCapUsd: 3_100_000_000_000, btcDominancePct: 54.8, marketCapChange24hPct: 1.1 },
      { at: '2026-12-25T12:00:00.000Z', totalMarketCapUsd: null, btcDominancePct: 55.1, marketCapChange24hPct: null },
      { at: AS_OF, totalMarketCapUsd: 3_200_000_000_000, btcDominancePct: 55.2, marketCapChange24hPct: 2.0 }
    ]
    const block = await buildFrozenChartSeries({
      asOf: AS_OF,
      instruments: [],
      readPorts: lookupOf({
        'market-watch': {
          queryCoingeckoGlobalSeries: (request: unknown) => {
            seen.push(request)
            return { state: 'available', sourceId: 'coingecko-market', points }
          }
        }
      })
    })
    expect(seen).toEqual([{ from: '2026-12-24T23:00:00.000Z', to: AS_OF }])
    const total = block.series.find((entry) => entry.key === 'total-24h')
    expect(total).toMatchObject({
      state: 'available', owner: 'market-watch', sourceId: 'coingecko-market', resolution: '10m', observedAt: AS_OF
    })
    expect(total?.points).toEqual([
      { at: '2026-12-25T00:00:00.000Z', value: 3_100_000_000_000 },
      { at: AS_OF, value: 3_200_000_000_000 }
    ])
    expect(total?.changeBaseline).toEqual({ at: '2026-12-25T00:00:00.000Z', value: 3_100_000_000_000 })
    const dom = block.series.find((entry) => entry.key === 'dom-24h')
    expect(dom).toMatchObject({
      state: 'available', owner: 'market-watch', sourceId: 'coingecko-market', resolution: '10m', observedAt: AS_OF
    })
    expect(dom?.points).toEqual([
      { at: '2026-12-25T00:00:00.000Z', value: 54.8 },
      { at: '2026-12-25T12:00:00.000Z', value: 55.1 },
      { at: AS_OF, value: 55.2 }
    ])
    expect(dom?.changeBaseline).toEqual({ at: '2026-12-25T00:00:00.000Z', value: 54.8 })
    expect(block.series.some((entry) => entry.key === 'total-7d' || entry.key === 'dom-7d')).toBe(false)
  })

  it('加密总市值 / BTC 市占率：缺读口、空、读失败、点不足都显式 missing + reason，不补点', async () => {
    const noReader = await buildFrozenChartSeries({ asOf: AS_OF, instruments: [], readPorts: lookupOf({ 'market-watch': {} }) })
    for (const key of ['total-24h', 'dom-24h']) {
      expect(noReader.series.find((entry) => entry.key === key), key).toMatchObject({ state: 'missing', reasonCode: 'not-wired', points: [] })
    }
    const empty = await buildFrozenChartSeries({
      asOf: AS_OF, instruments: [],
      readPorts: lookupOf({ 'market-watch': { queryCoingeckoGlobalSeries: () => ({ state: 'empty', sourceId: 'coingecko-market', points: [] }) } })
    })
    expect(empty.series.find((entry) => entry.key === 'total-24h')).toMatchObject({ state: 'missing', reasonCode: 'series-empty', points: [] })
    const unavailable = await buildFrozenChartSeries({
      asOf: AS_OF, instruments: [],
      readPorts: lookupOf({ 'market-watch': { queryCoingeckoGlobalSeries: () => ({ state: 'unavailable', sourceId: 'coingecko-market', reason: 'storage-unavailable' }) } })
    })
    expect(unavailable.series.find((entry) => entry.key === 'dom-24h')).toMatchObject({ state: 'missing', reasonCode: 'storage-unavailable', points: [] })
    const threw = await buildFrozenChartSeries({
      asOf: AS_OF, instruments: [],
      readPorts: lookupOf({ 'market-watch': { queryCoingeckoGlobalSeries: () => { throw new Error('boom') } } })
    })
    expect(threw.series.find((entry) => entry.key === 'total-24h')).toMatchObject({ state: 'missing', reasonCode: 'reader-threw', points: [] })
    const onePoint = await buildFrozenChartSeries({
      asOf: AS_OF, instruments: [],
      readPorts: lookupOf({
        'market-watch': {
          queryCoingeckoGlobalSeries: () => ({
            state: 'available', sourceId: 'coingecko-market',
            points: [{ at: AS_OF, totalMarketCapUsd: 3_200_000_000_000, btcDominancePct: 55.2, marketCapChange24hPct: 2.0 }]
          })
        }
      })
    })
    for (const key of ['total-24h', 'dom-24h']) {
      expect(onePoint.series.find((entry) => entry.key === key), key).toMatchObject({ state: 'missing', reasonCode: 'series-empty', points: [] })
    }
  })

  it('CoinGecko 时间戳与 asOf 不对齐：查询窗多留余量找到 24h 基线，走势只含最近 24h 点', async () => {
    const asOf = '2026-12-26T08:00:00.000Z'
    const seen: unknown[] = []
    // 源 updated_at 每 10 分钟落在 :57:04，最新点比 asOf 早 2 分 56 秒 → 窗内跨度不足 24h。
    const points = [
      { at: '2026-12-25T07:57:04.000Z', totalMarketCapUsd: 3_000_000_000_000, btcDominancePct: 55.0, marketCapChange24hPct: 1 },
      { at: '2026-12-25T08:07:04.000Z', totalMarketCapUsd: 3_050_000_000_000, btcDominancePct: 55.1, marketCapChange24hPct: 1 },
      { at: '2026-12-25T14:07:04.000Z', totalMarketCapUsd: null, btcDominancePct: 55.2, marketCapChange24hPct: null },
      { at: '2026-12-26T07:57:04.000Z', totalMarketCapUsd: 3_210_000_000_000, btcDominancePct: 55.4, marketCapChange24hPct: 2 }
    ]
    const block = await buildFrozenChartSeries({
      asOf,
      instruments: [],
      readPorts: lookupOf({
        'market-watch': {
          queryCoingeckoGlobalSeries: (request: unknown) => {
            seen.push(request)
            return { state: 'available', sourceId: 'coingecko-market', points }
          }
        }
      })
    })
    expect(seen).toEqual([{ from: '2026-12-25T07:00:00.000Z', to: asOf }])
    const total = block.series.find((entry) => entry.key === 'total-24h')
    expect(total).toMatchObject({ state: 'available' })
    expect(total?.points).toEqual([
      { at: '2026-12-25T08:07:04.000Z', value: 3_050_000_000_000 },
      { at: '2026-12-26T07:57:04.000Z', value: 3_210_000_000_000 }
    ])
    expect(total?.points.some((point) => point.at < '2026-12-25T08:00:00.000Z')).toBe(false)
    expect(total?.changeBaseline).toEqual({ at: '2026-12-25T07:57:04.000Z', value: 3_000_000_000_000 })
    const dom = block.series.find((entry) => entry.key === 'dom-24h')
    expect(dom?.points).toEqual([
      { at: '2026-12-25T08:07:04.000Z', value: 55.1 },
      { at: '2026-12-25T14:07:04.000Z', value: 55.2 },
      { at: '2026-12-26T07:57:04.000Z', value: 55.4 }
    ])
    expect(dom?.changeBaseline).toEqual({ at: '2026-12-25T07:57:04.000Z', value: 55.0 })
  })

  it('CoinGecko 真实覆盖不足 24h：走势照冻结最近点，但不给基线（读模型写 —）', async () => {
    const asOf = '2026-12-26T08:00:00.000Z'
    const block = await buildFrozenChartSeries({
      asOf,
      instruments: [],
      readPorts: lookupOf({
        'market-watch': {
          queryCoingeckoGlobalSeries: () => ({
            state: 'available', sourceId: 'coingecko-market',
            points: [
              { at: '2026-12-25T20:07:04.000Z', totalMarketCapUsd: 3_100_000_000_000, btcDominancePct: 55.0, marketCapChange24hPct: null },
              { at: '2026-12-26T07:57:04.000Z', totalMarketCapUsd: 3_210_000_000_000, btcDominancePct: 55.4, marketCapChange24hPct: null }
            ]
          })
        }
      })
    })
    for (const key of ['total-24h', 'dom-24h']) {
      const entry = block.series.find((series) => series.key === key)
      expect(entry, key).toMatchObject({ state: 'available' })
      expect(entry?.points.length, key).toBe(2)
      expect(entry?.changeBaseline, key).toBeUndefined()
    }
  })
})
