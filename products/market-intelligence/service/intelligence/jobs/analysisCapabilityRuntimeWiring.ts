import { MARKET_ANALYSIS_CONTRACT_POLICY } from '@capabilities/briefing/browser'
import { configureDerivativesRuntime } from '@capabilities/derivatives'
import { configureFundsLedgerRuntime } from '@capabilities/funds-ledger'
import {
  configureIntelligenceRuntime,
  type AnalysisNewsSentimentQuery,
  type NewsSentimentRecord,
  type PersistedNewsItemReader
} from '@capabilities/intelligence'
import { configureMacroResearchRuntime } from '@capabilities/macro-research'
import { configureMarketOpenRuntime } from '@capabilities/market-open'
import { configureSentimentRuntime } from '@capabilities/sentiment'
import type { WebEvidenceLookup } from '@platform/ai/analysis-run/evidence/webEvidence'

import type { IntelligencePipeline } from '../application/intelligencePipeline'
import type { MarketIntelligencePublicQueryService } from '../public-query/publicQueryService'
import { safeSourceHealth, toSourceHealthFlag } from '../public-query/marketAnalysisContextSupport'
import type { MarketAnalysisRepository } from '../store/marketAnalysisRepository'
import { configureMarketWatchAnalysisRuntime } from './marketWatchRuntimeWiring'

/**
 * 已交 `buildSnapshot` 的能力运行时注入（§4.1.14 裁定 C）。
 *
 * 产品装配只在这里对每个能力调用一次其公开的 `configure<Capability>Runtime`；
 * 读服务来自已装配的 `publicQueryService` / pipeline / repository，能力包不 import 产品。
 */
export function configureAnalysisCapabilityRuntimes(input: Readonly<{
  now: () => string
  idFactory: () => string
  publicQueryService: MarketIntelligencePublicQueryService
  pipeline: IntelligencePipeline
  repository: MarketAnalysisRepository
  readItem?: PersistedNewsItemReader
  newsSentimentQuery?: AnalysisNewsSentimentQuery
  latestNewsSentiment?: (itemId: string, asOf: string) => NewsSentimentRecord | undefined
  latestNewsSentimentByStoryKey?: (storyKey: string, asOf: string) => Readonly<{ itemId: string }> | undefined
  webEvidence?: Readonly<{
    lookup: WebEvidenceLookup
    now: () => string
    timeoutMs?: number
  }>
}>): void {
  const common = {
    now: input.now,
    idFactory: input.idFactory,
    schemaVersion: MARKET_ANALYSIS_CONTRACT_POLICY.schemaVersion,
    policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
  } as const
  const query = input.publicQueryService
  const querySourceHealth = async (health: Readonly<{ asOf: string }>) => {
    const result = await safeSourceHealth(query, health.asOf)
    if (result === undefined) return undefined
    return {
      sourceHealth: result.data.sources.map(source => toSourceHealthFlag(source, health.asOf)),
      evidenceRefs: result.evidenceRefs.map(ref => ({
        evidenceRefId: ref.evidenceRefId,
        sourceId: ref.sourceId,
        sourceLabel: ref.sourceId,
        itemId: ref.itemId ?? null,
        occurredAt: ref.occurredAt ?? null,
        publishedAt: ref.publishedAt ?? null,
        detectedAt: ref.detectedAt ?? null,
        computedAt: ref.computedAt ?? null,
        visibleAt: ref.visibleAt,
        excerptHash: ref.excerptHash ?? '',
        ...(ref.sourceUrl ? { sourceUrl: ref.sourceUrl } : {})
      }))
    }
  }

  configureMarketWatchAnalysisRuntime({ now: input.now, idFactory: input.idFactory, publicQueryService: query })

  configureMarketOpenRuntime({
    ...common,
    reads: {
      queryCrossAssetSnapshot: queryInput => query.queryCrossAssetSnapshot(queryInput),
      funding: query,
      queryCapitalConditionsSnapshot: queryInput => query.queryCapitalConditionsSnapshot(queryInput),
      sentiment: query,
      queryMarketCalendarMonth: queryInput => query.queryMarketCalendarMonth(queryInput)
    }
  })

  configureSentimentRuntime({
    ...common,
    reads: {
      queryFearGreedSnapshot: queryInput => query.queryFearGreedSnapshot(queryInput),
      querySentimentOptionsCard: queryInput => query.querySentimentOptionsCard(queryInput),
      queryCrossAssetSnapshot: queryInput => query.queryCrossAssetSnapshot(queryInput),
      queryMarketDivergence: queryInput => query.queryMarketDivergence(queryInput),
      funding: query,
      queryCapitalConditionsSnapshot: queryInput => query.queryCapitalConditionsSnapshot(queryInput),
      querySourceHealth
    }
  })

  configureFundsLedgerRuntime({
    ...common,
    reads: {
      queryCapitalConditionsSnapshot: queryInput => query.queryCapitalConditionsSnapshot(queryInput),
      queryMarketDivergence: queryInput => query.queryMarketDivergence(queryInput),
      queryCrossAssetSnapshot: queryInput => query.queryCrossAssetSnapshot(queryInput),
      ...(query.getCrossAssetQueryFailure === undefined ? {} : { getCrossAssetQueryFailure: () => query.getCrossAssetQueryFailure?.() ?? null }),
      querySourceHealth
    }
  })

  configureDerivativesRuntime({
    ...common,
    reads: {
      queryMarketCalendarMonth: queryInput => query.queryMarketCalendarMonth(queryInput),
      queryCapitalConditionsSnapshot: queryInput => query.queryCapitalConditionsSnapshot(queryInput),
      queryMarketDivergence: queryInput => query.queryMarketDivergence(queryInput),
      queryCrossAssetSnapshot: queryInput => query.queryCrossAssetSnapshot(queryInput),
      ...(query.getCrossAssetQueryFailure === undefined ? {} : { getCrossAssetQueryFailure: () => query.getCrossAssetQueryFailure?.() ?? null }),
      funding: query,
      querySourceHealth
    }
  })

  configureIntelligenceRuntime({
    ...common,
    reads: {
      listItems: () => input.pipeline.listItems(),
      ...(input.readItem === undefined ? {} : { readItem: input.readItem }),
      listRevisions: () => input.pipeline.listRevisions().map(revision => ({
        itemId: revision.itemId, detectedAt: revision.detectedAt
      })),
      latestNewsSentiment: (itemId, asOf) => input.latestNewsSentiment?.(itemId, asOf),
      ...(input.newsSentimentQuery === undefined ? {} : { queryNewsSentiment: input.newsSentimentQuery }),
      evidence: query,
      repository: {
        getEventGroup: eventGroupId => input.repository.getEventGroup(eventGroupId),
        listRuns: () => input.repository.listRuns(),
        listSnapshots: eventGroupId => input.repository.listSnapshots(eventGroupId),
        ...(input.latestNewsSentimentByStoryKey === undefined ? {} : { latestNewsSentimentByStoryKey: input.latestNewsSentimentByStoryKey })
      },
      queryCrossAssetSnapshot: queryInput => query.queryCrossAssetSnapshot(queryInput),
      ...(query.getCrossAssetQueryFailure === undefined ? {} : { getCrossAssetQueryFailure: () => query.getCrossAssetQueryFailure?.() ?? null }),
      funding: query,
      queryCapitalConditionsSnapshot: queryInput => query.queryCapitalConditionsSnapshot(queryInput),
      queryMarketDivergence: queryInput => query.queryMarketDivergence(queryInput),
      sentiment: query,
      queryMarketCalendarMonth: queryInput => query.queryMarketCalendarMonth(queryInput),
      getSourceHealth: queryInput => query.getSourceHealth(queryInput),
      ...(input.webEvidence === undefined ? {} : { webEvidence: input.webEvidence })
    }
  })

  configureMacroResearchRuntime({
    ...common,
    reads: {
      queryMarketCalendarMonth: queryInput => query.queryMarketCalendarMonth(queryInput),
      queryMacroMarketSnapshot: () => query.queryMacroMarketSnapshot(),
      queryMacroRatesSnapshot: () => query.queryMacroRatesSnapshot(),
      queryPolicyPath: queryInput => query.queryPolicyPath(queryInput),
      queryCrossAssetSnapshot: queryInput => query.queryCrossAssetSnapshot(queryInput),
      ...(query.getCrossAssetQueryFailure === undefined ? {} : { getCrossAssetQueryFailure: () => query.getCrossAssetQueryFailure?.() ?? null }),
      queryMarketDivergence: queryInput => query.queryMarketDivergence(queryInput),
      queryCapitalConditionsSnapshot: queryInput => query.queryCapitalConditionsSnapshot(queryInput),
      sentiment: query,
      funding: query,
      getSourceHealth: queryInput => query.getSourceHealth(queryInput),
      repository: {
        getEventGroup: eventGroupId => input.repository.getEventGroup(eventGroupId),
        listRuns: () => input.repository.listRuns(),
        listSnapshots: eventGroupId => input.repository.listSnapshots(eventGroupId)
      },
      evidence: query,
      ...(input.newsSentimentQuery === undefined ? {} : { queryNewsSentiment: input.newsSentimentQuery }),
      listItems: () => input.pipeline.listItems(),
      ...(input.readItem === undefined ? {} : { readItem: input.readItem }),
      listRevisions: () => input.pipeline.listRevisions().map(revision => ({
        itemId: revision.itemId, detectedAt: revision.detectedAt
      })),
      latestNewsSentiment: (itemId, asOf) => input.latestNewsSentiment?.(itemId, asOf),
      ...(input.webEvidence === undefined ? {} : { webEvidence: input.webEvidence })
    }
  })
}
