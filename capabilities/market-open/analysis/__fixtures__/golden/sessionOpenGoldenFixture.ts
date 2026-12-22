import type { AnalysisRun } from '@platform/ai/analysis-run/contracts/analysisRun'
import { createCapabilityReadPortLookup } from '@platform/capability-registry/runtimePorts'
import type { CrossAssetSnapshot } from '@capabilities/market-watch/browser'
import type { CapitalConditionsSnapshotResult } from '@capabilities/funds-ledger'
import type { FearGreedCardSection, OptionSkewCardSection } from '@capabilities/sentiment'
import {
  marketCalendarPublicPolicy,
  type MarketCalendarPage
} from '@capabilities/event-watch'

import { analysisSessionContext } from '../../sessionOpenContext'
import type { MarketOpenRuntimePorts } from '../../sessionOpenSnapshot'

/**
 * market-open S2 切前 golden 的固定输入（只放输入，不放手写输出）。
 *
 * 读数夹具取与其它能力 golden 相同的固定源数据：跨资产曲线、持仓/费率、ETF 净流、
 * 恐惧贪婪与期权偏斜、未来 24 小时日历事件。`snapshot.json` 由能力 `buildSessionOpenSnapshot`
 * 在切前实跑生成；`messages.json` / `validateOutput.json` / `records.json` 由产品切前
 * `marketAnalysisLine` 实跑生成（生成脚本不留仓库）。
 */
export const MARKET_OPEN_GOLDEN_AS_OF = '2026-12-20T00:09:00.000Z'
export const MARKET_OPEN_GOLDEN_NOW = '2026-12-20T00:10:00.000Z'
export const MARKET_OPEN_GOLDEN_PROFILE_ID = '09-session-open@1'
export const MARKET_OPEN_GOLDEN_PROSE_LANGUAGE = 'zh-CN' as const

export const marketOpenGoldenRun: AnalysisRun = Object.freeze({
  id: 'mi-ar-golden-1',
  schemaVersion: 1,
  analysisKind: 'market',
  moduleId: null,
  authorBotId: null,
  triggerEventKey: null,
  eventGroupId: 'mi-eg-golden-1',
  snapshotId: 'mi-es-golden-1',
  snapshotHash: 'pending',
  analysisPhase: 'initial',
  triggerKey: 'schedule.asia.open',
  idempotencyKey: 'idem',
  status: 'queued',
  attempt: 1,
  retryOfRunId: null,
  modelProviderId: null,
  modelId: null,
  policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1',
  promptVersion: '09-session-open@1',
  skillVersion: 'session-open-skill-v1',
  outputSchemaVersion: 3,
  jobRunId: null,
  traceId: null,
  failureCode: null,
  failureDetailCode: null,
  validationMode: null,
  queuedAt: '2026-12-20T00:09:00.000Z',
  startedAt: '2026-12-20T00:09:00.000Z',
  completedAt: null
})

export const marketOpenGoldenSession = Object.freeze({
  brief: analysisSessionContext.asia,
  openInstant: '2026-12-20T00:00:00.000Z'
})

const TRADING_DAYS = [
  '2026-08-03', '2026-08-04', '2026-08-05', '2026-08-06', '2026-08-07',
  '2026-08-10', '2026-08-11', '2026-08-12', '2026-08-13', '2026-08-14',
  '2026-08-17', '2026-08-18', '2026-08-19', '2026-08-20', '2026-08-21',
  '2026-08-24', '2026-08-25', '2026-08-26', '2026-08-27', '2026-08-28'
]

function capital(): CapitalConditionsSnapshotResult {
  return {
    state: 'available',
    asOf: MARKET_OPEN_GOLDEN_AS_OF,
    conclusion: 'partial',
    coreStablecoins: {
      observedAt: MARKET_OPEN_GOLDEN_AS_OF,
      verifiedAt: MARKET_OPEN_GOLDEN_AS_OF,
      currentUsd: 100,
      change1dUsd: -10,
      change7dUsd: 5,
      change30dUsd: 20
    },
    etf: {
      state: 'available',
      schemaVersion: 1,
      sourceId: 'cryptoetf-etf-flows',
      windowEnd: MARKET_OPEN_GOLDEN_AS_OF,
      verifiedAt: MARKET_OPEN_GOLDEN_AS_OF,
      btc: {
        asset: 'BTC',
        rows: TRADING_DAYS.map(day => ({ tradingDate: day, netFlowUsd: 1_000_000, observedAt: `${day}T21:00:00.000Z` }))
      },
      eth: { asset: 'ETH', rows: [] }
    }
  }
}

function crossAssetSnapshotFor(range: '1h' | '24h' | '7d'): CrossAssetSnapshot {
  const lookback = range === '1h' ? 3 : range === '24h' ? 100 : 72
  const strideMs = range === '7d' ? 3_600_000 : 300_000
  const endMs = Date.parse(MARKET_OPEN_GOLDEN_AS_OF)
  const curve = (step: number) => Array.from({ length: lookback + 1 }, (_, index) => ({
    at: new Date(endMs - (lookback - index) * strideMs).toISOString(),
    returnPercent: index * step
  }))
  const metric = { state: 'available' as const, value: 2 }
  return {
    schemaVersion: 1,
    mode: 'historical' as const,
    servedAt: MARKET_OPEN_GOLDEN_AS_OF,
    asOf: MARKET_OPEN_GOLDEN_AS_OF,
    analysisEnd: MARKET_OPEN_GOLDEN_AS_OF,
    windowStart: MARKET_OPEN_GOLDEN_AS_OF,
    range,
    indexSource: 'real' as const,
    correlations: {
      indexBtc: { ...metric, sampleCount: lookback, expectedCount: lookback },
      indexEth: { ...metric, sampleCount: lookback, expectedCount: lookback }
    },
    relativeReturns: { btcMinusIndex: metric, ethMinusBtc: metric },
    historyCoverage: {
      btc: { count: lookback, expectedCount: lookback, complete: true },
      eth: { count: lookback, expectedCount: lookback, complete: true },
      index: { count: lookback, expectedCount: lookback, complete: true }
    },
    curves: { btc: curve(0.01), eth: curve(0.005), index: curve(0.002) },
    closedReturns: {
      btc: { '5m': metric, '15m': metric, '1h': metric, '4h': metric, '24h': metric, '7d': metric },
      eth: { '5m': metric, '15m': metric, '1h': metric, '4h': metric, '24h': metric, '7d': metric },
      index: { '5m': metric, '15m': metric, '1h': metric, '4h': metric, '24h': metric, '7d': metric }
    }
  }
}

const fundingResult = {
  state: 'available' as const,
  asOf: MARKET_OPEN_GOLDEN_AS_OF,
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
  asOf: MARKET_OPEN_GOLDEN_AS_OF,
  window: '24h' as const,
  btc: [{ observedAt: '2026-12-20T00:00:00.000Z', notionalUsd: 8_940_000_000 }],
  eth: [{ observedAt: '2026-12-20T00:00:00.000Z', notionalUsd: 2_460_000_000 }],
  change: { btc: { h1Pct: -0.4, h24Pct: -6.5 }, eth: { h1Pct: 0.2, h24Pct: 6.4 } },
  liquidationHintsState: 'available' as const,
  latestClosePrice: { btc: 95_100, eth: 3_250 }
}

const FEAR_GREED_CARD: FearGreedCardSection = {
  state: 'available', score: 29, bucket: 'fear', observedAt: '2026-12-19T00:00:00.000Z', latestDay: '2026-12-19',
  daysAgo: 1, stale: false, seriesStart: '2026-12-17',
  points: [
    { day: '2026-12-19', observedAt: '2026-12-19T00:00:00.000Z', score: 29, bucket: 'fear' },
    { day: '2026-12-18', observedAt: '2026-12-18T00:00:00.000Z', score: 28, bucket: 'fear' },
    { day: '2026-12-17', observedAt: '2026-12-17T00:00:00.000Z', score: 20, bucket: 'extreme-fear' }
  ]
}

const OPTION_SKEW_CARD: OptionSkewCardSection = {
  state: 'available',
  latest: {
    riskReversal: 105, observedAt: '2026-12-19T00:00:00.000Z', tenorDays: 30,
    putIv25: 60, callIv25: 55, expiries: ['2026-12-25', '2026-12-26']
  },
  direction: { kind: 'flat' },
  observedAt: '2026-12-19T00:00:00.000Z', latestDay: '2026-12-19', daysAgo: 1, stale: false, seriesStart: '2026-12-15',
  points: [
    { day: '2026-12-19', observedAt: '2026-12-19T00:00:00.000Z', riskReversal: 105 },
    { day: '2026-12-18', observedAt: '2026-12-18T00:00:00.000Z', riskReversal: 102 },
    { day: '2026-12-17', observedAt: '2026-12-17T00:00:00.000Z', riskReversal: 101 },
    { day: '2026-12-16', observedAt: '2026-12-16T00:00:00.000Z', riskReversal: 100 },
    { day: '2026-12-15', observedAt: '2026-12-15T00:00:00.000Z', riskReversal: 97 }
  ]
}

const calendarPage = {
  state: 'available',
  month: '2026-12',
  locale: 'zh',
  asOf: MARKET_OPEN_GOLDEN_AS_OF,
  events: [{
    eventKey: '11111111-2222-3333-4444-555555555555',
    observationKey: 'obs-1',
    eventNameKey: 'US.CPI.NSA.YOY',
    title: '美国核心CPI年率',
    countryCode: 'US',
    eventType: 'economic-indicator',
    importance: 'high',
    scheduledAt: '2026-12-20T13:30:00.000Z',
    consensus: { displayValue: '3.1' },
    providerPrevious: { displayValue: '3.0' },
    providerActual: { displayValue: '3.2' },
    source: 'Narwhal',
    sourceObservedAt: '2026-12-19T12:00:00.000Z',
    coverage: 'observed-unverified'
  }],
  sources: marketCalendarPublicPolicy.kinds.map(eventType => ({
    eventType, status: 'success' as const, sourceObservedAt: '2026-12-19T12:00:00.000Z'
  }))
} as unknown as MarketCalendarPage

export function marketOpenGoldenRuntime(): MarketOpenRuntimePorts {
  return {
    now: () => MARKET_OPEN_GOLDEN_AS_OF,
    readPorts: createCapabilityReadPortLookup([
      { capabilityId: 'market-watch', readPorts: {
        queryCrossAssetSnapshot: async ({ range }: Readonly<{ range: '1h' | '24h' | '7d' }>) => crossAssetSnapshotFor(range)
      } },
      { capabilityId: 'derivatives', readPorts: {
        funding: {
          queryFundingRateHistory: async () => fundingResult,
          queryOpenInterestHistory: async () => openInterestResult,
          hasFuturesCrowding: () => false
        }
      } },
      { capabilityId: 'funds-ledger', readPorts: {
        queryCapitalConditionsSnapshot: async () => capital()
      } },
      { capabilityId: 'sentiment', readPorts: {
        queryFearGreedSnapshot: async () => ({
          state: 'available', asOf: MARKET_OPEN_GOLDEN_AS_OF, score: 29, bucket: 'fear', observedAt: '2026-12-19T00:00:00.000Z'
        }),
        querySentimentOptionsCard: async () => ({
          asOf: MARKET_OPEN_GOLDEN_AS_OF,
          windowDays: 30,
          timeZone: 'UTC',
          fearGreed: FEAR_GREED_CARD,
          optionSkew: OPTION_SKEW_CARD,
          vix: { state: 'empty' },
          dvol: { state: 'not-connected' },
          price: { state: 'empty' }
        })
      } },
      { capabilityId: 'event-watch', readPorts: {
        queryMarketCalendarMonth: () => calendarPage
      } }
    ])
  }
}
