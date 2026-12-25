/**
 * intelligence 能力（申猴 · 情报黑市）的公开入口。
 *
 * S2 已搬入判读层（G11-5）：`judgement/`（评分、聚类、标的关联、影响规则、源分类器）、
 * `schema/`（判读产物形状）、`store/`（判读流水线快照）。跨根读者只经这个入口取，
 * 不深引包内文件（G3）。
 *
 * 两段要分清：
 * - 上面 92 个符号是**本包直出**，真源就在本包文件里；
 * - 最后一段 13 个是**留底座的过渡转发**：`intelligenceLayer` / `intelligenceRelevanceScope`
 *   仍由 `@capabilities/data-sources` 持有（采集侧 sourceAdapter / intelligenceSource /
 *   monitoringScope 都在用，搬过来就是底座反向依赖），canonical 在底座，G11 收口时收回。
 *   这一段只许转发，不许在这里出现第二份形状定义。
 */

/* ── 包声明（身份行与 manifest） ──────────────────────────── */
export {
  INTELLIGENCE_MONKEY_AGENT_ID, intelligenceAgentDeclarations, intelligenceCapabilityManifest,
  type IntelligenceAgentDeclaration, type IntelligenceCapabilityManifest
} from './capability.manifest'

/* ── 判读单件 ────────────────────────────────────────────── */
export { buildAssessmentFromImpacts, buildNeutralAssessment } from './judgement/buildAssessmentFromImpacts'
export {
  DEFAULT_AGGREGATE_SCOPES,
  buildSentimentSignalFromAssessment,
  buildSentimentSignalFromImpact,
  mapImpactHorizonToSentimentHorizon
} from './judgement/buildSentimentSignals'
export { aggregateSentimentSignals, scoreSentimentSignal } from './judgement/sentimentScoring'
export { isTimelineRelevant, matchMarketEvent, type EventMatchPolicy } from './judgement/symbolExposureMatcher'
export { createClusterResolverIndex, resolveCluster, titleSimilarity, type ClusterCandidate, type ClusterResolverIndex, type ClusterResolverInput, type ClusterResolverResult } from './judgement/clusterResolver'
export {
  BACKFILL_AGE_MS,
  compareTimelineTimestamps,
  extractPublishedDateFromTitle,
  isBackfillItem,
  mergeProcessingLabels,
  parseProcessingLabels,
  parseTimelineInstant,
  resolveEffectivePublishedAt,
  resolveIsBackfillLabel,
  resolveTimelineTimestamp,
  sanitizeIntelligenceText,
  serializeProcessingLabels,
  type IntelligenceAssessmentStatus,
  type IntelligenceProcessingLabels
} from './judgement/intelligenceItemLabels'

/* ── 影响规则（impactRules/） ────────────────────────────── */
export { evaluateCentralBankRules } from './judgement/impactRules/centralBankImpactRules'
export { evaluateExchangeAnnouncementRules } from './judgement/impactRules/exchangeAnnouncementImpactRules'
export {
  isClassifierSentimentEligible,
  readClassifierImpactHint,
  readClassifierLabels,
  resolveExchangeAnnouncementAction,
  resolveFedPolicyTone,
  resolveRegulatorDirection,
  type ClassifierImpactHint
} from './judgement/impactRules/impactClassifierHint'
export { evaluateImpact } from './judgement/impactRules/impactRuleEngine'
export {
  buildEvidence,
  cloneImpactDraft,
  inflationCoolingImpact,
  inflationHotImpact
} from './judgement/impactRules/impactRuleHelpers'
export type { ImpactRuleInput, ImpactRuleResult } from './judgement/impactRules/impactRuleTypes'
export { evaluateIndustryRules } from './judgement/impactRules/industryImpactRules'
export { evaluateMacroRules } from './judgement/impactRules/macroImpactRules'
export { evaluateMarketStructureRules } from './judgement/impactRules/marketStructureImpactRules'
export { evaluateMicroRules } from './judgement/impactRules/microImpactRules'
export { evaluateRegulatorRules } from './judgement/impactRules/regulatorImpactRules'
export { evaluateStatusIncidentRules } from './judgement/impactRules/statusIncidentImpactRules'

/* ── 源分类器（sourceClassifiers/） ───────────────────────── */
export {
  SOURCE_CLASSIFIER_VERSION,
  classifyParsedIntelligence,
  enrichDraftWithClassification
} from './judgement/sourceClassifiers/classifyParsedIntelligence'
export { classifyExchangeAnnouncement } from './judgement/sourceClassifiers/exchangeAnnouncementClassifier'
export { classifyFedText } from './judgement/sourceClassifiers/fedTextClassifier'
export { classifyMarketStructureMetric } from './judgement/sourceClassifiers/marketStructureMetricClassifier'
export { classifyRegulatorRelevance } from './judgement/sourceClassifiers/regulatorRelevanceClassifier'
export type {
  ClassifiedSourceEvent,
  IntelligenceIgnoredReasonCode,
  SourceClassifierCaveat,
  SourceClassifierInput,
  SourceRelevanceOutcome
} from './judgement/sourceClassifiers/sourceClassifierTypes'
export { classifyStatusIncident } from './judgement/sourceClassifiers/statusIncidentClassifier'

/* ── 判读产物形状（schema/） ────────────────────────────── */
export type { IntelligenceAssessment, IntelligenceAssessmentType } from './schema/intelligenceAssessment'
export {
  parseImpactEvidence,
  type IntelligenceImpact,
  type IntelligenceImpactDraft,
  type IntelligenceImpactEvidence
} from './schema/intelligenceImpact'
export type {
  IntelligenceSentimentAggregate,
  IntelligenceSentimentHorizon,
  IntelligenceSentimentLabel,
  IntelligenceSentimentScope,
  IntelligenceSentimentSignal,
  SentimentSignalInput
} from './schema/intelligenceSentiment'
export {
  HORIZON_MS,
  LABEL_BASE_SCORE,
  LAYER_WEIGHTS,
  SCOPE_WEIGHTS,
  TRUST_WEIGHTS
} from './schema/intelligenceSentiment'
export type { IntelligenceEventCluster, IntelligenceItem } from './schema/intelligenceItem'
export type { MetricIntelligenceEvent } from './schema/intelligenceMetricEvent'

/* ── 判读流水线快照（store/） ────────────────────────────── */
export {
  createEmptyIntelligencePipelineSnapshot,
  createInMemoryIntelligencePipelineStateStorage,
  createIntelligencePipelineJsonStorage,
  normalizeIntelligencePipelineSnapshot,
  readIntelligencePipelineSnapshotSync,
  type IntelligencePipelineSnapshot,
  type IntelligencePipelineStateStorage
} from './store/intelligencePipelineStateStorage'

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

/* ── 新闻分析（analysis/，A8） ───────────────────────────── */
export * from './analysis'
export * from './contracts/monkeySquadStatus'
export {
  createMonkeySquadStatusReader,
  newsAnalysisMainDutyIdle,
  setNewsAnalysisMainDutyBusyProbe,
  type MonkeySquadStatusReaderInput,
  type MonkeySquadStatusRepository
} from './application/monkeySquadStatus'
export {
  monkeyJuniorTaskOf,
  registerMonkeyJuniorTask,
  resetMonkeyJuniorTasksForTests
} from './application/monkeyJuniorTaskRegistry'
export { intelligenceAnalysisHookContributions } from './analysis/hooks'
export {
  assignNewsAnalysisAuthor,
  isNewsAnalysisAuthor,
  isNewsAnalysisRun,
  newsAnalysisAuthorOfAgentId,
  newsAnalysisAuthorOfAssignedRun,
  newsAnalysisAuthorOfZodiacKey,
  newsAnalysisAuthors,
  newsAnalysisSigningAuthor
} from './analysis/newsAnalysisAuthors'
export type {
  NewsAnalysisAssignment,
  NewsAnalysisAuthorDescriptor,
  NewsAnalysisAuthorKind,
  NewsAnalysisAuthorRow,
  NewsAnalysisMainDuty
} from './analysis/newsAnalysisAuthors'

/* ── 新闻情绪 UI 契约（视图形状与客户端端口） ────────────── */
export type { NewsInterpretationEvidenceScope, NewsInterpretationLastRun, NewsInterpretationReadResult, NewsSentimentClientPort, NewsSentimentItemDetail, NewsSentimentItemView, NewsSentimentUnavailableView, NewsSentimentView } from './contracts/newsSentimentUiContracts'

/* ── 博主帖计数时间序列与高增速提醒读口（2026-12-25） ──────── */
export {
  bloggerGrowthBandOf,
  bloggerGrowthThresholds,
  bloggerMetricsPolicy,
  bloggerMetricsPostKey,
  computeBloggerGrowth,
  computeBloggerPushSpeed
} from './contracts/bloggerMetrics'
export type {
  BloggerGrowthAgeBand,
  BloggerGrowthAlert,
  BloggerGrowthAlertsQuery,
  BloggerGrowthAlertsResult,
  BloggerGrowthChannel,
  BloggerGrowthResult,
  BloggerGrowthState,
  BloggerMetricLatest,
  BloggerMetricSample,
  BloggerPostMetricsQuery,
  BloggerPostMetricsQueryResult,
  BloggerPostMetricsView
} from './contracts/bloggerMetrics'

/* ── 端口类型（产品适配器实现时跨根引用；只导出真有消费者的） ── */
export type {
  AnalysisRunPort,
  NotificationEventPort,
  PipelineReadPort,
  SignalLedgerPort,
  SourceCoveragePort,
  SourceInjectionPort
} from './contracts/newsSentimentPorts'

/* ── 广场热点（square-hot-topics/ + 两契约） ──────────────────
 * 24 个文件与两个契约搬入；只导出产品侧真要从入口取的符号。 */
export { createSquareHotTopicsCollector } from './square-hot-topics/squareHotTopicsCollector'
export type { PlatformPageRead } from './square-hot-topics/squareHotTopicsCollector'
export { SQUARE_HOT_TOPICS_SOURCE_ID, createSquareHotTopicsJob } from './square-hot-topics/squareHotTopicsJob'
export { SQUARE_HOT_TOPICS_DAILY_SUMMARY_SLOTS } from './square-hot-topics/squareHotTopicsPatrol'
export { runSquareHotTopicsDailySummary, runSquareHotTopicsPatrol } from './square-hot-topics/squareHotTopicsPatrolRun'
export { processSquareHotTopicsBatch } from './square-hot-topics/squareHotTopicsProcessing'
export type { SquareHotTopicsAskPort } from './square-hot-topics/squareHotTopicsProcessing'
export { createSquareHotTopicsStore, squareHotTopicsStoragePolicy } from './square-hot-topics/squareHotTopicsStore'
export { SQUARE_HOT_TOPICS_NOT_CAPTURED, handleGetSquareHotTopics, setSquareHotTopicsReader } from './square-hot-topics/squareHotTopicsTool'
export { squareHotTopicsTool } from './tools/squareHotTopicsTool'
export {
  explainFigureTool,
  handleExplainFigure,
  provenanceExplainInputSchema,
  provenanceExplainOutputSchema,
  type ExplainFigureResult
} from './tools/explainFigure'
export {
  handleGetNewsMaterial,
  handleGetNewsSentimentItem,
  handleQueryNewsSentiment,
  newsMaterialTool,
  newsSentimentItemTool,
  queryNewsSentimentTool,
  setNewsMaterialItemResolver,
  setNewsMaterialsToolReader,
  setNewsSentimentQueryPort
} from './tools/newsTools'
export {
  handleGetNewsMaterialWithDeps,
  handleGetNewsSentimentItemWithDeps,
  handleQueryNewsSentimentWithDeps,
  type NewsReadHandlerDeps
} from './tools/readNewsHandlers'
export {
  dailyPulseFailureOf,
  handleGetDailyPulseWithDeps,
  handleGetIntelligenceTimelineWithDeps,
  handleGetLatestConclusionWithDeps,
  projectTimelineItem,
  projectTimelineRow,
  type DailyPulseFailure,
  type DailyPulseReadDeps,
  type IntelligenceTimelineReadDeps,
  type IntelligenceTimelineServicePort,
  type LatestConclusionReadDeps
} from './tools/intelligenceReadHandlers'
export { setIntelligenceQueryToolsPort, type IntelligenceQueryToolsPort } from './tools/intelligenceQueryTools'
export { setIntelligenceReadToolsPort, type IntelligenceReadToolsPort } from './tools/intelligenceReadTools'
export { setIntelligenceSourceOpsToolsPort, type IntelligenceSourceOpsToolsPort } from './tools/intelligenceSourceOpsTools'
export { setIntelligenceCapabilitiesCatalogPort, type IntelligenceCapabilitiesCatalogPort } from './tools/describeCapabilitiesTool'
export {
  dailyPulseInputSchema,
  dailyPulseOutputSchema,
  latestConclusionInputSchema,
  latestConclusionOutputSchema,
  timelineInputSchema,
  timelineOutputSchema
} from './tools/intelligenceReadSchemas'
export {
  configureIntelligenceSourceInputSchema,
  configureIntelligenceSourceOutputSchema,
  intelligenceSourceWriteActionRules,
  operateIntelligenceSourceInputSchema,
  operateIntelligenceSourceOutputSchema
} from './tools/intelligenceWriteSchemas'
export {
  markEscalationsHandled,
  newsSentimentEscalationHandoff
} from './news-sentiment/newsSentimentEscalationHandoff'
export { newsSentimentSignalReaders } from './news-sentiment/newsSentimentSignalReaders'
export {
  INTELLIGENCE_NOTIFICATION_EVENT_IDS,
  INTELLIGENCE_PRODUCT_ID,
  OPEN_BLOGGER_POST_ACTION_KEY
} from './contracts/intelligenceIdentity'

/* ── 留底座的过渡转发（canonical 在 @capabilities/data-sources，G11 收口时收回） ──
 * 这两件 schema 的消费者在采集底座内部（sourceAdapter / intelligenceSource / monitoringScope /
 * 日历与源定义），随包搬会让 data-sources 反向 import 能力包（G11 红），所以真源留在底座。
 * 这里只转发、不定义形状；下游若能直接改指 @capabilities/data-sources，不经能力包也可以。 */
export type {
  IntelligenceDataDomain,
  IntelligenceEventFamily,
  IntelligenceImpactDirection,
  IntelligenceImpactHorizon,
  IntelligenceImpactScopeType,
  IntelligenceLayer,
  IntelligenceReliabilityTier
} from '@capabilities/data-sources'
export {
  EMPTY_EXPOSURE_SNAPSHOT,
  buildMonitoringScope,
  createEmptyWatchlistScope,
  type IntelligenceExposureSnapshot,
  type IntelligenceWatchlistScope,
  type MonitoringScope
} from '@capabilities/data-sources'

export { intelligenceAgentRoles } from './agents/roles'

export { intelligenceActorDeclaration } from './contracts/workLogActorDeclaration'

export {
  newsRunContentOf,
  newsWorkLogContentOfRun,
  newsWorkLogRunContentProvider,
  newsWorkRecordFieldsOf,
  type NewsJudgementLookup,
  type NewsWorkRecordFields
} from './store/workLogNewsContent'

export { newsMarketLinesOf } from './store/newsMarketLineSource'

export { createIntelligenceEventPublisher, type IntelligenceEventPublisher, type IntelligenceEventSourceHealth } from './application/intelligenceEventPublisher'

export { newsAnalysisDetailOf, triggerReasonTextOf, type NewsAnalysisDetail } from './store/newsAnalysisDetail'
export {
  newsDetailExtractedOf,
  newsDetailTriggerOf,
  type NewsDetailExtracted,
  type NewsDetailTrigger
} from './store/newsAnalysisDetailExtras'
export { newsAnalysisIoQuestionsOf, type AnalysisQuestionAnswer } from './store/newsAnalysisIoReader'
export { newsScoringCompositionOf, type NewsScoringComposition } from './store/newsScoringComposition'
export {
  NEWS_DEEP_REVIEW_TRANSFER_ENABLED,
  createNewsDeepReviewRecorder,
  type NewsDeepReviewRecorderPayload
} from './store/newsDeepReviewRecorder'
export {
  createNewsDeepReviewStore,
  createNewsDeepReviewStoreOrUndefined,
  deepReviewDayKeyOf,
  type NewsDeepReviewPending,
  type NewsDeepReviewStore,
  type NewsDeepReviewTransferResult,
  type NewsDeepReviewTransferState
} from './store/newsDeepReviewStore'
export {
  newsDeepReviewPackageOfRun,
  transferNewsDeepReview,
  type NewsDeepReviewRunInput
} from './store/newsDeepReviewTransfer'
export {
  createPersistedNewsItemReader,
  type PersistedNewsItemRead,
  type PersistedNewsItemReader
} from './store/persistedNewsItemReader'
export {
  createMonkeyNewsWorkStore,
  monkeyNewsWorkPolicy,
  type MonkeyNewsWorkRow,
  type MonkeyWorkStatus
} from './store/monkeyNewsWorkStore'
export {
  createMonkeyHandoffStore,
  createMonkeyHandoffRetentionTarget,
  monkeyHandoffStorePolicy,
  type MonkeyHandoffStore
} from './store/monkeyHandoffStore'
export {
  NEWS_DIGEST_BOT,
  NEWS_DIGEST_QUESTION,
  NEWS_FETCH_BOT,
  NEWS_FETCH_QUESTION,
  NEWS_REVIEW_QUESTION,
  createNewsWorkflow,
  digestGoalOf,
  fetchGoalOf,
  parseLabelled,
  reviewGoalOf,
  type NewsWorkflowDeps,
  type NewsWorkflowRecord
} from './askbot/newsWorkflow'
export {
  createPipelineSnapshotNewsItemReader,
  createRuntimeNewsItemReader
} from './store/pipelineSnapshotNewsItemReader'
export { createNewsInterpretationGroupEnsurer } from './jobs/newsInterpretationGroupEnsurer'
export { itemIdOf, wireNewsWorkflow } from './askbot/wireNewsWorkflow'
export {
  newsInterpretationPreparationPorts,
  type NewsInterpretationPreparationInput
} from './jobs/newsInterpretationPreparationPorts'
export * from './application/intelligenceWorkspaceStatus'
export * from './application/intelligenceWorkspaceQueries'
export * from './application/intelligenceService'
export * from './public-query/asOfVisibility'
export * from './public-query/evidenceSnapshotBuilder'
export * from './public-query/queryFilters'
export * from './public-query/queryScopeResolver'
export * from './public-query/resultHash'
export * from './public-query/publicQueryDataBuilders'
export * from './signals'

export { getIntelligenceAdapter, listIntelligenceAdapters } from './adapters/adapterRegistry'

export { configureIntelligenceRuntime, configureIntelligenceRuntimeForTests, configuredIntelligenceNewsAccess, configuredIntelligenceRuntime, intelligenceRuntimeConfigured, syncIntelligenceSquareHotTopics } from './analysis/intelligenceRuntime'
export type { IntelligenceIpcServicePorts } from './ipc/registerIntelligenceIpc'
