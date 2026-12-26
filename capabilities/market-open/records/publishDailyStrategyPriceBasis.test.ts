import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import type { AgentFact, EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import {
  configureCryptoSpotSeriesReads, readPriceSeries, utcDayCloseSigmaWindow,
  type CryptoSpotSeriesBar, type CryptoSpotSeriesInput
} from '@capabilities/market-watch'
import { configureMarketOpenRuntime } from '../entry/configureMarketOpenRuntime'
import { marketOpenReadPorts } from '../public-query/marketOpenReadPorts'
import { publishDailyStrategyVerdict } from './publishDailyStrategy'

const AS_OF = '2026-12-26T00:00:00.000Z'
const AS_OF_MS = Date.parse(AS_OF)
const NOW = '2026-12-26T00:01:30.000Z'
const RECORD_ID = 'zodiac-rooster:open08:2026-12-26'
const HOUR = 3_600_000
const FIVE_MIN = 5 * 60_000

let seq = 0
function fact(subject: string, metric: string, value: number | string, domain: string): AgentFact {
  seq += 1
  return {
    factId: `f${seq}`, domain, subject, metric, value, unit: null,
    sourceId: 'source', sourceLabel: '来源', observedAt: AS_OF, asOf: AS_OF,
    freshness: 'fresh', comparability: 'comparable', evidenceRefId: null
  }
}

function snapshotOf(): EvidenceSnapshot {
  seq = 0
  const facts: AgentFact[] = [
    fact('BTC', 'start-price', 90000, 'cross-asset'), fact('ETH', 'start-price', 3000, 'cross-asset'),
    fact('BTC', '24h-high', 93000, 'cross-asset'), fact('BTC', '24h-low', 88000, 'cross-asset'),
    fact('BTC', '7d-high', 95000, 'cross-asset'), fact('BTC', '7d-low', 85000, 'cross-asset'),
    fact('ETH', '24h-high', 3100, 'cross-asset'), fact('ETH', '24h-low', 2900, 'cross-asset'),
    fact('ETH', '7d-high', 3200, 'cross-asset'), fact('ETH', '7d-low', 2800, 'cross-asset'),
    fact('BTC', 'sigma20d', 0.024, 'cross-asset'), fact('BTC', 'sigma20d-sample-count', 21, 'cross-asset'),
    fact('BTC', 'sigma20d-from-day', '2026-11-25', 'cross-asset'), fact('BTC', 'sigma20d-to-day', '2026-12-25', 'cross-asset'),
    fact('BTC', 'sigma20d-resolution', '1h', 'cross-asset'),
    fact('ETH', 'sigma20d', 0.03, 'cross-asset'), fact('ETH', 'sigma20d-sample-count', 21, 'cross-asset'),
    fact('ETH', 'sigma20d-from-day', '2026-11-25', 'cross-asset'), fact('ETH', 'sigma20d-to-day', '2026-12-25', 'cross-asset'),
    fact('ETH', 'sigma20d-resolution', '1h', 'cross-asset'),
    fact('US10Y', 'us-10y-yield', 4.25, 'macro'),
    fact('BTC', 'previous-call-state', 'available', 'cross-asset'),
    fact('ETH', 'previous-call-state', 'none', 'cross-asset')
  ]
  return {
    id: 'snap-1', schemaVersion: 1, eventGroupId: 'grp-1', asOf: AS_OF, dataCutoff: AS_OF,
    snapshotHash: 'hash-1', profileId: 'market-analysis', facts, missingDomains: [],
    caveats: [], evidenceRefs: [], sourceHealth: [], createdAt: AS_OF, policyVersion: 'v1'
  } as unknown as EvidenceSnapshot
}

function callOf(instrument: 'btc' | 'eth') {
  return {
    instrument,
    direction24h: instrument === 'btc' ? 'bullish' : 'range', allocation24h: 'normal',
    direction7d: instrument === 'btc' ? 'bullish' : 'range', direction30d: instrument === 'btc' ? 'bullish' : 'range',
    impactOnInstrument: '影响这一只',
    why: { text: '利率走低与资金面支持', readingRefs: [] },
    counterEvidence: { text: '最强反证', readingRefs: [] },
    weighBack: '为什么仍然这么看',
    flipConditions: [{ text: '反过来会怎样', toDirection: 'bearish', readingRefs: [] }],
    changeSinceLast: { verdict: 'maintain', changed: [], why: '维持', readingRefs: [] },
    invalidation24h: [{
      kind: 'price', instrument, confirmation: '1h-close', comparator: 'above',
      levelRef: '24h-high', windowEnd: '2026-12-27T00:00:00.000Z'
    }],
    watchpoints: [
      { horizon: '24h', text: '24h 盯' }, { horizon: '7d', text: '7d 盯' }, { horizon: '30d', text: '30d 盯' }
    ]
  }
}

const strategyOutput = {
  strategyCall: {
    schemaVersion: 1,
    transmission: {
      links: [{ text: '利率下行 → 美元走弱', readingRefs: [] }, { text: '美元走弱 → 风险资产', readingRefs: [] }],
      dominantDriver: { text: '美元与实际利率', readingRefs: [] }
    },
    calls: [callOf('btc'), callOf('eth')]
  }
}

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

let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  dispose = undefined
  configureCryptoSpotSeriesReads(undefined)
})

describe('发布路径冻结图表：价格序列走真实 readPriceSeries', () => {
  it('BTC/ETH 24h·7d 四条序列 available 且价格点有值（按读口契约传 CryptoSpotPriceBasis）', async () => {
    configureCryptoSpotSeriesReads({
      readSeries: async (request: CryptoSpotSeriesInput) => ({
        ok: true as const,
        bars: request.interval === '5m' ? dayOfFiveMinuteBars() : threeWeeksOfHourlyBars()
      })
    })
    const dataDir = mkdtempSync(join(tmpdir(), 'mb-market-open-publish-price-'))
    const handle = configureMarketOpenRuntime({
      now: () => NOW,
      readPorts: {
        get: (id: string) => (id === 'market-open'
          ? marketOpenReadPorts
          : id === 'market-watch' ? { readPriceSeries } : undefined)
      } as never,
      dataDir,
      getTimeZone: () => 'Asia/Shanghai',
      analysisRepository: { listRuns: () => [] }
    })
    dispose = handle?.dispose
    await publishDailyStrategyVerdict({
      run: { id: 'run-1', triggerKey: 'schedule.daily.open', queuedAt: '2026-12-26T00:00:05.000Z' },
      output: strategyOutput, snapshot: snapshotOf(), now: NOW, timeZone: 'Asia/Shanghai'
    })
    const charts = await marketOpenReadPorts.queryMarketOpenChartSeries({ recordId: RECORD_ID, version: 1 })
    expect(charts.state).toBe('available')
    if (charts.state !== 'available') return
    for (const key of ['btc-24h', 'btc-7d', 'eth-24h', 'eth-7d']) {
      const entry = charts.charts.series.find((series) => series.key === key)
      expect(entry, key).toMatchObject({
        state: 'available', owner: 'market-watch', sourceId: 'binance-spot-market',
        resolution: key.endsWith('24h') ? '5m' : '1h'
      })
      expect(entry?.points.length, key).toBeGreaterThan(0)
      expect(entry?.points.every((point) => Number.isFinite(point.value)), key).toBe(true)
    }
  })
})
