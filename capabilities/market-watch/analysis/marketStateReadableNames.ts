import type { AnalysisReadableName, AnalysisReadableNames } from '@platform/ai/analysis-run/contracts/hooks'

import { marketWatchAnalysisVocabulary } from './analysisVocabulary'

type VocabularyFragment = Readonly<Record<string, string>>

const localizedZh = (fragment: VocabularyFragment): Readonly<Record<string, AnalysisReadableName>> =>
  Object.freeze(Object.fromEntries(
    Object.entries(fragment).map(([key, value]) => [key, Object.freeze({ 'zh-CN': value })])
  ))

export const marketWatchReadableNames: AnalysisReadableNames = Object.freeze({
  metric: localizedZh(marketWatchAnalysisVocabulary.metric),
  subject: localizedZh(marketWatchAnalysisVocabulary.subject),
  caveat: localizedZh(marketWatchAnalysisVocabulary.caveat)
})
