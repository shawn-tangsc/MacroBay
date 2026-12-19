/**
 * 产品侧装配的分析模型词表：各能力公开片段在此合并；任何能力包都不静态持有合并后的整表。
 *
 * 之前 A8 把整表暂放在 intelligence，已按 §4.1.10 拆回各数据系列 owner。
 */
import {
  analysisFactValueGroupByMetric,
  analysisVocabularyRequiredIds,
  mergeAnalysisModelVocabulary,
  readableFactValueName
} from '@capabilities/shared-contracts'
import { briefingAnalysisVocabulary } from '@capabilities/briefing/browser'
import { sentimentAnalysisVocabulary } from '@capabilities/sentiment/browser'
import { eventWatchAnalysisVocabulary } from '@capabilities/event-watch/browser'
import { macroResearchAnalysisVocabulary } from '@capabilities/macro-research/browser'
import { fundsLedgerAnalysisVocabulary } from '@capabilities/funds-ledger/browser'
import { derivativesAnalysisVocabulary } from '@capabilities/derivatives/browser'
import { marketWatchAnalysisVocabulary } from '@capabilities/market-watch/browser'
import { intelligenceAnalysisVocabulary } from '@capabilities/intelligence/browser'

export const analysisModelVocabulary = mergeAnalysisModelVocabulary(
  briefingAnalysisVocabulary,
  sentimentAnalysisVocabulary,
  eventWatchAnalysisVocabulary,
  macroResearchAnalysisVocabulary,
  fundsLedgerAnalysisVocabulary,
  derivativesAnalysisVocabulary,
  marketWatchAnalysisVocabulary,
  intelligenceAnalysisVocabulary
)

export { analysisFactValueGroupByMetric, analysisVocabularyRequiredIds, readableFactValueName }
