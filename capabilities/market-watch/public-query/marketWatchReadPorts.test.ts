import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  configureMarketWatchAnalysisPorts,
  configureMarketWatchRuntime,
  type MarketStateAnalysisPorts
} from '../analysis/marketStateSnapshot'
import { marketWatchCapabilityManifest } from '../capability.manifest'
import type { DivergenceLegReader } from '../divergence/marketDivergenceQuery'
import { recordCrossAssetFailure } from './crossAssetFailureReason'
import {
  dashboardFeedStatus, getCrossAssetQueryFailure, marketWatchReadPorts, queryCrossAssetSnapshot,
  queryMacroMarketSnapshot, queryMarketDivergence
} from './marketWatchReadPorts'

const AS_OF = '2026-07-08T10:30:00.000Z'

function crossAssetSnapshot() {
  const now = Date.parse(AS_OF)
  const metric = { state: 'unavailable' as const, reason: 'missing' as const }
  const perAsset = <T,>(build: () => T): Record<'index' | 'btc' | 'eth', T> => ({ index: build(), btc: build(), eth: build() })
  return {
    schemaVersion: 1 as const, mode: 'historical' as const, servedAt: new Date(now).toISOString(), asOf: new Date(now).toISOString(), range: '1h' as const,
    analysisEnd: new Date(now).toISOString(), windowStart: new Date(now - 3_600_000).toISOString(),
    historyCoverage: perAsset(() => ({ count: 0, expectedCount: 13, complete: false })),
    curves: perAsset(() => Array.from({ length: 13 }, (_, index) => ({ at: new Date(now - (12 - index) * 300_000).toISOString(), returnPercent: null }))),
    closedReturns: perAsset(() => ({ '5m': metric, '15m': metric, '1h': metric, '4h': metric, '24h': metric, '7d': metric })),
    correlations: { indexBtc: { ...metric, sampleCount: 0, expectedCount: 288 }, indexEth: { ...metric, sampleCount: 0, expectedCount: 288 } },
    relativeReturns: { btcMinusIndex: metric, ethMinusBtc: metric },
    indexSource: 'unavailable' as const
  }
}

function runtime(reads: Partial<MarketStateAnalysisPorts['reads']> = {}): MarketStateAnalysisPorts {
  return {
    now: () => AS_OF,
    idFactory: () => 'mi-es-1',
    schemaVersion: 3,
    policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1',
    reads: {
      queryCrossAssetSnapshot: async () => undefined,
      queryMacroMarketSnapshot: () => undefined,
      queryMarketCalendarMonth: () => ({ state: 'unavailable' } as never),
      ...reads
    }
  }
}

afterEach(() => {
  configureMarketWatchRuntime(undefined)
  configureMarketWatchAnalysisPorts(undefined)
  recordCrossAssetFailure(null)
})

describe('market-watch public read ports · cross asset', () => {
  it('manifest.readPorts 指向 marketWatchReadPorts，导出对象含跨能力要用的三个读口', () => {
    expect(marketWatchCapabilityManifest.readPorts).toEqual({
      module: './public-query/marketWatchReadPorts.ts',
      export: 'marketWatchReadPorts'
    })
    expect(marketWatchReadPorts).toMatchObject({
      queryCrossAssetSnapshot: expect.any(Function),
      getCrossAssetQueryFailure: expect.any(Function),
      queryMarketDivergence: expect.any(Function)
    })
  })

  it('answers unconfigured as not-wired instead of a bare undefined', async () => {
    await expect(queryCrossAssetSnapshot({ range: '24h', asOf: AS_OF, knowledgeAt: AS_OF })).resolves.toBeUndefined()
    expect(getCrossAssetQueryFailure()).toBe('not-wired')
  })

  it('delegates to the injected read instance, forwards knowledgeAt, and validates the shape it returns', async () => {
    const queryCrossAssetSnapshotRead = vi.fn(async () => crossAssetSnapshot())
    configureMarketWatchAnalysisPorts(runtime({ queryCrossAssetSnapshot: queryCrossAssetSnapshotRead }))
    await expect(queryCrossAssetSnapshot({ range: '1h', asOf: AS_OF, knowledgeAt: AS_OF }))
      .resolves.toMatchObject({ mode: 'historical', range: '1h' })
    expect(queryCrossAssetSnapshotRead).toHaveBeenCalledWith({ range: '1h', asOf: AS_OF, knowledgeAt: AS_OF })
    expect(getCrossAssetQueryFailure()).toBeNull()
  })

  it('keeps a throwing or malformed injected read as its own failure reason', async () => {
    configureMarketWatchAnalysisPorts(runtime({
      queryCrossAssetSnapshot: async () => { throw new Error('store-unavailable') }
    }))
    await expect(queryCrossAssetSnapshot({ range: '1h', asOf: AS_OF, knowledgeAt: AS_OF })).resolves.toBeUndefined()
    expect(getCrossAssetQueryFailure()).toBe('threw:store-unavailable')

    configureMarketWatchAnalysisPorts(runtime({
      queryCrossAssetSnapshot: async () => ({ schemaVersion: 1, mode: 'historical' }) as never
    }))
    await expect(queryCrossAssetSnapshot({ range: '1h', asOf: AS_OF, knowledgeAt: AS_OF })).resolves.toBeUndefined()
    expect(getCrossAssetQueryFailure()).toMatch(/^rejected:/u)
  })
})

describe('market-watch public read ports · divergence', () => {
  const asOf = '2026-10-30T12:00:00.000Z'
  const at = (hoursAgo: number) => new Date(Date.parse(asOf) - hoursAgo * 3_600_000).toISOString()
  const session = (daysAgo: number) => new Date(Date.parse(asOf) - daysAgo * 86_400_000).toISOString().slice(0, 10)

  function reader(overrides: Partial<DivergenceLegReader> = {}): DivergenceLegReader {
    return {
      stablecoin: async () => ({ change7dPercent: -1.2, observedAt: at(2) }),
      etf: async () => ({ rows: [1, 2, 3].map(days => ({ tradingDate: session(days), netFlowUsd: -50e6 })) }),
      openInterest: async () => ({ change24hPct: 3.4, observedAt: at(1) }),
      funding: async () => ({ ratePercent: -0.0032, observedAt: at(1) }),
      price: async () => ({ return24hPercent: 0.2, observedAt: at(1) }),
      sentiment: async () => ({ state: 'available', bearishSharePercent: 72, scoredCount: 11, observedAt: at(1) }),
      ...overrides
    }
  }

  it('runs the divergence rules over the legs the query dispatcher hands in', async () => {
    const result = await queryMarketDivergence({ asOf, read: reader() })
    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.rows.map(row => row.pairId)).toContain('liquidity-leverage')
  })

  it('still reports a missing leg as withheld instead of failing the whole answer', async () => {
    const result = await queryMarketDivergence({ asOf, read: reader({ stablecoin: async () => undefined }) })
    expect(result.state).not.toBe('unavailable')
    if (result.state === 'unavailable') return
    expect(result.withheld).toContainEqual({
      pairId: 'liquidity-leverage', reason: 'leg-missing', leg: 'stablecoin'
    })
  })

  it('uses the legacy injected divergence reader when no unified read-port lookup is configured', async () => {
    const legacyQuery = vi.fn(async () => ({ state: 'available' as const, asOf, rows: [], withheld: [], escalated: false }))
    configureMarketWatchAnalysisPorts(runtime({ queryMarketDivergence: legacyQuery }))
    await expect(queryMarketDivergence({ asOf })).resolves.toEqual({
      state: 'available', asOf, rows: [], withheld: [], escalated: false
    })
    expect(legacyQuery).toHaveBeenCalledWith({ asOf })
  })
})

describe('market-watch public read ports · macro market snapshot and dashboard feed status', () => {
  it('reads the macro market snapshot through the injected read instance', () => {
    const snapshot = { state: 'available' as const, asOf: AS_OF, readings: [], caveats: [] }
    configureMarketWatchAnalysisPorts(runtime({ queryMacroMarketSnapshot: () => snapshot }))
    expect(queryMacroMarketSnapshot()).toBe(snapshot)
  })

  it('fails closed for the macro snapshot when the instance is missing or throws', () => {
    expect(queryMacroMarketSnapshot()).toBeUndefined()
    configureMarketWatchAnalysisPorts(runtime({ queryMacroMarketSnapshot: () => { throw new Error('store down') } }))
    expect(queryMacroMarketSnapshot()).toBeUndefined()
  })

  it('answers the dashboard feed status from its injected query and rejects a non-empty payload', async () => {
    configureMarketWatchAnalysisPorts(runtime({
      dashboardFeedStatus: {
        status: async () => [{ sourceId: 'twelve-data-market' as const, enabled: true, hasCredential: true }]
      }
    }))
    await expect(dashboardFeedStatus({})).resolves.toEqual({
      state: 'available',
      sources: [{ sourceId: 'twelve-data-market', enabled: true, hasCredential: true }]
    })
    await expect(dashboardFeedStatus({ unexpected: true })).resolves.toEqual({
      state: 'unavailable', reason: 'notes-unreadable'
    })
  })

  it('answers unavailable when the dashboard feed status instance is not wired or throws', async () => {
    await expect(dashboardFeedStatus({})).resolves.toEqual({ state: 'unavailable', reason: 'notes-unreadable' })
    configureMarketWatchAnalysisPorts(runtime({
      dashboardFeedStatus: { status: async () => { throw new Error('notes unreadable') } }
    }))
    await expect(dashboardFeedStatus({})).resolves.toEqual({ state: 'unavailable', reason: 'notes-unreadable' })
  })
})
