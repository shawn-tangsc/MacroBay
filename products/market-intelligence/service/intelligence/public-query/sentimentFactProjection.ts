import { MARKET_ANALYSIS_CONTEXT_CAVEATS, type AnalysisDomain, type AgentFact } from '@capabilities/briefing/browser'
import type { MarketDivergenceResult } from '@capabilities/market-watch/browser'
import { projectSentiment as projectSentimentInPackage, readSentimentLegs, sentimentSkewFactPolicy } from '@capabilities/sentiment'

import type {
  FearGreedCardSection,
  FearGreedSnapshotResult,
  OptionSkewCardSection
} from '../../../contracts/intelligenceQueryContracts'
import { observation, type MarketAnalysisDomainObservation } from './domainObservationMerge'
import { fact, pushDivergenceFacts } from './marketAnalysisContextProjection'

/**
 * 搬迁转发壳：情绪域进分析快照的投影已迁入
 * `capabilities/sentiment/public-query/sentimentFactProjection.ts`。
 *
 * 产品调用方这一轮一行不改：这里把产品展示读模型的 `fact` / `pushDivergenceFacts` /
 * `observation` / caveat 码注入包内投影；包内不 import 产品。
 */
export { readSentimentLegs, sentimentSkewFactPolicy }

export function projectSentiment(
  result: FearGreedSnapshotResult | undefined,
  series: FearGreedCardSection | undefined,
  skew: OptionSkewCardSection | undefined,
  divergence: MarketDivergenceResult | undefined,
  asOf: string,
  facts: AgentFact[],
  caveats: Set<string>,
  observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>
): void {
  projectSentimentInPackage(result, series, skew, asOf, facts, caveats, observations, {
    fact,
    pushDivergenceFacts: () => pushDivergenceFacts('sentiment', divergence, asOf, facts, ['narrative-price']),
    observation,
    caveats: MARKET_ANALYSIS_CONTEXT_CAVEATS
  })
}
