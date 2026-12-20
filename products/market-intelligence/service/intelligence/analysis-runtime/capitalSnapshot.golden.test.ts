import { afterEach, describe, expect, it } from 'vitest'

import { buildCapitalSnapshot, configureFundsLedgerRuntime } from '@capabilities/funds-ledger'
import type { CrossAssetSnapshot, MarketDivergenceResult } from '@capabilities/market-watch/browser'
import type { CapitalConditionsSnapshotResult } from '@capabilities/funds-ledger'
import { buildMarketAnalysisContext } from '../public-query/marketAnalysisContextQuery'

/**
 * 资金面（capital）能力快照 golden：同一组读数下，能力 base 的 `buildSnapshot`
 * 与产品现快照（`buildMarketAnalysisContext`）在事实、证据引用、缺失域与指纹字段上逐项相等。
 */
const AS_OF = '2026-12-20T00:00:00.000Z'
const TRADING_DAYS = [
  '2026-08-03', '2026-08-04', '2026-08-05', '2026-08-06', '2026-08-07',
  '2026-08-10', '2026-08-11', '2026-08-12', '2026-08-13', '2026-08-14',
  '2026-08-17', '2026-08-18', '2026-08-19', '2026-08-20', '2026-08-21',
  '2026-08-24', '2026-08-25', '2026-08-26', '2026-08-27', '2026-08-28'
]

function capital(): CapitalConditionsSnapshotResult {
  return {
    state: 'available',
    asOf: AS_OF,
    conclusion: 'partial',
    coreStablecoins: {
      observedAt: AS_OF, verifiedAt: AS_OF, currentUsd: 100,
      change1dUsd: -10, change7dUsd: 5, change30dUsd: 20
    },
    etf: {
      state: 'available',
      schemaVersion: 1,
      sourceId: 'cryptoetf-etf-flows',
      windowEnd: AS_OF,
      verifiedAt: AS_OF,
      btc: { asset: 'BTC', rows: TRADING_DAYS.map(day => ({ tradingDate: day, netFlowUsd: 1_000_000, observedAt: `${day}T21:00:00.000Z` })) },
      eth: { asset: 'ETH', rows: [] }
    }
  }
}

const divergence: MarketDivergenceResult = {
  state: 'available', asOf: AS_OF, escalated: false, withheld: [],
  rows: [{
    pairId: 'flows-price', direction: 'bearish',
    legs: [
      { id: 'etf', value: -1, unit: 'usd', observedAt: '2026-08-28T21:00:00.000Z' },
      { id: 'price', value: -0.2, unit: 'percent', observedAt: '2026-08-28T20:00:00.000Z' }
    ]
  }]
}

function crossAssetSnapshotFor(range: '1h' | '24h' | '7d'): CrossAssetSnapshot {
  const lookback = range === '1h' ? 3 : range === '24h' ? 24 : 72
  const strideMs = range === '7d' ? 3_600_000 : 300_000
  const endMs = Date.parse(AS_OF)
  const curve = (step: number) => Array.from({ length: lookback + 1 }, (_, index) => ({
    at: new Date(endMs - (lookback - index) * strideMs).toISOString(),
    returnPercent: index * step
  }))
  const metric = { state: 'available' as const, value: 2 }
  return {
    schemaVersion: 1, mode: 'historical' as const, servedAt: AS_OF, asOf: AS_OF, analysisEnd: AS_OF, windowStart: AS_OF, range,
    indexSource: 'real' as const,
    correlations: { indexBtc: { ...metric, sampleCount: lookback, expectedCount: lookback }, indexEth: { ...metric, sampleCount: lookback, expectedCount: lookback } },
    relativeReturns: { btcMinusIndex: metric, ethMinusBtc: metric },
    historyCoverage: { btc: { count: lookback, expectedCount: lookback, complete: true }, eth: { count: lookback, expectedCount: lookback, complete: true }, index: { count: lookback, expectedCount: lookback, complete: true } },
    curves: { btc: curve(0.1), eth: curve(0.05), index: curve(0.02) },
    closedReturns: { btc: { '5m': metric, '15m': metric, '1h': metric, '4h': metric, '24h': metric, '7d': metric }, eth: { '5m': metric, '15m': metric, '1h': metric, '4h': metric, '24h': metric, '7d': metric }, index: { '5m': metric, '15m': metric, '1h': metric, '4h': metric, '24h': metric, '7d': metric } }
  }
}

const queryCrossAssetSnapshot = async ({ range }: Readonly<{ range: '1h' | '24h' | '7d' }>) => crossAssetSnapshotFor(range)

const service = {
  queryCapitalConditionsSnapshot: async () => capital(),
  queryMarketDivergence: async () => divergence,
  queryCrossAssetSnapshot,
  queryFearGreedSnapshot: async () => ({ state: 'unavailable' }),
  queryFundingRateHistory: async () => ({ state: 'unavailable' }),
  queryOpenInterestHistory: async () => ({ state: 'unavailable' }),
  queryMarketCalendarMonth: () => ({ state: 'unavailable', failureCode: 'query-unavailable' }),
  getSourceHealth: async () => undefined
} as never

afterEach(() => configureFundsLedgerRuntime(undefined))

describe('capital snapshot golden (same run vs product context)', () => {
  it('matches the product snapshot facts, evidence refs and missing domains for the same read fixture', async () => {
    configureFundsLedgerRuntime({
      now: () => AS_OF,
      idFactory: () => 'mi-es-golden-1',
      schemaVersion: 3,
      policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1',
      reads: {
        queryCapitalConditionsSnapshot: async () => capital(),
        queryMarketDivergence: async () => divergence,
        queryCrossAssetSnapshot
      }
    })
    const product = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-golden', asOf: AS_OF }, service)
    expect(product.state).toBe('available')
    if (product.state !== 'available') return
    const capability = await buildCapitalSnapshot({
      run: {
        eventGroupId: 'mi-eg-golden', triggerKey: 'signal.capital.stablecoin-flow-7d',
        analysisKind: 'market', moduleId: 'capital'
      } as never,
      now: AS_OF,
      timeZone: 'Asia/Shanghai'
    })
    expect(capability.facts).toEqual(product.facts)
    expect(capability.evidenceRefs).toEqual(product.evidenceRefs)
    expect(capability.missingDomains).toEqual(product.missingDomains)
    expect(capability.profileId).toBe(product.profileId)
    expect(capability.asOf).toBe(product.asOf)
    expect(capability.dataCutoff).toBe(product.dataCutoff)
    // 宏观日历与资金费率不是资金面档的读数来源（反向依赖/本档不读），产品上下文会为这些域
    // 多报具名缺口；本能力快照只声明自己读到的资本/跨资产域。
    expect(product.caveats.filter(caveat => !capability.caveats.includes(caveat)).sort())
      .toEqual(['futures-crowding-not-configured', 'macro-calendar-unavailable', 'provider-observation-page-unavailable'])
  })
})
