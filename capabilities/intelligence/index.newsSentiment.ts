/**
 * intelligence 公开入口的「新闻情绪（schema/newsSentiment + news-sentiment/）」分段。
 *
 * 由 `./index.ts` 统一 `export *` 转发：外部消费者仍只认能力包入口，不直接深引本文件。
 */
/* ── 新闻情绪（schema/newsSentiment + news-sentiment/） ────────────────────
 * 第 1 批搬入的解析、存储、规则与判读辅助。只直出产品/其它能力真正要取的符号：
 * square-hot-topics 与 37 个仍留产品的文件尚未进包，不在这里占位。 */
export { NEWS_IMPORTANCE_SCALE, NEWS_MARKET_IMPACT_DEFINITION, NEWS_SENTIMENT_BODY_SOURCE_IDS, NEWS_SENTIMENT_CAVEATS, NEWS_SENTIMENT_EVENT_KINDS, NEWS_SENTIMENT_EVENT_KIND_DEFINITIONS, NEWS_SENTIMENT_MODEL_FAILURE_CODES, NEWS_SENTIMENT_PROMPT_VERSION, NEWS_SENTIMENT_SOURCE_IDS, NEWS_SENTIMENT_WINDOWS, NEWS_SENTIMENT_WINDOW_MS, OKX_SENTIMENT_ANN_TYPES, eventKindOf, isNewsSentimentAggregateWindow, isNewsSymbol } from './schema/newsSentiment'
export type { NewsDocumentRecord, NewsPolarity, NewsSentimentAggregateWindow, NewsSentimentEntity, NewsSentimentEventKind, NewsSentimentJudgment, NewsSentimentModelFailureCode, NewsSentimentQuery, NewsSentimentReasonState, NewsSentimentRecord, NewsSentimentSettings, NewsSentimentSettingsView, NewsSentimentSourceReadiness, NewsSentimentSymbol, NewsSentimentTitleTranslationState, NewsSentimentWindow } from './schema/newsSentiment'
export { binanceAnnouncementCodeFromUrl, binanceAnnouncementDetailUrl, extractBinanceAnnouncementBody } from './news-sentiment/binanceAnnouncementBody'
export { createNewsAnalysisBaselineStore, newsAnalysisBaselinePolicy } from './news-sentiment/newsAnalysisBaselineStore'
export { summarizeBodySuccess, utcDayKey } from './news-sentiment/newsBodySuccessReport'
export { NEWS_BODY_URL_BACKOFF_FAILURES, createNewsBodyUrlFailuresStore } from './news-sentiment/newsBodyUrlFailuresStore'
export { NEWS_BODY_MIN_CHARS, NEWS_BODY_USABLE_MIN_CHARS, extractNewsBody, isNewsBodyUsable } from './news-sentiment/newsDocumentExtractor'
export type { ExtractedNewsBody } from './news-sentiment/newsDocumentExtractor'
export { isAdmittedNewsItem } from './news-sentiment/newsSentimentAdmission'
export { DIRECTION_SYSTEM, NEWS_SENTIMENT_EVENT_KIND_BOUNDARIES, NEWS_SENTIMENT_EVENT_KIND_COUNTER_EXAMPLES, NEWS_SENTIMENT_EVENT_KIND_CRITERIA } from './news-sentiment/newsSentimentDirectionPrompt'
export { CREATE_ESCALATION_TABLE_SQL, createEscalationStore } from './news-sentiment/newsSentimentEscalationStore'
export { parseImpactGradeAnswer } from './news-sentiment/newsSentimentImpactGradeQuestion'
export { createNewsSentimentJudgementReader } from './news-sentiment/newsSentimentJudgementReader'
export { createNewsSentimentLocalAsk } from './news-sentiment/newsSentimentLocalAsk'
export type { NewsSentimentLocalTextInvoke } from './news-sentiment/newsSentimentLocalAsk'
export { deservesPush, entersList, isDeepReviewCandidate, meetsDeepReviewScore, meetsEnterListScore, synthesizeMagnitudeOf } from './news-sentiment/newsSentimentMagnitude'
export type { NewsMagnitude } from './news-sentiment/newsSentimentMagnitude'
export { magnitudeSystemFor } from './news-sentiment/newsSentimentMagnitudePrompt'
export { buildNewsSentimentMessages, parseNewsPolarityModelOutput } from './news-sentiment/newsSentimentModel'
export { createModelHealthTracker } from './news-sentiment/newsSentimentModelHealth'
export { modelUnavailableView } from './news-sentiment/newsSentimentModelHealthStore'
export type { NewsSentimentNotificationPort } from './news-sentiment/newsSentimentNotificationPort'
export type { NewsSentimentPatrolView } from './news-sentiment/newsSentimentPatrolView'
export { correctKnownProperNames } from './news-sentiment/newsSentimentProperNames'
export { logQueryUnavailable } from './news-sentiment/newsSentimentQueryDiagnostics'
export { summarizeNewsSentimentReadiness } from './news-sentiment/newsSentimentReadiness'
export { buildNewsSentimentRecord } from './news-sentiment/newsSentimentRecordBuilder'
export { isRoutineNewsNotice } from './news-sentiment/newsSentimentRules'
export { logNewsSentimentScoring, logNewsSentimentScoringRound, setNewsSentimentLogSink } from './news-sentiment/newsSentimentScoringLog'
export { resolveNewsSentimentModel } from './news-sentiment/newsSentimentSettings'
export { createInMemoryNewsSentimentSettingsStorage, createNewsSentimentSettingsJsonStorage, createNewsSentimentSettingsStore } from './news-sentiment/newsSentimentSettingsStore'
export type { NewsSentimentSettingsStore } from './news-sentiment/newsSentimentSettingsStore'
export { createNewsSentimentSqliteStore, newsSentimentStoragePolicy } from './news-sentiment/newsSentimentStore'
export type { NewsSentimentStore } from './news-sentiment/newsSentimentStore'
export { rebuildNewsSentimentStorage } from './news-sentiment/newsSentimentStoreRecovery'
export { itemIdOfStoryKey, storyKeyOf } from './news-sentiment/newsSentimentStoryKey'
export { findItemIdByTitleFrom } from './news-sentiment/newsSentimentTitleLookup'
export { createNewsStoryPeerReader } from './news-sentiment/newsStoryPeerReader'
export { isUsableChineseTitle, usableTranslatedTitle } from './news-sentiment/newsTitleLanguage'

/* ── 新闻情绪契约与触发策略（contracts/ + newsSentimentTriggerPolicy） ──────
 * 第 2 批搬入：到达提醒句式、材料字段、工作记录内容、存储原因、触发/升级策略。
 * 预算/频次策略（newsBudgetLimits）按 §4.1 随包：它是本能力的批大小策略，不是产品注入值。 */
export { NEWS_ARRIVAL_HEADLINE_LIMIT, newsArrivalTemplates, readerTimeLabel, renderNewsArrival } from './contracts/newsArrivalSentences'
export { newsMaterialFieldOf, newsMaterialFields } from './contracts/newsMaterialFields'
export type { NewsMaterialRow, NewsMaterialSource } from './contracts/newsMaterialFields'
export { NEWS_SENTIMENT_STORAGE_REASONS, newsSentimentStorageReasonOfMessage } from './contracts/newsSentimentStorage'
export type { NewsSentimentStorageReason } from './contracts/newsSentimentStorage'
export { newsWorkLogContentOf, newsWorkLogSummaryOf, newsWorkLogTextOf } from './contracts/newsWorkLogContent'
export type { NewsWorkLogContent, NewsWorkLogJudgement } from './contracts/newsWorkLogContent'
export * from './contracts/newsDeepReviewPackage'
export * from './contracts/newsEventKindLabels'
export * from './contracts/intelligenceEvents'
export * from './contracts/monkeyHandoff'
export * from './contracts/xBloggerWhitelist'
export * from './contracts/intelligenceProfiles'
export * from './contracts/intelligenceQueryContracts'
export {
  createNewsInterestProfileStore, newsInterestProfilePolicy, normalizeInterestTopics, normalizeInterestThreshold,
  isNewsInterestProfileActive, EMPTY_NEWS_INTEREST_PROFILE, type NewsInterestProfile, type NewsInterestProfileStore
} from './store/newsInterestProfileStore'
export { newsQualityCriteria } from './contracts/newsQualityCriteria'
export { newsBudgetLimits } from './contracts/newsBudgetLimits'
export type { NewsQualityLanguage } from './contracts/newsQualityCriteria'
export { NEWS_LANGUAGES, toNewsLanguage, type NewsLanguage } from './contracts/newsLanguage'
export {
  resolveNewsSentimentAutoAnalysis,
  type NewsSentimentAutoAnalysisRead,
  type NewsSentimentAutoAnalysisView
} from './news-sentiment/newsSentimentAutoAnalysis'
export { createNewsSentimentRetentionTarget } from './news-sentiment/newsSentimentRetention'
export {
  createNewsMaterialStore,
  createNewsMaterialStoreOrUndefined,
  readNewsMaterialsOf,
  type NewsMaterialStore,
  type NewsMaterials,
  type NewsMaterialStoredRow
} from './store/newsMaterialStore'
export { createNewsMaterialReadAccess, type NewsMaterialReadResult } from './store/newsMaterialReadAccess'
export {
  fitMessages,
  parseTitleAnswer,
  type FieldQuestionMessage
} from './news-sentiment/newsSentimentFieldQuestions'
export {
  fieldFailureCode,
  scoreWithFieldQuestions,
  type FieldAudienceState,
  type FieldCallResult
} from './news-sentiment/newsSentimentFieldScoring'
export { bodyGateFor } from './news-sentiment/newsSentimentBodyGate'
export { newsSentimentEventTriggers } from './news-sentiment/newsSentimentEventTriggers'
export { bindNewsSentimentAnalysisRuntime, type NewsSentimentAnalysisBindingInput } from './news-sentiment/newsSentimentRuntimeBinding'
export { createNewsSentimentSignalQuery } from './news-sentiment/newsSentimentSignals'
export { createWorkLogNewsJudgement } from './news-sentiment/workLogNewsJudgementInjection'
export { createNewsSentimentEnrichmentService } from './news-sentiment/newsSentimentEnrichmentService'
export { binanceSquareNewsAdapter } from './square-hot-topics/binanceSquareNews'
export {
  buildNewsArrivalRequest,
  notifyNewsArrival,
  type NewsArrivalNoticeInput
} from './news-sentiment/newsArrivalNotice'
export {
  admitNewsItemByTranslation
} from './news-sentiment/newsSentimentTranslationAdmission'
export {
  createNewsSentimentItemJudge,
  NEWS_SENTIMENT_FIELD_PROMPT_VERSION,
  type NewsSentimentInvoke,
  type NewsSentimentInvokeText
} from './news-sentiment/newsSentimentItemJudge'
export { createNewsSentimentQuery } from './news-sentiment/newsSentimentQuery'
export {
  createNewsSentimentScoringService,
  type NewsSentimentScoringResult
} from './news-sentiment/newsSentimentScoringService'
export {
  createNewsSentimentServices,
  type NewsSentimentPipelinePort,
  type NewsSentimentServiceDeps,
  type NewsSentimentServiceHooks
} from './news-sentiment/newsSentimentServices'
export { createNewsSentimentAnalysisPorts, createNewsSentimentNotificationEvent, createNewsSentimentSourcePorts } from './news-sentiment/newsSentimentPortAdapters'
export { newsSentimentTaskIdPrefixes } from './news-sentiment/newsSentimentIdentity'
export {
  fallbackJudgementOf,
  postNewsReadPort,
  type NewsPostReadPort
} from './news-sentiment/postNewsReadPort'
export { newsScoringMaterialRowsOf } from './news-sentiment/newsSentimentMaterialRows'
export {
  readNewsSentimentAutoAnalysis,
  resetNewsSentimentAnalysisTrigger,
  setNewsSentimentAnalysisPorts,
  setNewsSentimentAnalysisTrigger,
  setNewsSentimentEscalationTrigger,
  triggerNewsSentimentAnalysis,
  triggerNewsSentimentEscalation
} from './news-sentiment/newsSentimentAutoAnalysisReader'
export {
  readNewsMagnitudeOf,
  readNewsMagnitudeOfMaterials,
  type NewsMagnitudeStore
} from './news-sentiment/newsSentimentMagnitudeReader'
export { decideNewsSentimentEscalation, decideNewsSentimentTrigger, itemIdOfEscalationDedupeKey, newsSentimentDedupeKey, newsSentimentEligible, newsSentimentEscalationDedupeKey, newsSentimentEscalationTriggerKey, newsSentimentTriggerKey, newsSentimentTriggerPolicy } from './news-sentiment/newsSentimentTriggerPolicy'
export type { NewsSentimentEscalationRow, NewsSentimentSkipReason, NewsSentimentTriggerInput } from './news-sentiment/newsSentimentTriggerPolicy'
