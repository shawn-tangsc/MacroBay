import { readFileSync } from 'node:fs'

import { afterEach, describe, expect, it } from 'vitest'

import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import { macroRatesSnapshotPublicPolicy } from '@capabilities/macro-research/browser'
import { macroMarketSnapshotPublicPolicy } from '@capabilities/market-watch/browser'
import type { MacroMarketSnapshot } from '@capabilities/market-watch'
import type { MacroRatesSnapshot, PolicyPathReading } from '@capabilities/macro-research'
import type { CapitalConditionsSnapshotResult } from '@capabilities/funds-ledger'
import type {
  FearGreedSnapshotResult,
  FundingRateHistoryResult,
  MarketIntelligenceQueryResult,
  MarketIntelligenceQueryType,
  SourceCoverageAsOf
} from '@capabilities/intelligence/browser'
import { marketCalendarPublicPolicy, type MarketCalendarEvent, type MarketCalendarPage } from '@capabilities/event-watch'

import {
  buildMacroResearchSnapshot,
  configureMacroResearchRuntime,
  macroResearchRuntimeConfigured,
  type MacroResearchRuntimePorts
} from './macroSnapshot'

/**
 * macro-research `buildSnapshot`（§4.1.14 裁定 C）。
 *
 * golden 快照由产品同一输入下的 `prepareMarketAnalysisSnapshot` + `createEvidenceSnapshotService.freeze`
 * 生成（2026-12-20 对拍一致；`change` 归平台冻结算，不在本方法返回形状里）；本用例把那份快照
 * 逐字段钉住：五域事实、缺口、证据引用排序、来源健康与哈希。
 */
const AS_OF = '2026-09-25T08:30:00.000Z'
const SERIES = macroMarketSnapshotPublicPolicy.series
const SERIES_RATES = macroRatesSnapshotPublicPolicy.series

function macroMarketReading(seriesId: string, overrides: Partial<{ level: number; atMs: number; synthetic: true }> = {}) {
  return {
    seriesId,
    level: seriesId === SERIES.gold ? 4100.5 : 102.24,
    ...(seriesId === SERIES.dollarIndex ? { synthetic: true as const, level: 101.42 } : {}),
    atMs: Date.parse(AS_OF),
    returns: { '15m': 0.1, '1h': 0.2, '24h': 0.4, '7d': 0.3 },
    ...overrides
  }
}

function macroMarketSnapshot(): MacroMarketSnapshot {
  return {
    state: 'available', asOf: AS_OF, caveats: [],
    readings: [macroMarketReading(SERIES.dollarIndexReal), macroMarketReading(SERIES.gold)]
  } as MacroMarketSnapshot
}

function macroRatesSnapshot(): MacroRatesSnapshot {
  return {
    state: 'available', asOf: AS_OF, caveats: ['official-daily-close'],
    spreads: [{ key: 'us10y-minus-us2y', actual: 0.15, previous: 0.13, period: '2026-09-24', window: [{ period: '2026-09-24', value: 0.15 }] }],
    readings: [
      { seriesId: SERIES_RATES.us10y, metricKey: 'US_10Y_YIELD', actual: 4.15, previous: 4.13, period: '2026-09-24', window: [{ period: '2026-09-24', value: 4.15 }] },
      { seriesId: SERIES_RATES.real10y, metricKey: 'US_REAL_YIELD_10Y', actual: 1.85, previous: 1.82, period: '2026-09-24', window: [{ period: '2026-09-24', value: 1.85 }] },
      { seriesId: SERIES_RATES.us2y, metricKey: 'US_2Y_YIELD', actual: 4.0, period: '2026-09-24', window: [{ period: '2026-09-24', value: 4.0 }] },
      { seriesId: SERIES_RATES.breakeven10y, metricKey: 'US_10Y_BREAKEVEN_INFLATION', actual: 2.3, period: '2026-09-24', window: [{ period: '2026-09-24', value: 2.3 }] }
    ]
  } as MacroRatesSnapshot
}

const policyReading: PolicyPathReading = {
  meetingDate: '2026-11-04', daysUntilMeeting: 40, hasProjectionMaterials: false, phase: { kind: 'normal' },
  targetRange: { lowerPercent: 3.75, upperPercent: 4 },
  sep: {
    asOf: '2026-09-16',
    medianPath: { y2026: 4.1, y2027: 4.1, y2028: 3.9, y2029: 3.6, longerRun: 3.2 },
    medianCurrentYear: 4.1,
    sourceUrl: 'https://www.federalreserve.gov/monetarypolicy/fomcprojtabl20260916.htm'
  },
  lastDecision: {
    vote: { for: 10, against: 2 },
    dissents: [{ name: 'Cook', preferred: 'raise' }],
    statementUrl: 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20260916a.htm'
  },
  probability: {
    venue: 'polymarket', asOf: '2026-09-25T08:20:00.000Z', outcome: 'hike-25', value: 0.706, changeInPp24h: 2,
    expectationChange24hBp: 8.4, quote: { bid: 0.7, ask: 0.72 }
  },
  staleness: 'live'
} as PolicyPathReading

function queryEnvelope<T>(data: T, queryType: MarketIntelligenceQueryType = 'query_sentiment_snapshot'): MarketIntelligenceQueryResult<T> {
  return {
    schemaVersion: 1, queryId: 'query-1', queryType, asOf: AS_OF, servedAt: AS_OF, resultHash: 'hash', scope: {},
    timeWindow: { to: AS_OF }, confidence: 1, caveats: [], sourceCoverage: [], evidenceRefs: [], data
  }
}

function sourceCoverage(sourceId: string, productionState: SourceCoverageAsOf['productionState'], confidence: number) {
  return {
    sourceId, sourceKind: 'rss', layer: 'collection', focusMarkets: [] as string[], readiness: 'live' as const,
    productionState, includedInResult: true, confidence, caveats: [] as SourceCoverageAsOf['caveats']
  }
}

function sourceHealthEnvelope(sources: readonly SourceCoverageAsOf[]) {
  const count = (state: SourceCoverageAsOf['productionState']) => sources.filter((source) => source.productionState === state).length
  return queryEnvelope({
    sources: [...sources],
    summary: { freshCount: count('fresh'), staleCount: count('stale'), failedCount: count('failed'), pendingCount: count('pending'), fixtureOnlyCount: count('fixture-only'), plannedCount: count('planned') }
  }, 'get_source_health')
}

function marketEvent(overrides: Partial<MarketCalendarEvent> = {}): MarketCalendarEvent {
  return {
    eventKey: '11111111-2222-3333-4444-555555555555', observationKey: 'obs-1',
    title: '美国核心CPI年率', countryCode: 'US', eventType: 'economic-indicator', importance: 'high',
    scheduledAt: '2026-09-10T12:30:00.000Z', consensus: { displayValue: '3.1' }, providerPrevious: { displayValue: '3.0' },
    providerActual: { displayValue: '3.2' }, source: 'Narwhal', sourceObservedAt: '2026-09-10T12:31:00.000Z',
    coverage: 'observed-unverified', ...overrides
  }
}

function marketPage(events: readonly MarketCalendarEvent[]): MarketCalendarPage {
  return { state: 'available', month: '2026-09', locale: 'zh', asOf: AS_OF, events,
    sources: marketCalendarPublicPolicy.kinds.map(eventType => ({ eventType, status: 'success', sourceObservedAt: '2026-09-10T00:00:00.000Z' })) }
}

const capital = (): CapitalConditionsSnapshotResult => ({
  state: 'available', asOf: AS_OF, etf: { state: 'unavailable' },
  coreStablecoins: { observedAt: AS_OF, verifiedAt: AS_OF, currentUsd: 100, change1dUsd: 1, change1dPercent: 1, change7dUsd: 2, change7dPercent: 2, change30dUsd: 3, change30dPercent: 3 },
  conclusion: 'partial'
} as never)

const fearGreed = (): FearGreedSnapshotResult => ({ state: 'available', asOf: AS_OF, score: 42, bucket: 'fear', observedAt: AS_OF } as never)
const fundingRate = (): FundingRateHistoryResult => ({ state: 'available', asOf: AS_OF, btc: [{ observedAt: AS_OF, ratePercent: 0.01 }], eth: [{ observedAt: AS_OF, ratePercent: -0.02 }] } as never)
const group = { id: 'mi-eg-1', eventRefs: [], groupType: 'macro' as const }

function runtime(): MacroResearchRuntimePorts {
  return {
    now: () => AS_OF,
    idFactory: () => 'mi-es-macro-1',
    schemaVersion: 3,
    policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1',
    reads: {
      queryMarketCalendarMonth: () => marketPage([marketEvent()]),
      queryMacroMarketSnapshot: () => macroMarketSnapshot(),
      queryMacroRatesSnapshot: () => macroRatesSnapshot(),
      queryPolicyPath: async () => ({ state: 'available', reading: policyReading }),
      queryCrossAssetSnapshot: async () => undefined,
      getCrossAssetQueryFailure: () => null,
      queryCapitalConditionsSnapshot: async () => capital(),
      sentiment: { queryFearGreedSnapshot: async () => fearGreed() },
      funding: {
        queryFundingRateHistory: async () => fundingRate(),
        queryOpenInterestHistory: async () => ({ state: 'unavailable', failureCode: 'open-interest-history-query-unavailable' }),
        hasFuturesCrowding: () => false
      },
      getSourceHealth: async () => sourceHealthEnvelope([sourceCoverage('fred-rates-liquidity', 'fresh', 1)]),
      repository: { getEventGroup: () => group, listRuns: () => [], listSnapshots: () => [] },
      evidence: { getEvidenceExcerpt: async () => queryEnvelope({}, 'get_evidence_excerpt') as never },
      queryNewsSentiment: { query: async () => ({ state: 'unavailable' }) } as never,
      listItems: () => [],
      listRevisions: () => []
    }
  }
}

const runContext = (): Parameters<typeof buildMacroResearchSnapshot>[0] => ({
  run: {
    id: 'mi-ar-1', analysisKind: 'market', moduleId: 'ust-rates', triggerKey: 'schedule.macro.daily',
    eventGroupId: 'mi-eg-1', queuedAt: AS_OF
  } as never,
  now: AS_OF,
  timeZone: 'Asia/Shanghai'
})

const golden = JSON.parse(readFileSync(new URL('./__fixtures__/macroSnapshot.golden.json', import.meta.url), 'utf8')) as Record<string, unknown>

afterEach(() => configureMacroResearchRuntime(undefined))

describe('buildMacroResearchSnapshot（§4.1.14 C）', () => {
  it('未配置运行时抛具名错误 analysis-read-runtime-unconfigured', async () => {
    configureMacroResearchRuntime(undefined)
    expect(macroResearchRuntimeConfigured()).toBe(false)
    await expect(buildMacroResearchSnapshot(runContext())).rejects.toThrow('analysis-read-runtime-unconfigured')
    configureMacroResearchRuntime(runtime())
    expect(macroResearchRuntimeConfigured()).toBe(true)
  })

  it('golden 对拍：与产品同输入下冻结出的宏观快照逐字段相等', async () => {
    configureMacroResearchRuntime(runtime())
    const snapshot = await buildMacroResearchSnapshot(runContext())

    expect(snapshot).toEqual(golden)
    const macro = snapshot.facts.filter(entry => entry.domain === 'macro')
    expect(macro.find(entry => entry.metric === 'us-10y-yield')?.value).toBe(4.15)
    expect(macro.find(entry => entry.metric === 'policy-implied-probability')?.value).toBe(71)
    expect(macro.find(entry => entry.metric === 'policy-expectation-change-24h')?.value).toBe(8.4)
    expect(macro.find(entry => entry.metric === 'dollar-index-level')?.value).toBe(102.24)
    expect(snapshot.missingDomains).toEqual(['cross-asset'])
    expect(snapshot.sourceHealth).toEqual([{ sourceId: 'fred-rates-liquidity', status: 'healthy', asOf: AS_OF }])
    expect([...snapshot.facts]).toEqual([...snapshot.facts].sort((left, right) =>
      left.domain.localeCompare(right.domain) || left.factId.localeCompare(right.factId)))
    expect(snapshot.evidenceRefs.map(ref => ref.evidenceRefId)).toEqual(
      [...snapshot.evidenceRefs.map(ref => ref.evidenceRefId)].sort())
    expect(snapshot.snapshotHash).toBe(buildAnalysisSnapshotHash({
      profileId: snapshot.profileId,
      asOf: snapshot.asOf,
      dataCutoff: snapshot.dataCutoff,
      facts: snapshot.facts,
      missingDomains: snapshot.missingDomains,
      caveats: snapshot.caveats,
      evidenceRefs: snapshot.evidenceRefs
    }))
  })

  it('事件组不存在按 analysis-event-group-not-found 失败，不产出空快照', async () => {
    const ports = runtime()
    configureMacroResearchRuntime({ ...ports, reads: { ...ports.reads, repository: { ...ports.reads.repository, getEventGroup: () => undefined } } })
    await expect(buildMacroResearchSnapshot(runContext())).rejects.toThrow('analysis-event-group-not-found')
  })
})
