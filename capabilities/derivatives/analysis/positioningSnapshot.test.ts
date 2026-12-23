import { readFileSync } from 'node:fs'

import { afterEach, describe, expect, it } from 'vitest'

import type { AnalysisRun } from '@platform/ai/analysis-run/contracts/analysisRun'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import { createCapabilityReadPortLookup } from '@platform/capability-registry/runtimePorts'
import type { CapitalConditionsSnapshotResult } from '@capabilities/funds-ledger'
import type { CrossAssetSnapshot, MarketDivergenceResult } from '@capabilities/market-watch/browser'
import { marketCalendarPublicPolicy, type MarketCalendarPage } from '@capabilities/event-watch/browser'

import {
  buildPositioningSnapshot,
  configureDerivativesRuntime,
  derivativesRuntimeConfigured,
  type DerivativesRuntimePorts
} from './positioningSnapshot'

/**
 * derivatives（positioning 档）快照装配（§4.1.14 裁定 C）：
 * - 未配置运行时抛具名错误，不返回空快照；
 * - 配置后从本能力与 dependsOn（market-watch / funds-ledger / event-watch）公开读口取数，
 *   事实、证据引用、缺口与产品现上下文同一套口径；
 * - golden 期望值取自产品同输入下 `buildMarketAnalysisContext` 的投影输出（`positioningSnapshot.golden.json`）。
 */
const AS_OF = '2026-12-20T00:00:00.000Z'
const TRADING_DAYS = [
  '2026-08-03', '2026-08-04', '2026-08-05', '2026-08-06', '2026-08-07',
  '2026-08-10', '2026-08-11', '2026-08-12', '2026-08-13', '2026-08-14',
  '2026-08-17', '2026-08-18', '2026-08-19', '2026-08-20', '2026-08-21',
  '2026-08-24', '2026-08-25', '2026-08-26', '2026-08-27', '2026-08-28'
]

function run(): AnalysisRun {
  return {
    id: 'mi-ar-positioning-1', schemaVersion: 1, analysisKind: 'market', moduleId: 'open-interest', authorBotId: null,
    triggerEventKey: null, eventGroupId: 'mi-eg-golden', snapshotId: 'mi-es-positioning-1', snapshotHash: 'hash-1',
    analysisPhase: 'initial', triggerKey: 'signal.open-interest.oi-liquidation-proxy', idempotencyKey: 'idem',
    status: 'queued', attempt: 1, retryOfRunId: null, modelProviderId: null, modelId: null,
    policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1',
    promptVersion: '06-positioning@2', skillVersion: 'positioning-skill-v2', outputSchemaVersion: 3,
    jobRunId: null, traceId: null, failureCode: null, failureDetailCode: null, validationMode: null,
    queuedAt: AS_OF, startedAt: null, completedAt: null
  }
}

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

const calendarPage: MarketCalendarPage = {
  state: 'available',
  month: '2026-12',
  locale: 'zh',
  asOf: AS_OF,
  events: [{
    eventKey: '11111111-2222-3333-4444-555555555555',
    observationKey: 'obs-1',
    eventNameKey: 'US.CPI.NSA.YOY',
    title: '美国核心CPI年率',
    countryCode: 'US',
    eventType: 'economic-indicator',
    importance: 'high',
    scheduledAt: '2026-12-10T13:30:00.000Z',
    consensus: { displayValue: '3.1' },
    providerPrevious: { displayValue: '3.0' },
    providerActual: { displayValue: '3.2' },
    source: 'Narwhal',
    sourceObservedAt: '2026-12-10T13:31:00.000Z',
    coverage: 'observed-unverified'
  }],
  sources: marketCalendarPublicPolicy.kinds.map(eventType => ({
    eventType, status: 'success' as const, sourceObservedAt: '2026-12-01T00:00:00.000Z'
  }))
} as unknown as MarketCalendarPage

const fundingResult = {
  state: 'available' as const,
  asOf: AS_OF,
  btc: [
    { observedAt: '2026-12-19T00:00:00.000Z', ratePercent: 0.012 },
    { observedAt: '2026-12-19T08:00:00.000Z', ratePercent: 0.008 },
    { observedAt: '2026-12-19T16:00:00.000Z', ratePercent: 0.004 },
    { observedAt: '2026-12-20T00:00:00.000Z', ratePercent: 0.0062 }
  ],
  eth: [
    { observedAt: '2026-12-19T00:00:00.000Z', ratePercent: 0.002 },
    { observedAt: '2026-12-19T08:00:00.000Z', ratePercent: -0.001 },
    { observedAt: '2026-12-19T16:00:00.000Z', ratePercent: -0.003 },
    { observedAt: '2026-12-20T00:00:00.000Z', ratePercent: -0.0031 }
  ]
}

const openInterestResult = {
  state: 'available' as const,
  asOf: AS_OF,
  window: '24h' as const,
  btc: [{ observedAt: '2026-12-19T23:45:00.000Z', notionalUsd: 8_940_000_000 }],
  eth: [{ observedAt: '2026-12-19T23:45:00.000Z', notionalUsd: 2_460_000_000 }],
  change: { btc: { h1Pct: -0.4, h24Pct: -6.5 }, eth: { h1Pct: 0.2, h24Pct: 6.4 } },
  liquidationHintsState: 'available' as const,
  latestClosePrice: { btc: 95_100, eth: 3_250 }
}

const crowdingSnapshot = {
  state: 'available' as const,
  asOf: AS_OF,
  ratios: {
    btc: { observedAt: '2026-12-19T23:00:00.000Z', topPositions: 1.6476, topAccounts: 2.1368, allAccounts: 1.9621 },
    eth: { observedAt: '2026-12-19T23:00:00.000Z', topPositions: 1.7263, topAccounts: 2.3795, allAccounts: 1.6151 }
  },
  footprint: {
    btc: { lowPrice: 44_400, highPrice: 44_700, sharePercent: 12.5 },
    eth: { lowPrice: 1_400, highPrice: 1_420, sharePercent: 9.1 }
  }
}

function runtime(): DerivativesRuntimePorts {
  return {
    now: () => AS_OF,
    readPorts: createCapabilityReadPortLookup([
      { capabilityId: 'event-watch', readPorts: { queryMarketCalendarMonth: () => calendarPage } },
      { capabilityId: 'funds-ledger', readPorts: { queryCapitalConditionsSnapshot: async () => capital() } },
      { capabilityId: 'market-watch', readPorts: {
        queryMarketDivergence: async () => divergence,
        queryCrossAssetSnapshot: async ({ range }: Readonly<{ range: '1h' | '24h' | '7d' }>) => crossAssetSnapshotFor(range)
      } },
      { capabilityId: 'derivatives', readPorts: { funding: {
        queryFundingRateHistory: async () => fundingResult,
        queryOpenInterestHistory: async () => openInterestResult,
        hasFuturesCrowding: () => true,
        queryFuturesCrowdingSnapshot: async () => crowdingSnapshot
      } } }
    ])
  }
}

afterEach(() => configureDerivativesRuntime(undefined))

const golden = JSON.parse(readFileSync(
  new URL('./__fixtures__/positioningSnapshot.golden.json', import.meta.url),
  'utf8'
)) as Record<string, unknown>

describe('buildPositioningSnapshot（§4.1.14 C）', () => {
  it('throws a named error when the read runtime is not configured', async () => {
    configureDerivativesRuntime(undefined)
    expect(derivativesRuntimeConfigured()).toBe(false)
    await expect(buildPositioningSnapshot({ run: run(), now: AS_OF, timeZone: 'Asia/Shanghai' }))
      .rejects.toThrow('analysis-read-runtime-unconfigured')
    configureDerivativesRuntime(runtime())
    expect(derivativesRuntimeConfigured()).toBe(true)
  })

  it('fails closed when a dependency read port is missing', async () => {
    configureDerivativesRuntime({ now: () => AS_OF, readPorts: createCapabilityReadPortLookup([]) })
    await expect(buildPositioningSnapshot({ run: run(), now: AS_OF, timeZone: 'Asia/Shanghai' }))
      .rejects.toThrow('analysis-read-port-missing:event-watch')
  })

  it('golden: 持仓/费率/资金/日历/跨资产字段与产品现快照一致，哈希走平台口径', async () => {
    configureDerivativesRuntime(runtime())
    const snapshot = await buildPositioningSnapshot({ run: run(), now: AS_OF, timeZone: 'Asia/Shanghai' })

    // golden 由产品同一输入下 `buildMarketAnalysisContext` 的投影输出生成（2026-12-20 对拍一致：
    // facts / evidenceRefs / missingDomains / profileId / asOf / dataCutoff / sourceHealth 与产品
    // 逐字段相等，caveats 集合相等；本快照按平台既有口径对 caveats 排序）。
    expect(snapshot).toEqual(golden)
    expect(snapshot.id).toBe('mi-es-positioning-1')
    expect(snapshot.eventGroupId).toBe('mi-eg-golden')
    expect(snapshot.asOf).toBe(AS_OF)
    expect(snapshot.profileId).toBe('crypto-market-analysis-v1')
    expect(snapshot.policyVersion).toBe('cryptoMarketAnalysisTriggerPolicy.v1')

    const funding = snapshot.facts.filter(entry => entry.domain === 'funding')
    expect(funding.find(entry => entry.metric === 'positioning-state' && entry.subject === 'BTC')?.value).toBe('deleveraging')
    expect(funding.find(entry => entry.metric === 'positioning-state' && entry.subject === 'ETH')?.value).toBe('short-crowded')
    expect(funding.filter(entry => entry.metric === 'funding-rate-percent')).toHaveLength(8)
    expect(funding.filter(entry => entry.metric === 'long-short-ratio-top-position')).toHaveLength(2)
    expect(funding.filter(entry => entry.metric === 'footprint-densest-distance-pct')).toHaveLength(2)

    const capitalFacts = snapshot.facts.filter(entry => entry.domain === 'capital')
    expect(capitalFacts.filter(entry => entry.metric === 'etf-net-flow-usd')).toHaveLength(5)
    expect(capitalFacts.find(entry => entry.metric === 'divergence-flows-price')).toMatchObject({
      subject: 'divergence', value: 'bearish', sourceId: '0xrouter'
    })

    const macro = snapshot.facts.filter(entry => entry.domain === 'macro')
    expect(macro.find(entry => entry.metric === 'event-name')?.value).toBe('美国核心CPI年率')
    expect(macro.find(entry => entry.metric === 'scheduled-at')?.value).toBe('2026-12-10T13:30:00.000Z')

    const crossAsset = snapshot.facts.filter(entry => entry.domain === 'cross-asset')
    expect(crossAsset.find(entry => entry.metric === 'price-return-24h')?.subject).toBe('BTC')

    // 情绪是反向依赖（sentiment dependsOn derivatives），本档不读，如实进 missingDomains。
    expect(snapshot.missingDomains).toEqual(['sentiment'])
    expect(snapshot.caveats).toEqual([
      'cross-asset-legs-missing', 'observed-unverified', 'provider-title-is-display-name',
      'query-unavailable', 'source-health-unavailable', 'us-cash-session'
    ])
    expect(snapshot.evidenceRefs.every(ref => ref.evidenceRefId.length > 0)).toBe(true)

    expect([...snapshot.facts]).toEqual([...snapshot.facts].sort((left, right) =>
      ['macro', 'cross-asset', 'capital', 'sentiment', 'funding'].indexOf(left.domain)
      - ['macro', 'cross-asset', 'capital', 'sentiment', 'funding'].indexOf(right.domain)
      || (right.observedAt ?? '').localeCompare(left.observedAt ?? '')
      || left.factId.localeCompare(right.factId)))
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
})
