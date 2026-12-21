import { fundsLedgerReadPorts } from '@capabilities/funds-ledger'
import {
  type AnalysisNewsSentimentQuery,
  type NewsSentimentRecord,
  type PersistedNewsItemReader
} from '@capabilities/intelligence'
import { configureSentimentRuntime, sentimentReadPorts } from '@capabilities/sentiment'
import type { WebEvidenceLookup } from '@platform/ai/analysis-run/evidence/webEvidence'

import type { IntelligencePipeline } from '@capabilities/data-sources'
import type { MarketIntelligencePublicQueryService } from '../public-query/publicQueryService'
import { safeSourceHealth, toSourceHealthFlag } from '@capabilities/shared-contracts'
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

  configureSentimentRuntime({
    now: input.now,
    idFactory: input.idFactory,
    readPorts: intelligenceReadPorts
  })

}
