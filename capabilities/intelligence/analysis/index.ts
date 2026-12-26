/**
 * intelligence 分析目录（analysis/）的公开符号转出桶：只做再导出，根 index 只转出它。
 * 放在这里避免根入口超过 500 行门禁。
 */

/* ── 新闻分析（analysis/，A8 第一批） ───────────────────── */
export { latestNewsSentimentForFreeze, newsSentimentForAttempt } from './analysisAttemptVerdict'
export {
  analysisItemSeverityPolicy,
  decideItemTriggerSeverity,
  isNewsSeveritySource,
  readLatestNewsSentiment,
  resolveItemTriggerSeverity,
  type ItemSeverityDecision,
  type ItemSeverityInput,
  type ItemTriggerSeverity,
  type NewsSentimentVerdict,
  type SeverityItem
} from './analysisItemSeverity'
export { ensureBodyOf, type NewsBodyEnrichment } from './analysisNewsBodyEnsure'
export { newsPushGateOf, type NewsPushGateDecision } from './analysisNewsPushGate'
export { isCalendarFact, isMarketReading } from './analysisNewsReadingPredicate'
export {
  newsRoundsFailureCodeOf,
  newsRoundsInvocationWithIo,
  type NewsRoundIoRecorder
} from './analysisNewsRoundsIo'
export {
  resolveAnalysisTriggerNews,
  type AnalysisNewsIdentity,
  type AnalysisTriggerNews,
  type AnalysisTriggerNewsResolution
} from './analysisTriggerNews'
export {
  decideNewsEventStaleness,
  newsEventDateInTextOf,
  newsEventStaleSentenceOf,
  newsEventStalenessMaxAgeMs,
  newsEventStalenessPolicy,
  type NewsEventStalenessDecision
} from './newsEventStaleness'
export {
  logNewsFactSummaryFallback,
  newsFactSummaryContext,
  newsFactSummaryPolicy,
  usableNewsFactSummary,
  type NewsFactSummary,
  type NewsFactSummaryInput
} from './newsFactSummary'
export { newsInterpretationMaterialRowsOf } from './newsInterpretationMaterialRows'
export {
  logNewsToolAudit,
  newsToolAuditOf,
  newsVerificationInstruction,
  newsVerificationToolNames,
  newsVerificationWriteToolsOf,
  type NewsToolAudit,
  type NewsToolCallRecord
} from './newsInterpretationTools'
export {
  logThinNewsPromptSlice,
  newsPromptMessageSize,
  newsPromptSlicePolicy,
  selectNewsPromptFacts,
  selectNewsRelevantReadings,
  type NewsPromptSlice,
  type NewsPromptSliceInput
} from './newsPromptSlice'
export { newsObservedAtText } from './newsTimeText'
export { buildNewsAnalysisTaskMessage } from './newsTaskMessage'
export {
  resolveAnalysisNewsAnchor,
  type AnalysisNewsAnchorResolution
} from './analysisNewsAnchor'
export {
  newsSentimentTriggerFactVerdict,
  type NewsSentimentTriggerFactVerdict
} from './newsSentimentTriggerFactValidation'
export {
  buildNewsSentimentSnapshot,
  configureIntelligenceRuntime,
  configureIntelligenceRuntimeForTests,
  intelligenceRuntimeConfigured,
  type IntelligenceNewsReadPorts,
  type IntelligenceRuntimePorts,
  type IntelligenceRuntimeTestInput,
  type IntelligenceRuntimeReads,
  type NewsSentimentSnapshotWebEvidence
} from './newsSentimentSnapshot'
export { buildNewsWorkRecord } from './newsWorkRecord'
export * from '../public-query/intelligenceReadPort'
export * from '../public-query/intelligenceReadPorts'
export { newsReadingLabelOf } from './newsReadingLabel'
export {
  NEWS_READING_BASELINE_MAX_GAP_MS,
  newsNoBaselineNoticeOf,
  newsReadingBaselineLineOf,
  newsReadingBaselinesHaveComparison,
  newsReadingBaselinesOf,
  newsReadingGapTextOf,
  type NewsReadingBaseline,
  type NewsReadingHistoryLookup,
  type NewsReadingHistoryPoint
} from './newsReadingBaseline'
export {
  checkNewsReadings,
  readingFactKeyOf,
  readingFactsOf,
  type NewsReadingCheckInput,
  type NewsReadingCheckResult,
  type NewsReadingCheckUnitKind,
  type NewsReadingCheckVerdict,
  type NewsReadingClaim,
  type ReadingCheckFact
} from './newsReadingCheck'
export { createNewsReadingHistoryLookup } from './newsReadingHistoryStore'
export { NEWS_ANALYSIS_BODY_BUDGET, NEWS_ENRICH_BODY_BUDGET, NEWS_BODY_SAMPLE_HEAD_RATIO, NEWS_BODY_SAMPLE_MIDDLE_RATIO, sampleNewsBody, sliceNewsBodyHead } from './newsBodySampling'
export {
  NEWS_HISTORY_TOP_K, NEWS_HISTORY_RETENTION_MS, NEWS_HISTORY_BACKGROUND_HEADING,
  tokenizeNewsText, buildNewsHistoryIndex, searchNewsHistory, newsHistoryBackgroundBlock,
  normalizeNewsHistoryUrl, createNewsHistoryBm25Lookup,
  type NewsHistoryDoc, type NewsHistoryHit, type NewsHistoryQuery, type NewsHistoryLookup, type NewsHistoryIndex
} from './newsHistoryBm25'
export { readingValueText } from './newsReadingValueText'
export { intelligenceAnalysisVocabulary } from './analysisVocabulary'
export {
  appendAnalysisEventEvidence,
  type EvidenceExcerptQuery
} from './analysisEventEvidence'
export {
  analysisNewsSentimentPolicy,
  appendAnalysisNewsSentiment,
  composeFactValue,
  newsSentimentSince,
  resolveNewsSentimentWindow,
  sentimentSubject,
  type AnalysisNewsSentimentQuery,
  type AppendNewsSentimentInput,
  type ComposableSentimentItem,
  type NewsSentimentWindowResolution
} from './analysisNewsSentimentEvidence'
export {
  analysisTriggeredNewsPolicy,
  appendTriggeredNewsFact,
  triggeredNewsForFreeze,
  type TriggeredNewsMissingReason,
  type TriggeredNewsOutcome
} from './analysisTriggeredNewsFact'
export {
  newsAnalysisUsageSql,
  summarizeNewsAnalysisUsage,
  type NewsUsageDay,
  type NewsUsageIoRow,
  type NewsUsageRun
} from './newsAnalysisUsage'
export {
  buildNewsIdentityLine,
  newsIdentityStamp,
  newsSourceLabelOf,
  type NewsIdentityLineInput
} from './analysisNewsIdentityLine'
export {
  NEWS_EXCERPT_LIMIT,
  applyNewsIdentityFallback,
  checkNewsIdentity,
  identityRuleForCheck,
  newsIdentityRejectionOf,
  newsIdentityRuleOf,
  settleNewsIdentity,
  withIdentityInParagraphs,
  withNewsIdentityLine
} from './analysisNewsIdentityRule'
export {
  interpretationAdmission,
  type InterpretationAdmissionDeps,
  type InterpretationAdmissionReason,
  type InterpretationAdmissionResult
} from './analysisNewsInterpretationAdmission'
export {
  cleanNewsSourceName,
  newsEventTimeText,
  newsInterpretationReceivedLine,
  newsInterpretationSectionOrder,
  newsInterpretationSectionTitles,
  newsInterpretationShapeRule,
  newsPublicationTextOf,
  newsSourceDisplayName,
  normalizePercentText,
  renderNewsInterpretationText,
  stripJudgementLead,
  stripMarkdownLinks,
  type NewsInterpretationSectionKey,
  type NewsInterpretationTextInput
} from './newsInterpretationTemplate'
export {
  newsBrevityRules,
  newsReadingOptions,
  newsSingleShotMessages,
  newsSingleShotSystemMessage,
  newsSingleShotUserMessage,
  type NewsReadingJudgement,
  type NewsReadingOption,
  type NewsSingleShotPromptInput
} from './newsInterpretationRounds'
export { newsPushBodyOf, newsTitleOf } from './newsConclusionCopy'
export {
  WEIGHTED_SCORE_ITEMS,
  type WeightedScoreItem
} from './newsWeightedScore'
export {
  runNewsInterpretationRounds,
  type NewsRoundInvokeText,
  type NewsRoundOutcome
} from './newsInterpretationRoundsRun'
export {
  parseSingleShotJson,
  readSingleShotReadings,
  readSingleShotScore,
  singleShotAudienceOf,
  singleShotDeepReviewOf,
  trimmedSingleShotText
} from './newsSingleShotOutput'
export { mapSingleShotOutput, directionTextOf } from './newsSingleShotMap'
export * from './newsAnalysisPack'
export {
  NEWS_HANDOFF_CONFIRMATIONS,
  NEWS_HANDOFF_TYPES,
  isNewsHandoffCandidate,
  parseNewsHandoffObject
} from './newsHandoffQuestion'
export {
  failMonkeyWork,
  newsRoundsWiringOf,
  publishMonkeyWork,
  type MonkeyWorkSink,
  type NewsRoundsWiring
} from './analysisNewsRoundsWiring'
export {
  newsInterpretationRules,
  toSummaryParagraphs,
  validateNewsInterpretation,
  type NewsInterpretationRule,
  type NewsValidationContext,
  type NewsValidationResult
} from './newsValidation'
export {
  createNewsInterpretationReader,
  latestSucceededNewsInterpretationRun,
  newsInterpretationRunLookup,
  type NewsInterpretationItem,
  type NewsInterpretationItemLookup,
  type NewsInterpretationPreparedSnapshot,
  type NewsInterpretationReaderDependencies,
  type NewsInterpretationRunLookup,
  type NewsInterpretationRunMatch,
  type NewsInterpretationSnapshotPreparer
} from './analysisNewsInterpretationRead'
export {
  readNewsAnalysisForItem,
  type NewsAnalysisJudgementSource,
  type NewsAnalysisMagnitudeSource,
  type NewsAnalysisReadDependencies
} from './newsAnalysisDetailRead'
export {
  createNewsInterpretationEndpoints,
  type NewsInterpretationEndpointDependencies,
  type NewsInterpretationEnqueueInput,
  type NewsInterpretationEnqueueOutcome,
  type NewsJudgementReader
} from './analysisNewsInterpretationRequest'
export {
  buildNewsAnalysisMessages,
  newsPromptSchemaExample,
  type NewsPromptContext
} from './newsAnalysisPrompt'
export {
  createNewsAnalysisLine,
  type NewsAnalysisLine,
  type NewsAnalysisLineOptions,
  type NewsAnalysisPersistDeps
} from './newsAnalysisLine'
export {
  MACRO_ANALYSIS_ALLOWED_TOOLS,
  analysisAllowedToolsFor,
  newsAllowedToolsOfZodiacKey,
  newsAuthorAllowedToolsOfRun,
  newsSentimentAllowedToolsOfRole
} from './analysisAllowedTools'
export {
  createMaterialFirstMagnitudeOf,
  createNewsArrivalNotifier,
  createNewsDetailMagnitudeOf,
  createNewsMaterialWriter,
  createNewsPushMagnitudeOf,
  type NewsArrivalFromMaterials,
  type NewsArrivalNotifierDeps,
  type NewsMaterialWriter,
  type NewsPushMagnitudeOf
} from './analysisNewsPushMagnitudeWiring'
export * from './newsTriggerPointerGuard'
export { buildAnalysisTaskMessages, type AnalysisTask } from './analysisTaskMessage'
export {
  buildNewsHandoffWrite,
  buildNewsHandoffWriteForStore,
  buildNewsLeadWrite,
  isNewsLeadCandidate,
  MONKEY_HANDOFF_STALE_AFTER_MS,
  monkeyHandoffMagnitudeTier,
  type NewsHandoffBuildInput,
  type NewsHandoffWriteInput
} from './monkeyHandoffWrite'
