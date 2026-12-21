import {
  MARKET_ANALYSIS_CONTRACT_POLICY,
  type AgentEvidenceRef,
  type AgentFact,
  type AnalysisDomain
} from '@capabilities/briefing/browser'
import { MARKET_ANALYSIS_CONTEXT_CAVEATS } from '@capabilities/briefing/browser'
import { configureDerivativesRuntime } from '@capabilities/derivatives'
import { configureEventWatchRuntime } from '@capabilities/event-watch'
import { configureFundsLedgerRuntime, fundsLedgerReadPorts } from '@capabilities/funds-ledger'
import { projectCapital } from '@capabilities/funds-ledger'
import {
  configureIntelligenceRuntime,
  configureIntelligenceServicePorts,
  type AnalysisNewsSentimentQuery,
  type NewsSentimentRecord,
  type PersistedNewsItemReader
} from '@capabilities/intelligence'
import { configureMacroResearchRuntime } from '@capabilities/macro-research'
import { configureMarketOpenRuntime } from '@capabilities/market-open'
import {
  crossAssetAnalysisRanges,
  crossAssetCaveatsOf,
  projectCrossAsset,
  readCrossAssetSnapshots,
  writeCrossAssetDiagnostic
} from '@capabilities/market-watch'
import { configureSentimentRuntime, projectSentiment, readSentimentLegs, sentimentReadPorts } from '@capabilities/sentiment'
import { projectFundingDomain } from '@capabilities/derivatives'
import { fact, observation, safeProject, safeQuery, type MarketAnalysisDomainObservation } from '@capabilities/shared-contracts'
import type { WebEvidenceLookup } from '@platform/ai/analysis-run/evidence/webEvidence'

import type { IntelligencePipeline } from '@capabilities/data-sources'
import type { MarketIntelligencePublicQueryService } from '../public-query/publicQueryService'
import { safeSourceHealth, toSourceHealthFlag } from '@capabilities/shared-contracts'
import { pushDivergenceFacts } from '../public-query/marketAnalysisContextProjection'
import type { MarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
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
  /** 殿行判定读口（评分库）；缺省＝不知道，能力不写内容、不造字。 */
  newsJudgementOf: ((itemId: string) => import('@capabilities/intelligence').NewsWorkLogJudgement | undefined) | undefined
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

  // 平台统一端口形状（过渡期产品装配按统一读口 lookup 传；平台自动装配接管后改传真实 readPorts）。
  const intelligenceReadPorts = Object.freeze({
    get: <T = unknown>(capabilityId: string): T | undefined => {
      if (capabilityId === 'market-watch') {
        return {
          queryCrossAssetSnapshot: (queryInput: { range: '1h' | '24h' | '7d'; asOf: string; knowledgeAt: string }) =>
            query.queryCrossAssetSnapshot(queryInput),
          getCrossAssetQueryFailure: () => query.getCrossAssetQueryFailure?.() ?? null,
          queryMarketDivergence: (queryInput: { asOf: string }) => query.queryMarketDivergence(queryInput)
        } as T
      }
      if (capabilityId === 'derivatives') return { funding: query } as T
      if (capabilityId === 'funds-ledger') return fundsLedgerReadPorts as T
      if (capabilityId === 'sentiment') return sentimentReadPorts as T
      if (capabilityId === 'event-watch') {
        return { queryMarketCalendarMonth: (queryInput: unknown) => query.queryMarketCalendarMonth(queryInput) } as T
      }
      return undefined
    }
  })
  configureIntelligenceRuntime({
    productId: 'market-intelligence',
    now: input.now,
    readPorts: intelligenceReadPorts
  })
  configureIntelligenceServicePorts({
    idFactory: input.idFactory,
    schemaVersion: MARKET_ANALYSIS_CONTRACT_POLICY.schemaVersion,
    policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1',
    ownData: {
      listItems: () => input.pipeline.listItems(),
      ...(input.readItem === undefined ? {} : { readItem: input.readItem }),
      listRevisions: () => input.pipeline.listRevisions().map(revision => ({
        itemId: revision.itemId, detectedAt: revision.detectedAt
      })),
      latestNewsSentiment: (itemId, asOf) => input.latestNewsSentiment?.(itemId, asOf),
      newsJudgementOf: input.newsJudgementOf,
      ...(input.newsSentimentQuery === undefined ? {} : { queryNewsSentiment: input.newsSentimentQuery }),
      evidence: query as never,
      repository: {
        getEventGroup: eventGroupId => input.repository.getEventGroup(eventGroupId) as never,
        listRuns: () => input.repository.listRuns(),
        listSnapshots: eventGroupId => input.repository.listSnapshots(eventGroupId),
        triggeredItemIdOf: run => (run as Readonly<{ triggeredItemId?: string }>).triggeredItemId,
        ...(input.latestNewsSentimentByStoryKey === undefined ? {} : { latestNewsSentimentByStoryKey: input.latestNewsSentimentByStoryKey })
      },
      getSourceHealth: queryInput => query.getSourceHealth(queryInput) as never
    },
    ...(input.webEvidence === undefined ? {} : { webEvidence: input.webEvidence })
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

  const projectOtherDomains = async (domainInput: Readonly<{
    asOf: string
    facts: AgentFact[]
    evidenceRefs: Map<string, AgentEvidenceRef>
    caveats: Set<string>
    observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>
  }>): Promise<void> => {
      const { asOf, facts, caveats, observations } = domainInput
      const divergence = await safeQuery(() => query.queryMarketDivergence({ asOf }))
      const capital = await safeQuery(() => query.queryCapitalConditionsSnapshot({ asOf }))
      safeProject(
        () => projectCapital(capital, divergence, asOf, facts, caveats, observations),
        observations, 'capital', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable
      )
      const legs = await readSentimentLegs(query, asOf, safeQuery)
      safeProject(
        () => projectSentiment(legs.index, legs.indexSeries, legs.skew, asOf, facts, caveats, observations, {
          fact,
          pushDivergenceFacts: () => pushDivergenceFacts('sentiment', divergence, asOf, facts, ['narrative-price']),
          observation,
          caveats: MARKET_ANALYSIS_CONTEXT_CAVEATS
        }),
        observations, 'sentiment', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable
      )
      await projectFundingDomain({ queryService: query, asOf, facts, caveats, observations })
      const read = await readCrossAssetSnapshots({
        ranges: crossAssetAnalysisRanges,
        asOf,
        query: range => query.queryCrossAssetSnapshot({ range, asOf, knowledgeAt: asOf })
      })
      const snapshots = read.snapshots
      safeProject(
        () => projectCrossAsset(snapshots, asOf, facts, caveats, observations),
        observations, 'cross-asset', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable
      )
      crossAssetCaveatsOf({
        caveats,
        snapshots: [...snapshots.values()],
        asOf,
        failure: query.getCrossAssetQueryFailure?.() ?? read.failure,
        log: writeCrossAssetDiagnostic
      })
  }

  configureEventWatchRuntime({
    ...common,
    reads: {
      queryMarketCalendarMonth: queryInput => query.queryMarketCalendarMonth(queryInput),
      queryMacroMarketSnapshot: () => query.queryMacroMarketSnapshot(),
      queryMacroRatesSnapshot: () => query.queryMacroRatesSnapshot(),
      queryPolicyPath: queryInput => query.queryPolicyPath(queryInput),
      projectOtherDomains,
      getEventGroup: eventGroupId => input.repository.getEventGroup(eventGroupId),
      evidence: query,
      ...(input.newsSentimentQuery === undefined ? {} : { queryNewsSentiment: input.newsSentimentQuery }),
      listRevisions: () => input.pipeline.listRevisions().map(revision => ({
        itemId: revision.itemId, detectedAt: revision.detectedAt
      })),
      listRuns: () => input.repository.listRuns(),
      listSnapshots: eventGroupId => input.repository.listSnapshots(eventGroupId),
      getSourceHealth: queryInput => query.getSourceHealth(queryInput),
      ...(input.webEvidence === undefined ? {} : { webEvidence: input.webEvidence })
    }
  })
}
