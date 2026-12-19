import {
  checkNewsReadings,
  readingFactKeyOf,
  readingFactsOf as capabilityReadingFactsOf,
  type NewsReadingCheckInput,
  type NewsReadingCheckResult,
  type NewsReadingCheckUnitKind,
  type NewsReadingCheckVerdict,
  type NewsReadingClaim,
  type ReadingCheckFact
} from '@capabilities/intelligence'
import { analysisModelVocabulary } from './analysisModelVocabulary'

export {
  checkNewsReadings,
  readingFactKeyOf,
  type NewsReadingCheckInput,
  type NewsReadingCheckResult,
  type NewsReadingCheckUnitKind,
  type NewsReadingCheckVerdict,
  type NewsReadingClaim,
  type ReadingCheckFact
}

/** 产品装配侧注入完整词表；能力包只接收形状。 */
export function readingFactsOf(...args: Parameters<typeof capabilityReadingFactsOf>): readonly ReadingCheckFact[] {
  const [facts, vocabulary] = args
  return capabilityReadingFactsOf(facts, vocabulary ?? analysisModelVocabulary)
}
