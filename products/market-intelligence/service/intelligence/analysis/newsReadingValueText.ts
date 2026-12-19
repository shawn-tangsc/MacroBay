import { readingValueText as capabilityReadingValueText } from '@capabilities/intelligence'
import type { MarketAnalysisReadableNames } from '@capabilities/shared-contracts'
import { analysisModelVocabulary } from './analysisModelVocabulary'

/** 产品装配侧注入完整词表；能力包只接收形状。 */
export function readingValueText(
  ...args: Parameters<typeof capabilityReadingValueText>
): string {
  const [fact, value, unit, language, vocabulary] = args
  return capabilityReadingValueText(fact, value, unit, language, vocabulary ?? analysisModelVocabulary)
}

export type { MarketAnalysisReadableNames }
