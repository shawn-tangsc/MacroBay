import { afterEach, describe, expect, it } from 'vitest'

import type { AnalysisRun } from '@platform/ai/analysis-run/contracts/analysisRun'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import type { CapitalConditionsSnapshotResult } from '@capabilities/funds-ledger'

import {
  buildFearGreedSnapshot,
  configureSentimentRuntime,
  type SentimentRuntimePorts
} from './fearGreedSnapshot'
import type { FearGreedCardSection, OptionSkewCardSection } from '../contracts'

/**
 * 寅虎（fear-greed）快照装配（§4.1.14 裁定 C）：
 * - 未配置运行时抛具名错误，不返回空快照；
 * - 配置后从本能力与依赖能力公开读口取数，事实/缺口/证据/哈希与产品现快照同一套口径；
 * - 下面的 golden 期望值取自产品侧同一组读数的投影输出（`sentimentFactProjection` /
 *   `marketAnalysisContextProjection`），换读数或改字段必须同步改这里。
 */

const AS_OF = '2026-11-28T06:00:00.000Z'
const DAY = '2026-11-27'
const dayInstant = (day: string) => `${day}T00:00:00.000Z`
const TRADING_DAYS = [
  '2026-08-03', '2026-08-04', '2026-08-05', '2026-08-06', '2026-08-07',
  '2026-08-10', '2026-08-11', '2026-08-12', '2026-08-13', '2026-08-14',
  '2026-08-17', '2026-08-18', '2026-08-19', '2026-08-20', '2026-08-21',
  '2026-08-24', '2026-08-25', '2026-08-26', '2026-08-27', '2026-08-28'
]

function run(): AnalysisRun {
  return {
    id: 'mi-ar-fear-greed-1', schemaVersion: 1, analysisKind: 'market', moduleId: 'fear-greed', authorBotId: null,
    triggerEventKey: null, eventGroupId: 'mi-eg-1', snapshotId: 'mi-es-1', snapshotHash: 'hash-1',
    analysisPhase: 'initial', triggerKey: 'signal.fear-greed.fear-greed-index-move', idempotencyKey: 'idem',
    status: 'queued', attempt: 1, retryOfRunId: null, modelProviderId: null, modelId: null, policyVersion: 'v1',
    promptVersion: '03-fear-greed@1', skillVersion: 'fear-greed-skill-v1', outputSchemaVersion: 3,
    jobRunId: null, traceId: null, failureCode: null, failureDetailCode: null, validationMode: null,
    queuedAt: AS_OF, startedAt: null, completedAt: null
  }
}

const FEAR_GREED_CARD: FearGreedCardSection = {
  state: 'available', score: 29, bucket: 'fear', observedAt: dayInstant(DAY), latestDay: DAY,
  daysAgo: 1, stale: false, seriesStart: '2026-11-25',
  points: [
    { day: DAY, observedAt: dayInstant(DAY), score: 29, bucket: 'fear' },
    { day: '2026-11-26', observedAt: dayInstant('2026-11-26'), score: 28, bucket: 'fear' },
    { day: '2026-11-25', observedAt: dayInstant('2026-11-25'), score: 20, bucket: 'extreme-fear' }
  ]
}

const OPTION_SKEW_CARD: OptionSkewCardSection = {
  state: 'available',
  latest: { riskReversal: 105, observedAt: dayInstant(DAY), tenorDays: 30, putIv25: 60, callIv25: 55, expiries: ['2026-12-25', '2026-12-26'] },
  direction: { kind: 'flat' },
  observedAt: dayInstant(DAY), latestDay: DAY, daysAgo: 1, stale: false, seriesStart: '2026-11-23',
  points: [
    { day: DAY, observedAt: dayInstant(DAY), riskReversal: 105 },
    { day: '2026-11-26', observedAt: dayInstant('2026-11-26'), riskReversal: 102 },
    { day: '2026-11-25', observedAt: dayInstant('2026-11-25'), riskReversal: 101 },
    { day: '2026-11-24', observedAt: dayInstant('2026-11-24'), riskReversal: 100 },
    { day: '2026-11-23', observedAt: dayInstant('2026-11-23'), riskReversal: 97 }
  ]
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

function runtime(derivativesPort: unknown = undefined): SentimentRuntimePorts {
  const queryFearGreedSnapshot = async () => ({
    state: 'available' as const, asOf: AS_OF, score: 29, bucket: 'fear' as const, observedAt: dayInstant(DAY)
  })
  const querySentimentOptionsCard = async () => ({
    asOf: AS_OF, windowDays: 30, timeZone: 'UTC', fearGreed: FEAR_GREED_CARD, optionSkew: OPTION_SKEW_CARD
  } as never)
  const queryCrossAssetSnapshot = async () => undefined
  const funding = {
    queryFundingRateHistory: async () => ({ state: 'unavailable' as const, failureCode: 'funding-rate-history-query-unavailable' as const }),
    queryOpenInterestHistory: async () => ({ state: 'unavailable' as const, failureCode: 'open-interest-history-query-unavailable' as const }),
    hasFuturesCrowding: () => false
  }
  const queryCapitalConditionsSnapshot = async () => capital()
  return {
    now: () => AS_OF,
    idFactory: () => 'mi-es-fg-1',
    readPorts: {
      get: <T = unknown>(id: string): T | undefined => {
        if (id === 'sentiment') return { queryFearGreedSnapshot, querySentimentOptionsCard } as T
        if (id === 'market-watch') return { queryCrossAssetSnapshot } as T
        if (id === 'derivatives') return (derivativesPort ?? { funding }) as T
        if (id === 'funds-ledger') return { queryCapitalConditionsSnapshot } as T
        return undefined
      }
    }
  }
}

afterEach(() => configureSentimentRuntime(undefined))

describe('buildFearGreedSnapshot', () => {
  it('throws a named error when the read runtime is not configured', async () => {
    await expect(buildFearGreedSnapshot({ run: run(), now: AS_OF, timeZone: 'Asia/Shanghai' }))
      .rejects.toThrow('analysis-read-runtime-unconfigured')
  })

  it('golden: 情绪与资本两条腿的字段与产品现快照一致，哈希走平台口径', async () => {
    configureSentimentRuntime(runtime())
    const snapshot = await buildFearGreedSnapshot({ run: run(), now: AS_OF, timeZone: 'Asia/Shanghai' })

    expect(snapshot.id).toBe('mi-es-fg-1')
    expect(snapshot.eventGroupId).toBe('mi-eg-1')
    expect(snapshot.asOf).toBe(AS_OF)
    expect(snapshot.profileId).toBe('crypto-market-analysis-v1')
    expect(snapshot.policyVersion).toBe('cryptoMarketAnalysisTriggerPolicy.v1')

    const sentiment = snapshot.facts.filter(entry => entry.domain === 'sentiment')
    expect(sentiment.map(entry => [entry.metric, entry.value, entry.unit])).toEqual([
      ['fear-greed-band', 'fear', null],
      ['fear-greed-band-streak-days', 2, null],
      ['fear-greed-change-points', 1, 'points'],
      ['fear-greed-index', 29, 'score'],
      ['fear-greed-previous-band', 'fear', null],
      ['option-skew-change-5d-points', 8, 'points'],
      ['option-skew-coverage-days', 5, null],
      ['option-skew-risk-reversal-points', 105, 'points']
    ])
    expect(sentiment.find(entry => entry.metric === 'fear-greed-index')).toMatchObject({
      domain: 'sentiment', subject: 'market', sourceId: 'alternative-fear-greed',
      observedAt: dayInstant(DAY), asOf: AS_OF, comparability: 'comparable'
    })
    expect(sentiment.find(entry => entry.metric === 'option-skew-risk-reversal-points')).toMatchObject({
      subject: 'market', sourceId: 'deribit-options', observedAt: dayInstant(DAY)
    })

    const capitalFacts = snapshot.facts.filter(entry => entry.domain === 'capital')
    expect(capitalFacts.filter(entry => entry.metric === 'etf-net-flow-usd')).toHaveLength(5)
    expect(capitalFacts.filter(entry => entry.metric === 'etf-net-flow-5d-usd')).toHaveLength(1)
    expect(capitalFacts.filter(entry => entry.metric === 'etf-net-flow-20d-usd')).toHaveLength(1)
    expect(capitalFacts.find(entry => entry.metric === 'etf-net-flow-20d-usd')?.value).toBe(20_000_000)
    expect(capitalFacts.filter(entry => entry.subject === 'stablecoins').map(entry => [entry.metric, entry.value])).toEqual([
      ['change-1d-usd', -10], ['change-30d-usd', 20], ['change-7d-usd', 5], ['current-usd', 100]
    ])
    expect(capitalFacts.every(entry => entry.evidenceRefId !== null)).toBe(true)

    // 本档不读宏观与舆情；跨资产/资金费率本次没读到 → 具名缺口，不伪装成「确实没有」。
    expect(snapshot.missingDomains).toEqual(['cross-asset', 'funding', 'macro'])
    expect(snapshot.caveats).toEqual(expect.arrayContaining([
      'query-unavailable', 'option-skew-coverage-short', 'cross-asset-read-failed', 'source-health-unavailable'
    ]))
    expect(snapshot.evidenceRefs.every(ref => ref.evidenceRefId.startsWith('query:'))).toBe(true)

    // 排序确定、哈希与平台口径一致。
    expect([...snapshot.facts]).toEqual([...snapshot.facts].sort((a, b) => a.domain.localeCompare(b.domain) || a.factId.localeCompare(b.factId)))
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

  it('reads derivatives funding through the nested { funding } read-port object', async () => {
    configureSentimentRuntime(runtime({
      funding: {
        queryFundingRateHistory: async () => ({
          state: 'available' as const,
          asOf: AS_OF,
          btc: [{ observedAt: '2026-11-28T00:00:00.000Z', ratePercent: 0.0125 }],
          eth: []
        }),
        queryOpenInterestHistory: async () => ({
          state: 'unavailable' as const,
          failureCode: 'open-interest-history-query-unavailable' as const
        }),
        hasFuturesCrowding: () => false
      }
    }))
    const snapshot = await buildFearGreedSnapshot({ run: run(), now: AS_OF, timeZone: 'Asia/Shanghai' })

    expect(snapshot.missingDomains).not.toContain('funding')
    expect(snapshot.facts.filter(entry => entry.domain === 'funding')).toEqual(expect.arrayContaining([
      expect.objectContaining({
        domain: 'funding', subject: 'BTC', metric: 'funding-rate-percent', value: 0.0125, unit: 'percent'
      })
    ]))
  })

  it('按 manifest ipc 通道经统一 ports.ipc.register 自注册两条情绪查询 IPC', async () => {
    const handlers = new Map<string, (payload: unknown) => unknown>()
    const base = runtime()
    configureSentimentRuntime({
      ...base,
      readPorts: {
        get: <T = unknown>(id: string): T | undefined => (
          id === 'sentiment'
            ? {
                queryFearGreedSnapshot: async () => ({ state: 'empty' as const, asOf: AS_OF }),
                querySentimentOptionsCard: async () => ({}) as never
              } as T
            : base.readPorts.get(id)
        )
      },
      productId: 'demo-product',
      ipc: {
        register: (productId, method, handler) => {
          handlers.set(`${productId}:${method}`, handler as (payload: unknown) => unknown)
        },
        emit: () => undefined
      }
    })

    expect(handlers.get('demo-product:intelligence.queryFearGreedSnapshot')).toBeTypeOf('function')
    expect(handlers.get('demo-product:intelligence.querySentimentOptionsCard')).toBeTypeOf('function')
    await expect(handlers.get('demo-product:intelligence.queryFearGreedSnapshot')?.({ asOf: AS_OF }))
      .resolves.toEqual({ state: 'empty', asOf: AS_OF })
  })
})
