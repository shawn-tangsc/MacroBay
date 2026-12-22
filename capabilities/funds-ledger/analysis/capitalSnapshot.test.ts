import { afterEach, describe, expect, it } from 'vitest'

import type { AnalysisRun } from '@platform/ai/analysis-run/contracts/analysisRun'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import type { CapitalConditionsSnapshotResult } from '../contracts/capitalConditionsQueryTypes'
import type { MarketDivergenceResult } from '@capabilities/market-watch/browser'

import {
  buildCapitalSnapshot,
  configureFundsLedgerRuntime,
  type CapitalSnapshotReadPorts,
  type FundsLedgerRuntimePorts
} from './capitalSnapshot'

/**
 * funds-ledger（capital）快照装配（§4.1.14 裁定 C）：
 * - 未配置运行时抛具名错误，不返回空快照；
 * - 配置后从本能力与 dependsOn（market-watch）公开读口取数，事实/缺口/证据/哈希与产品现快照同一套口径；
 * - golden 期望值取自产品侧同一组读数的投影输出（`marketAnalysisContextProjection` /
 *   `crossAssetFactProjection`），换读数或改字段必须同步改这里。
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
    id: 'mi-ar-capital-1', schemaVersion: 1, analysisKind: 'market', moduleId: 'capital', authorBotId: null,
    triggerEventKey: null, eventGroupId: 'mi-eg-1', snapshotId: 'mi-es-1', snapshotHash: 'hash-1',
    analysisPhase: 'initial', triggerKey: 'signal.capital.stablecoin-flow-7d', idempotencyKey: 'idem',
    status: 'queued', attempt: 1, retryOfRunId: null, modelProviderId: null, modelId: null, policyVersion: 'v1',
    promptVersion: 'capital-v1', skillVersion: 'funds-skill-v1', outputSchemaVersion: 3,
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

function runtime(overrides: Partial<CapitalSnapshotReadPorts> = {}): FundsLedgerRuntimePorts {
  const reads: CapitalSnapshotReadPorts = {
    queryCapitalConditionsSnapshot: async () => capital(),
    queryMarketDivergence: async () => divergence,
    queryCrossAssetSnapshot: async () => undefined,
    ...overrides
  }
  return {
    now: () => AS_OF,
    idFactory: () => 'mi-es-capital-1',
    readPorts: {
      get: <T = unknown>(id: string): T | undefined => {
        if (id === 'funds-ledger') return { queryCapitalConditionsSnapshot: reads.queryCapitalConditionsSnapshot } as T
        if (id === 'market-watch') return {
          queryMarketDivergence: reads.queryMarketDivergence,
          queryCrossAssetSnapshot: reads.queryCrossAssetSnapshot,
          ...(reads.getCrossAssetQueryFailure === undefined ? {} : { getCrossAssetQueryFailure: reads.getCrossAssetQueryFailure })
        } as T
        if (id === 'intelligence' && reads.querySourceHealth !== undefined) {
          return {
            getSourceHealth: async (input: Readonly<{ asOf: string }>) => {
              const health = await reads.querySourceHealth!(input)
              return {
                data: { sources: [] },
                evidenceRefs: health?.evidenceRefs ?? []
              }
            }
          } as T
        }
        return undefined
      }
    }
  }
}

afterEach(() => configureFundsLedgerRuntime(undefined))

describe('buildCapitalSnapshot', () => {
  it('throws a named error when the read runtime is not configured', async () => {
    await expect(buildCapitalSnapshot({ run: run(), now: AS_OF, timeZone: 'Asia/Shanghai' }))
      .rejects.toThrow('analysis-read-runtime-unconfigured')
  })

  it('golden: 资金与跨资产字段与产品现快照一致，哈希走平台口径', async () => {
    configureFundsLedgerRuntime(runtime())
    const snapshot = await buildCapitalSnapshot({ run: run(), now: AS_OF, timeZone: 'Asia/Shanghai' })

    expect(snapshot.id).toBe('mi-es-capital-1')
    expect(snapshot.eventGroupId).toBe('mi-eg-1')
    expect(snapshot.asOf).toBe(AS_OF)
    expect(snapshot.profileId).toBe('crypto-market-analysis-v1')
    expect(snapshot.policyVersion).toBe('cryptoMarketAnalysisTriggerPolicy.v1')

    const capitalFacts = snapshot.facts.filter(entry => entry.domain === 'capital')
    expect(capitalFacts.filter(entry => entry.subject === 'stablecoins').map(entry => [entry.metric, entry.value])).toEqual([
      ['change-1d-usd', -10], ['change-30d-usd', 20], ['change-7d-usd', 5], ['current-usd', 100]
    ])
    expect(capitalFacts.filter(entry => entry.metric === 'etf-net-flow-usd')).toHaveLength(5)
    expect(capitalFacts.filter(entry => entry.metric === 'etf-net-flow-5d-usd')).toHaveLength(1)
    expect(capitalFacts.filter(entry => entry.metric === 'etf-net-flow-20d-usd')).toHaveLength(1)
    expect(capitalFacts.find(entry => entry.metric === 'etf-net-flow-20d-usd')?.value).toBe(20_000_000)
    expect(capitalFacts.find(entry => entry.metric === 'divergence-flows-price')).toMatchObject({
      subject: 'divergence', value: 'bearish', sourceId: '0xrouter', observedAt: '2026-08-28T20:00:00.000Z'
    })
    expect(capitalFacts.every(entry => entry.evidenceRefId !== null)).toBe(true)

    // 资金面不读宏观/舆情/资金费率；跨资产本次没读到 → 具名缺口，不伪装成「确实没有」。
    expect(snapshot.missingDomains).toEqual(['macro', 'sentiment', 'funding', 'cross-asset'])
    expect(snapshot.caveats).toEqual(expect.arrayContaining(['not-comparable', 'source-health-unavailable']))

    // 排序确定、哈希与平台口径一致。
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

  it('按 manifest ipc 通道经统一 ports.ipc.register 自注册资金面快照 IPC', async () => {
    const handlers = new Map<string, (payload: unknown) => unknown>()
    const snapshot = {
      state: 'available' as const,
      asOf: AS_OF,
      etf: { state: 'unavailable' as const },
      coreStablecoins: {
        observedAt: AS_OF, verifiedAt: AS_OF, currentUsd: 100,
        change1dUsd: 1, change1dPercent: 0.1, change7dUsd: 2, change7dPercent: 0.2,
        change30dUsd: 3, change30dPercent: 0.3
      },
      conclusion: 'partial' as const
    }
    const base = runtime()
    configureFundsLedgerRuntime({
      ...base,
      readPorts: {
        get: <T = unknown>(id: string): T | undefined => (
          id === 'funds-ledger' ? { queryCapitalConditionsSnapshot: async () => snapshot } as T : base.readPorts.get(id)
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

    const handler = handlers.get('demo-product:intelligence.queryCapitalConditionsSnapshot')
    expect(handler).toBeTypeOf('function')
    await expect(handler?.({ asOf: AS_OF })).resolves.toEqual(snapshot)
  })
})
