import { afterEach, describe, expect, it } from 'vitest'

import type { AnalysisRun } from '@platform/ai/analysis-run/contracts/analysisRun'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import { createCapabilityReadPortLookup } from '@platform/capability-registry/runtimePorts'
import { buildSessionOpenSnapshot, configureMarketOpenRuntime, type MarketOpenRuntimePorts } from './sessionOpenSnapshot'

/**
 * 盘口快照装配（能力 exemplar）：未配置运行时抛具名错误；配置后从五个读数能力公开读口取数，
 * 事实/缺口/证据引用齐备，哈希与平台 `buildAnalysisSnapshotHash` 一致，排序确定。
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
    id: 'mi-ar-1', schemaVersion: 1, analysisKind: 'market', moduleId: null, authorBotId: null,
    triggerEventKey: null, eventGroupId: 'mi-eg-1', snapshotId: 'mi-es-open-1', snapshotHash: 'hash-1',
    analysisPhase: 'initial', triggerKey: 'schedule.asia.open', idempotencyKey: 'idem', status: 'queued',
    attempt: 1, retryOfRunId: null, modelProviderId: null, modelId: null,
    policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1',
    promptVersion: '09-session-open@1', skillVersion: 'session-open-skill-v1', outputSchemaVersion: 3,
    jobRunId: null, traceId: null, failureCode: null, failureDetailCode: null, validationMode: null,
    queuedAt: AS_OF, startedAt: null, completedAt: null
  }
}

function runtime(): MarketOpenRuntimePorts {
  return {
    now: () => AS_OF,
    readPorts: createCapabilityReadPortLookup([
      { capabilityId: 'market-watch', readPorts: { queryCrossAssetSnapshot: async () => undefined } },
      { capabilityId: 'derivatives', readPorts: { funding: {
        queryFundingRateHistory: async () => ({ state: 'unavailable', failureCode: 'funding-rate-history-query-unavailable' }),
        queryOpenInterestHistory: async () => ({ state: 'unavailable', failureCode: 'open-interest-history-query-unavailable' }),
        hasFuturesCrowding: () => false
      } } },
      { capabilityId: 'funds-ledger', readPorts: { queryCapitalConditionsSnapshot: async () => ({
        state: 'available',
        asOf: AS_OF,
        conclusion: 'partial',
        coreStablecoins: { observedAt: AS_OF, verifiedAt: AS_OF, currentUsd: 100 },
        etf: {
          state: 'available',
          schemaVersion: 1,
          sourceId: 'cryptoetf-etf-flows',
          windowEnd: AS_OF,
          verifiedAt: AS_OF,
          btc: {
            asset: 'BTC',
            rows: TRADING_DAYS.map(day => ({ tradingDate: day, netFlowUsd: 1_000_000, observedAt: `${day}T21:00:00.000Z` }))
          },
          eth: { asset: 'ETH', rows: [] }
        }
      }) } },
      { capabilityId: 'sentiment', readPorts: {
        queryFearGreedSnapshot: async () => ({ state: 'unavailable', failureCode: 'fear-greed-query-unavailable' })
      } },
      { capabilityId: 'event-watch', readPorts: {
        queryMarketCalendarMonth: () => ({ state: 'unavailable', failureCode: 'query-unavailable' })
      } }
    ])
  }
}

afterEach(() => configureMarketOpenRuntime(undefined))

describe('buildSessionOpenSnapshot', () => {
  it('throws a named error when the read runtime is not configured', async () => {
    await expect(buildSessionOpenSnapshot({ run: run(), now: AS_OF, timeZone: 'Asia/Shanghai' }))
      .rejects.toThrow('analysis-read-runtime-unconfigured')
  })

  it('fails closed when a dependency read port is missing', async () => {
    configureMarketOpenRuntime({ now: () => AS_OF, readPorts: createCapabilityReadPortLookup([]) })
    await expect(buildSessionOpenSnapshot({ run: run(), now: AS_OF, timeZone: 'Asia/Shanghai' }))
      .rejects.toThrow('analysis-read-port-missing:market-watch')
  })

  it('assembles the session-open facts from the five public read ports and hashes them with the platform rule', async () => {
    configureMarketOpenRuntime(runtime())
    const snapshot = await buildSessionOpenSnapshot({ run: run(), now: AS_OF, timeZone: 'Asia/Shanghai' })
    expect(snapshot.id).toBe('mi-es-open-1')
    expect(snapshot.eventGroupId).toBe('mi-eg-1')
    expect(snapshot.asOf).toBe(AS_OF)
    expect(snapshot.policyVersion).toBe('cryptoMarketAnalysisTriggerPolicy.v1')

    // ETF：20 个完整交易日的日净流尾部 + 5d / 20d 累计，两条腿都只按完整窗口给。
    const etfFacts = snapshot.facts.filter(entry => entry.domain === 'capital')
    expect(etfFacts.filter(entry => entry.metric === 'etf-net-flow-usd')).toHaveLength(5)
    expect(etfFacts.filter(entry => entry.metric === 'etf-net-flow-5d-usd')).toHaveLength(1)
    expect(etfFacts.filter(entry => entry.metric === 'etf-net-flow-20d-usd')).toHaveLength(1)
    expect(etfFacts.find(entry => entry.metric === 'etf-net-flow-20d-usd')?.value).toBe(20_000_000)
    expect(etfFacts.every(entry => entry.evidenceRefId !== null)).toBe(true)

    // 读不到的四域进 missingDomains，并带具名缺口，不伪装成「确实没有」。
    expect(snapshot.missingDomains).toEqual(['macro', 'cross-asset', 'sentiment', 'funding'])
    expect(snapshot.caveats).toEqual(expect.arrayContaining(['query-unavailable', 'macro-calendar-unavailable']))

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
})
