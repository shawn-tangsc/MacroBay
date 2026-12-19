import { newsReadingLabelOf as capabilityNewsReadingLabelOf } from '@capabilities/intelligence'
import type { MarketAnalysisReadableNames } from '@capabilities/shared-contracts'
import { analysisModelVocabulary } from './analysisModelVocabulary'

/** 产品装配侧注入完整词表；能力包只接收形状。 */
export function newsReadingLabelOf(
  fact: Parameters<typeof capabilityNewsReadingLabelOf>[0],
  vocabulary: MarketAnalysisReadableNames = analysisModelVocabulary
): string {
  return capabilityNewsReadingLabelOf(fact, vocabulary)
}
