import {
  NEWS_READING_BASELINE_MAX_GAP_MS,
  newsNoBaselineNoticeOf,
  newsReadingBaselineLineOf as capabilityNewsReadingBaselineLineOf,
  newsReadingBaselinesHaveComparison,
  newsReadingBaselinesOf,
  newsReadingGapTextOf,
  type NewsReadingBaseline,
  type NewsReadingHistoryLookup,
  type NewsReadingHistoryPoint
} from '@capabilities/intelligence'
import { analysisModelVocabulary } from './analysisModelVocabulary'

export {
  NEWS_READING_BASELINE_MAX_GAP_MS,
  newsNoBaselineNoticeOf,
  newsReadingBaselinesHaveComparison,
  newsReadingBaselinesOf,
  newsReadingGapTextOf,
  type NewsReadingBaseline,
  type NewsReadingHistoryLookup,
  type NewsReadingHistoryPoint
}

/** 产品装配侧注入完整词表；能力包只接收形状。 */
export function newsReadingBaselineLineOf(
  ...args: Parameters<typeof capabilityNewsReadingBaselineLineOf>
): string {
  const [baseline, language, formatValue, vocabulary] = args
  return capabilityNewsReadingBaselineLineOf(baseline, language, formatValue, vocabulary ?? analysisModelVocabulary)
}
