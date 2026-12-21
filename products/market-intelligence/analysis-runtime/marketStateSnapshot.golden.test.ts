import { afterEach, describe, expect, it } from 'vitest'

import { configureMarketWatchAnalysisPorts, configureMarketWatchRuntime, buildMarketStateSnapshot } from '@capabilities/market-watch'
import { macroMarketSnapshotPublicPolicy } from '@capabilities/market-watch/browser'
import { buildMarketAnalysisContext } from '../public-query/marketAnalysisContextQuery'

const AS_OF = '2026-12-20T00:00:00.000Z'
const macroSnapshot = {
  state: 'available' as const,
  asOf: AS_OF,
  readings: [
    { seriesId: macroMarketSnapshotPublicPolicy.dollarIndexPreference[0]!, level: 104.2, atMs: Date.parse(AS_OF), returns: { '24h': 0.42 } },
    { seriesId: macroMarketSnapshotPublicPolicy.series.gold, level: 2_650, atMs: Date.parse(AS_OF), returns: { '24h': 0.8, '7d': 2.1 } }
  ],
  caveats: []
}
const calendarUnavailable = { state: 'unavailable', failureCode: 'query-unavailable' } as never
const queryCrossAssetSnapshot = async () => undefined
const service = {
  queryCapitalConditionsSnapshot: async () => ({ state: 'unavailable' }),
  queryFearGreedSnapshot: async () => ({ state: 'unavailable' }),
  queryFundingRateHistory: async () => ({ state: 'unavailable' }),
  queryOpenInterestHistory: async () => ({ state: 'unavailable' }),
  queryCrossAssetSnapshot,
  queryMacroMarketSnapshot: () => macroSnapshot,
  queryMarketCalendarMonth: () => calendarUnavailable,
  queryMarketDivergence: async () => ({ state: 'unavailable' }),
  getSourceHealth: async () => undefined
} as never

afterEach(() => configureMarketWatchRuntime(undefined))

describe('market-state snapshot golden (same run vs product context)', () => {
  it('matches the product snapshot facts, evidence refs and missing domains for the same read fixture', async () => {
    configureMarketWatchAnalysisPorts({
      now: () => AS_OF,
      idFactory: () => 'mi-es-golden-1',
      schemaVersion: 3,
      policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1',
      reads: {
        queryCrossAssetSnapshot,
        queryMacroMarketSnapshot: () => macroSnapshot,
        queryMarketCalendarMonth: () => calendarUnavailable,
        queryMarketDivergence: async () => ({ state: 'unavailable' }) as never
      }
    })
    const product = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-golden', asOf: AS_OF }, service)
    expect(product.state).toBe('available')
    if (product.state !== 'available') return
    const capability = await buildMarketStateSnapshot({
      run: { eventGroupId: 'mi-eg-golden', triggerKey: 'signal.market-state.sharp-move-btc', analysisKind: 'market' } as never,
      now: AS_OF,
      timeZone: 'Asia/Shanghai'
    })
    expect(capability.facts).toEqual(product.facts)
    expect(capability.evidenceRefs).toEqual(product.evidenceRefs)
    expect(capability.missingDomains).toEqual(product.missingDomains)
    expect(capability.profileId).toBe(product.profileId)
    expect(capability.asOf).toBe(product.asOf)
    expect(capability.dataCutoff).toBe(product.dataCutoff)
    // 资金/来源健康域由反向依赖的能力与产品装配负责；本能力快照只声明自己读不到的缺口。
    expect(product.caveats.filter(caveat => !capability.caveats.includes(caveat)).sort())
      .toEqual(['futures-crowding-not-configured', 'source-health-unavailable'])
  })
})
