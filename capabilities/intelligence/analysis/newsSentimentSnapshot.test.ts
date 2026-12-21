import { readFileSync } from 'node:fs'

import { afterEach, describe, expect, it } from 'vitest'

import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import { assembleAnalysisCapabilityHooks, createAnalysisHookRegistry } from '@platform/ai/analysis-run/run/hookRegistry'
import { mergeDomainObservation, observation } from '@capabilities/shared-contracts'

import { intelligenceAnalysisHookContributions } from './hooks'

import {
  buildNewsSentimentSnapshot,
  configureIntelligenceRuntime,
  configureIntelligenceServicePorts,
  intelligenceRuntimeConfigured,
  type IntelligenceRuntimePorts,
  type IntelligenceServicePorts
} from './newsSentimentSnapshot'

/**
 * 新闻档 `buildSnapshot`（§4.1.14 裁定 C）。
 *
 * golden 快照由产品同一输入下的 `prepareMarketAnalysisSnapshot` + `createEvidenceSnapshotService.freeze`
 * 生成（2026-12-20 对拍一致，`change` 归平台冻结算）；本用例把那份快照逐字段钉住：
 * 触发项事实、窗口舆情、事件证据、五域读数、缺口、证据引用排序与哈希。
 */

const asOf = '2026-11-16T09:00:00.000Z'

const item1 = {
  itemId: 'item-1', primaryRawRecordId: 'raw-1', canonicalDedupeKey: 'dedupe-1',
  sourceId: 'coindesk-rss', eventType: 'news',
  title: 'Bitcoin ETF outflows accelerate',
  summary: '现货 ETF 净流出加速，风险偏好走弱。',
  url: 'https://www.coindesk.com/news/etf-outflows',
  sourceCategory: 'news', sourceTrust: 'high',
  publishedAt: '2026-11-16T08:50:00.000Z', detectedAt: '2026-11-16T08:51:00.000Z',
  severityHint: 'warning' as const, timelineStatus: 'evaluated' as const, normalizerVersion: 'v1'
}
const item2 = {
  ...item1, itemId: 'item-2', canonicalDedupeKey: 'dedupe-2',
  title: 'Exchange outage drags altcoin liquidity',
  summary: '交易所故障拉低山寨币流动性。',
  publishedAt: '2026-11-16T08:40:00.000Z', detectedAt: '2026-11-16T08:41:00.000Z'
}
const items = [item1, item2]

const verdict1 = {
  itemId: 'item-1', sourceId: 'coindesk-rss', publishedAt: item1.publishedAt,
  scoredAt: '2026-11-16T08:55:00.000Z', polarity: 'bearish' as const, strength: 3, confidence: 80,
  symbols: ['BTC'] as const, reasonCode: 'etf-outflow', evidenceQuote: 'ETF outflows accelerate',
  engine: 'model' as const, caveats: []
}
const verdict2 = {
  itemId: 'item-2', sourceId: 'coindesk-rss', publishedAt: item2.publishedAt,
  scoredAt: '2026-11-16T08:45:00.000Z', polarity: 'bearish' as const, strength: 4, confidence: 70,
  symbols: ['BTC'] as const, reasonCode: 'exchange-outage', evidenceQuote: 'liquidity hit',
  engine: 'model' as const, caveats: []
}

const group = { id: 'mi-eg-1', eventRefs: ['item-1'], groupType: 'sentiment' as const }

const tradingDays = ['2026-08-24', '2026-08-25', '2026-08-26', '2026-08-27', '2026-08-28']

const capital = {
  state: 'available' as const,
  asOf,
  conclusion: 'partial' as const,
  coreStablecoins: {
    observedAt: asOf, verifiedAt: asOf, currentUsd: 100_000_000,
    change1dUsd: 1_000_000, change7dUsd: 3_000_000
  },
  etf: {
    state: 'available' as const, schemaVersion: 1 as const, sourceId: 'cryptoetf-etf-flows' as const,
    windowEnd: asOf, verifiedAt: asOf,
    btc: { asset: 'BTC' as const, rows: tradingDays.map((day, index) => ({ tradingDate: day, netFlowUsd: -1_000_000 - index * 10_000, observedAt: `${day}T21:00:00.000Z` })) },
    eth: { asset: 'ETH' as const, rows: [] }
  }
}

const getEvidenceExcerpt = async (input: { itemId: string; asOf: string }) => {
  const found = items.find(item => item.itemId === input.itemId)
  const ref = {
    evidenceRefId: `news:${input.itemId}`, itemId: input.itemId, sourceId: 'coindesk-rss',
    excerptHash: `hash-${input.itemId}`,
    visibleAt: found?.detectedAt ?? asOf, publishedAt: found?.publishedAt ?? asOf,
    detectedAt: found?.detectedAt ?? asOf, occurredAt: found?.publishedAt ?? asOf,
    computedAt: null
  }
  return {
    evidenceRefs: [ref],
    data: { evidenceRef: { evidenceRefId: ref.evidenceRefId }, title: found?.title ?? '', excerpt: found?.summary ?? '', sourceUrl: found?.url }
  }
}

const view = () => ({
  state: 'available' as const, asOf, generatedAt: asOf, window: '1h' as const, caveats: [],
  items: [
    {
      itemId: 'item-1', title: item1.title, displayTitle: '比特币 ETF 资金外流加速', sourceId: 'coindesk-rss',
      sourceName: 'CoinDesk RSS', url: item1.url, publishedAt: item1.publishedAt, scoredAt: verdict1.scoredAt,
      polarity: 'bearish' as const, strength: 3, confidence: 80, symbols: ['BTC'] as const,
      reasonCode: 'etf-outflow', evidenceQuote: 'ETF outflows accelerate'
    },
    {
      itemId: 'item-2', title: item2.title, sourceId: 'coindesk-rss', sourceName: 'CoinDesk RSS',
      url: item2.url, publishedAt: item2.publishedAt, scoredAt: verdict2.scoredAt,
      polarity: 'bearish' as const, strength: 4, confidence: 70, symbols: ['BTC'] as const,
      reasonCode: 'exchange-outage', evidenceQuote: 'liquidity hit'
    }
  ]
})

const previousRun = { status: 'succeeded' as const, startedAt: '2026-11-16T05:55:00.000Z', queuedAt: '2026-11-16T05:50:00.000Z', completedAt: '2026-11-16T06:00:00.000Z' }

const reader = {
  read: (itemId: string) => {
    const found = items.find(item => item.itemId === itemId)
    return found ? { state: 'found' as const, item: found } : { state: 'not-found' as const }
  },
  invalidate: () => undefined,
  indexedCount: () => items.length
}

type RuntimeOverrides = Readonly<{
  eventGroup?: { id: string; eventRefs: readonly string[]; groupType: 'sentiment' } | undefined
  latestNewsSentiment?: (itemId: string, at: string) => unknown
}>

type SnapshotRuntimeFixture = Readonly<{ ports: IntelligenceRuntimePorts; service: IntelligenceServicePorts }>

function runtime(overrides: RuntimeOverrides = {}): SnapshotRuntimeFixture {
  const eventGroup = 'eventGroup' in overrides ? overrides.eventGroup : group
  const latest = (overrides.latestNewsSentiment ?? ((itemId: string) => itemId === 'item-1' ? verdict1 : itemId === 'item-2' ? verdict2 : undefined)) as NonNullable<IntelligenceServicePorts['ownData']>['latestNewsSentiment']
  return {
    ports: {
      productId: 'market-intelligence',
      now: () => asOf,
      readPorts: Object.freeze({
        get: <T = unknown>(capabilityId: string): T | undefined => {
          if (capabilityId === 'market-watch') {
            return { queryCrossAssetSnapshot: async () => undefined, getCrossAssetQueryFailure: () => null } as T
          }
          if (capabilityId === 'derivatives') {
            return {
              funding: {
                queryFundingRateHistory: async () => ({ state: 'unavailable', failureCode: 'funding-rate-history-query-unavailable' }),
                queryOpenInterestHistory: async () => ({ state: 'unavailable', failureCode: 'open-interest-history-query-unavailable' }),
                hasFuturesCrowding: () => false
              }
            } as T
          }
          if (capabilityId === 'funds-ledger') {
            return { queryCapitalConditionsSnapshot: async () => capital as never } as T
          }
          if (capabilityId === 'sentiment') {
            return {
              queryFearGreedSnapshot: async () => ({ state: 'available', asOf, score: 45, bucket: 'fear', observedAt: '2026-11-16T08:30:00.000Z' })
            } as T
          }
          if (capabilityId === 'event-watch') {
            return { queryMarketCalendarMonth: () => ({ state: 'unavailable', failureCode: 'query-unavailable' }) } as T
          }
          return undefined
        }
      })
    },
    service: {
      idFactory: () => 'mi-es-1',
      schemaVersion: 3,
      policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1',
      ownData: {
        listItems: () => items,
        readItem: reader,
        listRevisions: () => [],
        latestNewsSentiment: latest,
        queryNewsSentiment: { query: async () => view() } as never,
        evidence: { getEvidenceExcerpt: getEvidenceExcerpt as never },
        repository: {
          getEventGroup: () => eventGroup,
          listRuns: () => [previousRun],
          listSnapshots: () => [],
          triggeredItemIdOf: () => 'item-1'
        }
      },
      macroDomain: ({ caveats, observations }) => {
        caveats.add('query-unavailable')
        observations.macro = mergeDomainObservation(observations.macro, observation('unavailable', 'unavailable', 0, 0, ['query-unavailable']))
      }
    }
  }
}

function configureRuntime(overrides: RuntimeOverrides = {}): void {
  const fixture = runtime(overrides)
  configureIntelligenceServicePorts(fixture.service)
  configureIntelligenceRuntime(fixture.ports)
}

function clearRuntime(): void {
  configureIntelligenceRuntime(undefined)
  configureIntelligenceServicePorts(undefined)
}

const runContext = (): Parameters<typeof buildNewsSentimentSnapshot>[0] => ({
  run: {
    id: 'run-1', analysisKind: 'news', moduleId: 'news-sentiment', triggerKey: 'news.manual',
    eventGroupId: group.id
  } as never,
  now: asOf,
  timeZone: 'UTC'
})

const golden = JSON.parse(readFileSync(new URL('./__fixtures__/golden/snapshot.golden.json', import.meta.url), 'utf8')) as Record<string, unknown>

afterEach(clearRuntime)

describe('buildNewsSentimentSnapshot（§4.1.14 C）', () => {
  it('未配置运行时抛具名错误 analysis-read-runtime-unconfigured', async () => {
    clearRuntime()
    expect(intelligenceRuntimeConfigured()).toBe(false)
    await expect(buildNewsSentimentSnapshot(runContext())).rejects.toThrow('analysis-read-runtime-unconfigured')
    configureRuntime()
    expect(intelligenceRuntimeConfigured()).toBe(true)
  })

  it('golden 对拍：与产品同输入下冻结出的新闻快照逐字段相等', async () => {
    configureRuntime()
    const snapshot = await buildNewsSentimentSnapshot(runContext())

    expect(snapshot).toEqual(golden)
    expect(snapshot.facts.find(fact => fact.factId === 'triggered-news:item-1')).toMatchObject({
      metric: 'news-sentiment', domain: 'sentiment', evidenceRefId: 'news:item-1'
    })
    expect(snapshot.facts.some(fact => fact.metric === 'news-sentiment' && fact.evidenceRefId === 'news:item-2')).toBe(true)
    expect(snapshot.trigger).toEqual({
      source: 'intelligence-item', itemId: 'item-1',
      factId: 'triggered-news:item-1', evidenceRefId: 'news:item-1'
    })

    // 排序与哈希口径：事实按域+factId、引用按 id、缺口按字典序；触发指针不进哈希。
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

  it('经 AnalysisHookRegistry 解析的 hooks.buildSnapshot 与 golden 快照逐字段相等（S2 独立对拍）', async () => {
    configureRuntime()
    const registry = createAnalysisHookRegistry()
    for (const hook of assembleAnalysisCapabilityHooks(intelligenceAnalysisHookContributions)) registry.register(hook)
    const resolved = registry.resolve({
      triggerKey: 'news.manual',
      analysisKind: 'news',
      moduleId: 'news-sentiment'
    })
    expect(resolved?.hooks.capabilityId).toBe('intelligence')
    const snapshot = await resolved!.hooks.buildSnapshot(runContext())
    expect(snapshot).toEqual(golden)
    expect(snapshot.id).toBe(String(golden.id))
    expect(snapshot.snapshotHash).toBe(String(golden.snapshotHash))
  })

  it('事件组不存在按 analysis-event-group-not-found 失败，不产出空快照', async () => {
    configureRuntime({ eventGroup: undefined })
    await expect(buildNewsSentimentSnapshot(runContext())).rejects.toThrow('analysis-event-group-not-found')
  })

  it('触发条目的判定读不到时 fail-closed，错误带具名原因 verdict-missing', async () => {
    configureRuntime({ latestNewsSentiment: () => undefined })
    await expect(buildNewsSentimentSnapshot(runContext()))
      .rejects.toThrow('analysis-missing-evidence:news-trigger-evidence-missing:verdict-missing')
  })
})
