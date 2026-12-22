import { MARKET_ANALYSIS_CONTRACT_POLICY, isMarketAnalysisCanonicalUtc, type EventGroup, type MarketAnalysisContextAvailable } from '@capabilities/briefing/browser'
import { hashAnalysisJson as hashMarketAnalysisJson } from '@platform/ai/analysis-run'
import {
  appendEventEvidence,
  type EventEvidencePolicy
} from '@platform/ai/analysis-run/evidence/eventEvidence'
import { marketAnalysisUnsafeOutputPolicy } from '@capabilities/shared-contracts'

/** 读取一条证据摘录的窄读口（产品公共查询服务的结构子集，避免能力包依赖产品类型）。 */
export type EvidenceExcerptQuery = Readonly<{
  getEvidenceExcerpt: (input: Readonly<{ itemId: string; asOf: string }>) => Promise<Readonly<{
    evidenceRefs: readonly Readonly<{
      evidenceRefId: string
      sourceId: string
      itemId?: string
      visibleAt: string
      publishedAt?: string
      detectedAt: string
      occurredAt?: string
      computedAt?: string
      excerptHash?: string
    }>[]
    data: Readonly<{
      evidenceRef: Readonly<{ evidenceRefId: string; sourceId: string }>
      title?: string
      excerpt?: string
      sourceUrl?: string
    }>
  }>>
}>

type MarketFact = MarketAnalysisContextAvailable['facts'][number]
type MarketRef = MarketAnalysisContextAvailable['evidenceRefs'][number]
type QueryRef = Awaited<ReturnType<EvidenceExcerptQuery['getEvidenceExcerpt']>>['evidenceRefs'][number]

const eventEvidencePolicy: EventEvidencePolicy<MarketFact, QueryRef, MarketRef> = {
  maximumItems: MARKET_ANALYSIS_CONTRACT_POLICY.maximumCollectionItems,
  maximumExcerptCharacters: MARKET_ANALYSIS_CONTRACT_POLICY.maximumModelFieldCharacters,
  isUnsafeExcerpt: excerpt => excerpt.includes('[REDACTED]') ||
    marketAnalysisUnsafeOutputPolicy.prohibitedPatterns.some(pattern => pattern.test(excerpt)),
  isCanonicalUtc: isMarketAnalysisCanonicalUtc,
  hash: input => hashMarketAnalysisJson(input),
  factIdOf: hash => `mi-fact-event-${hash}`,
  factOf: ({ factId, itemId, excerpt, groupType, ref, asOf }) => ({
    factId,
    domain: (groupType === 'market-reaction' ? 'cross-asset' : groupType) as MarketFact['domain'],
    subject: itemId,
    metric: 'event-excerpt',
    value: excerpt,
    unit: null,
    sourceId: ref.sourceId,
    sourceLabel: ref.sourceId,
    observedAt: ref.publishedAt ?? '',
    asOf,
    freshness: 'stale',
    confidence: 1,
    comparability: 'not-comparable',
    evidenceRefId: ref.evidenceRefId
  }),
  evidenceRefOf: (ref, itemId) => ({
    evidenceRefId: ref.evidenceRefId,
    sourceId: ref.sourceId,
    sourceLabel: ref.sourceId,
    itemId,
    occurredAt: ref.occurredAt ?? null,
    publishedAt: ref.publishedAt ?? null,
    detectedAt: ref.detectedAt,
    computedAt: ref.computedAt ?? null,
    visibleAt: ref.visibleAt,
    excerptHash: ref.excerptHash ?? ''
  })
}

// Event excerpts support their own historical claims, never unrelated current metric values.
export async function appendAnalysisEventEvidence(
  context: MarketAnalysisContextAvailable,
  group: Pick<EventGroup, 'eventRefs' | 'groupType'>,
  query: EvidenceExcerptQuery,
  listRevisions: () => readonly { itemId: string; detectedAt: string }[] = () => []
): Promise<MarketAnalysisContextAvailable> {
  return appendEventEvidence(context, group, query, eventEvidencePolicy, listRevisions)
}
