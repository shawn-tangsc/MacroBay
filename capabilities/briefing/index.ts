/**
 * briefing 能力（卯兔 · 日报社）的公开入口。
 *
 * 迁移中（W5）：已搬入的能力包声明、日报域契约（语言 / 生成策略 / 期次 / 文档形状 / 格式化 /
 * Markdown / 数据组 / 汇总与读法守卫）、日报 AI 设置形状。`ui/index.ts` 转出渲染层组件。
 * 运行时入口不导出 `.tsx` / CSS；产品与平台只经这个入口取纯类型、常量与纯函数（G3）。
 */
export type { DailyBriefingAiSettings, DailyBriefingAiSettingsPatch } from './schema/dailyBriefingAiSettings'
export {
  applyDailyBriefingAiSettingsPatch,
  createDefaultDailyBriefingAiSettings,
  dailyBriefingAiSettingsPolicy,
  normalizeDailyBriefingAiSettings
} from './schema/dailyBriefingAiSettings'

/* 日报域契约：产品 `contracts/dailyBriefing*` 只转发这一份，不保留第二份定义。 */
export * from './contracts/dailyBriefing'
export * from './contracts/dailyBriefingPeriod'
export * from './contracts/dailyBriefingDataGroups'
export * from './contracts/dailyBriefingFormat'
export * from './contracts/dailyBriefingGenerationWindow'
export * from './contracts/dailyBriefingMacroValueText'
export * from './contracts/dailyBriefingMarkdown'
export * from './contracts/dailyBriefingRowFigures'
export * from './contracts/dailyBriefingSession'
export * from './contracts/dailyBriefing/periodId'
export * from './contracts/dailyBriefingListedNews'
export * from './contracts/analysis/marketAnalysisContracts'
export * from './contracts/analysis/analysisKinds'
export * from './contracts/analysis/analysisReaderVisibleText'
export * from './contracts/analysis/analysisProbabilityCitation'
export * from './contracts/analysis/analystSharedWriting'
export * from './contracts/analysis/marketAnalysisWorkRecord'
export * from './contracts/analysis/newsInterpretationContracts'
export * from './contracts/analysis/newsAudience'
export * from './contracts/analysis/marketAnalysisEvidenceContracts'
export * from './contracts/analysis/marketAnalysisRunContracts'
export * from './contracts/analysis/marketAnalysisCaveats'
export * from './contracts/marketPulse'
export * from './contracts/marketAnalysisReadableText'
export * from './contracts/factSources'
export * from './contracts/latestPublishedAnalysis'
export * from './contracts/moduleSignal'
export * from './contracts/moduleSignalRead'
export * from './contracts/signalSeverityLabels'
export * from './contracts/analysis/marketAnalysisDragonWork'

/* 包声明（身份行与 manifest）。 */
export {
  BRIEFING_RABBIT_AGENT_ID,
  briefingAgentDeclarations,
  briefingCapabilityManifest,
  type BriefingAgentDeclaration,
  type BriefingCapabilityManifest,
  type BriefingSettingDeclaration
} from './capability.manifest'

/* 纯简报服务块（W5 先搬的零产品依赖闭包）。 */
export * from './service/briefingDisplayValue'
export * from './service/briefingFirstTierEvents'
export * from './service/briefingHistoryWindows'
export * from './service/briefingMacroReleaseLifecycle'
export * from './service/briefingRefusalReasons'
export * from './service/dailyBriefAgentAllowedTools'
export * from './service/dailyBriefCoreFactPolicy'
export * from './service/dailyBriefCrossAssetGap'
export * from './service/dailyBriefEditorSessionNaming'
export * from './service/dailyBriefGracePolicy'
export * from './service/dailyBriefMarketReading'
export * from './service/dailyBriefReadinessGate'
export * from './service/dailyBriefWebEvidence'
export * from './service/dailyBriefingAttemptState'
export * from './service/dailyBriefingAutoRetry'
export * from './service/dailyBriefingCalendarWindow'
export * from './service/dailyBriefingCatchUp'
export * from './service/dailyBriefingConclusionMerge'
export * from './service/dailyBriefingConclusionValidation'
export * from './service/dailyBriefingConclusionWording'
export * from './service/dailyBriefingDataSelection'
export * from './service/dailyBriefingEditionSet'
export * from './service/dailyBriefingEditionSlot'
export * from './service/dailyBriefingEditorialState'
export * from './service/dailyBriefingFactDisplay'
export * from './service/dailyBriefingGenerationSettings'
export * from './service/dailyBriefingGenerationTrace'
export * from './service/dailyBriefingLanguageIdentifiers'
export * from './service/dailyBriefingLanguageSettings'
export * from './service/dailyBriefingNumericFacts'
export * from './service/dailyBriefingPeriodDeletion'
export * from './service/dailyBriefingPeriodValidation'
export * from './service/dailyBriefingPriorConclusions'
export * from './service/dailyBriefingProseChecks'
export * from './service/dailyBriefingProseLanguage'
export * from './service/dailyBriefingRailDates'
export * from './service/dailyBriefingReadOnlyOpen'
export * from './service/dailyBriefingRunCoalescer'
export * from './service/dailyBriefingSafeRead'
export * from './service/dailyBriefingSeries'
export * from './service/dailyBriefingTextScanner'
export * from './service/dailyBriefingTradingDayClosures'
export * from './service/dailyBriefingTradingDayFacts'
export * from './service/dailyBriefingValidationGuards'
export * from './service/dailyBriefingValidationProse'
export * from './service/dailyBriefingWindow'
export * from './service/readerTimeZone'

/* 第二层剩余存储（带 node）。 */
export * from './service/dailyBriefingStorageMigration'
export * from './service/dailyBriefingPeriodStore'
export * from './service/dailyBriefingPeriodDataMigration'
export * from './service/dailyBriefingPeriodSettingsReader'
export * from './service/dailyBriefingPeriodsSource'
export * from './service/dailyBriefingAiSettingsStore'
export * from './service/dailyBriefingAiSettingsService'
export * from './service/dailyBriefingSettingsService'
export * from './service/dailyBriefingLanguageSettingsService'
export * from './service/dailyBriefSessionLinks'
export * from './service/briefingPosterStore'
export * from './service/briefingPosterFiles'

/* 第三层：日报回补执行器与历史 as-of 读 helper。 */
export * from './read/etfHistoryAsOf'
export * from './read/stablecoinHistoryAsOf'
export * from './read/macroHistoryAsOf'
export * from './read/dailyBriefingListedNews'
export * from './read/dayClosePercentile'
export * from './read/dailyBriefBackfill'

export * from './contracts/briefingIdentity'
export * from './contracts/briefingIpcMethods'
export { briefingNotificationCopy } from './i18n/briefingNotificationCopy'

/* 第三/四层：生成链、发布/通知、记录与 jobs（仍在续搬）。 */
export * from './service/briefingMacroDiagnostic'
export * from './service/briefingPorts'
export * from './service/briefingPosterProducer'
export * from './service/briefingPosterSource'
export * from './service/briefingWorkLogContent'
export * from './service/dailyBriefAgentEditorialGate'
export * from './service/dailyBriefAgentRunner'
export * from './service/dailyBriefAgentTurn'
export * from './service/dailyBriefAgentTurnLane'
export * from './service/dailyBriefBackfillFacts'
export * from './service/dailyBriefCollectDataGaps'
export * from './service/dailyBriefProviderRunner'
export * from './service/dailyBriefMarketBackfill'
export * from './service/dailyBriefProgressWaiting'
export * from './service/dailyBriefRunFinalize'
export * from './service/dailyBriefRunnerWiring'
export * from './service/dailyBriefSessionFacts'
export * from './service/dailyBriefTurnRounds'
export * from './service/dailyBriefingAttemptJournal'
export * from './service/dailyBriefingDataBlocks'
export * from './service/dailyBriefingDocument'
export * from './service/dailyBriefingDocumentMacro'
export * from './service/dailyBriefingDocumentSession'
export * from './service/dailyBriefingEmptyCodes'
export * from './service/dailyBriefingFactPacket'
export * from './service/dailyBriefingFactSnapshot'
export * from './service/dailyBriefingGenerationGuards'
export * from './service/dailyBriefingHistory'
export * from './service/dailyBriefingListHistory'
export * from './service/dailyBriefingMacroEmptyReason'
export * from './service/dailyBriefingMarketRows'
export * from './service/dailyBriefingMissedPeriods'
export * from './service/dailyBriefingNewsItem'
export * from './service/dailyBriefingNextFocusValidation'
export * from './service/dailyBriefingNoticeSentences'
export * from './service/dailyBriefingNotifier'
export * from './service/dailyBriefingPastWindow'
export * from './service/dailyBriefingPeriodFactsValidation'
export * from './service/dailyBriefingPeriodRunJournal'
export * from './service/dailyBriefingPreviousEdition'
export * from './service/dailyBriefingProgressReader'
export * from './service/dailyBriefingPrompt'
export * from './service/dailyBriefingPublish'
export * from './service/dailyBriefingPublishToPhone'
export * from './service/dailyBriefingReads'
export * from './service/dailyBriefingRegenerate'
export * from './service/dailyBriefingRowPercentiles'
export * from './service/dailyBriefingRunDeadline'
export * from './service/dailyBriefingRunRow'
export * from './service/dailyBriefingService'
export * from './service/dailyBriefingServiceContracts'
export * from './service/dailyBriefingStore'
export * from './service/dailyBriefingStoreRow'
export * from './service/dailyBriefingStoredAttempt'
export * from './service/dailyBriefingTier1Upcoming'
export * from './service/dailyBriefingTimelineProjection'
export * from './service/dailyBriefingValidation'
export * from './service/dailyBriefingValidationFailures'
export * from './jobs/registerDailyBriefingJob'
export * from './jobs/dailyBriefingSchedules'
export type { BriefingCalendarCatchUp, BriefingCalendarFreshnessReading } from './contracts/briefingCalendarFreshness'

export { briefingAgentRoles } from './agents/roles'

export { briefingActorDeclaration } from './contracts/workLogActorDeclaration'

export {
  BRIEFING_WORK_LOG_ACTOR_KEY,
  briefingWorkKey,
  briefingWriteDecision,
  buildBriefingWorkRecord,
  briefingWorkRecordContent,
  runBackfill,
  type BriefingWorkRecord,
  type BriefingWorkRecordLatest,
  type BriefingWriteDecision,
  type WorkLogBriefingContent
} from './store/workLogBriefingWrite'

/* A9：简报自己的分析侧投影（时间线的日报行）。 */
export * from './analysis/analysisTimelineBriefing'
export * from './jobs/ids'

/* B1 余项：日报读口/生成链/事实补齐/jobs 与 IPC handler。 */
export * from './service/briefingPosterRuntime'
export * from './service/dailyBriefCoreFactPatch'
export * from './service/dailyBriefFactEnsure'
export * from './service/dailyBriefFactEnsureCache'
export * from './service/dailyBriefFactEnsureStartup'
export * from './service/dailyBriefingCalendarCatchUp'
export * from './service/dailyBriefingJobs'
export * from './service/dailyBriefingMacroBackfill'
export * from './service/dailyBriefingMacroValueLookup'
export * from './service/dailyBriefingMacroWebSource'
export * from './service/webSearchHooks'
export * from './service/dailyBriefingMarketAsOf'
export * from './service/dailyBriefingNewsFallback'
export * from './service/dailyBriefingReadingSources'
export * from './service/dailyBriefingRenderLocalize'
export * from './service/dailyBriefingSource'
export * from './service/dailyBriefingSourceIssues'
export * from './ipc/registerDailyBriefingIpc'
export * from './ipc/registerDailyBriefingPeriodIpc'
export * from './entry/configureBriefingRuntime'
export * from './public-query/briefingReadPorts'

/* AI 分析结论推送的绑定/文案（§4.1.19 ④：从产品 notifications/ 迁入 briefing 能力）。 */
export {
  analysisConclusionPushBadgeKeyOf,
  analysisConclusionPushBadges,
  analysisConclusionPushEligible,
  analysisConclusionPushPolicy,
  bodyLanguageOf,
  buildAnalysisConclusionBody,
  buildAnalysisConclusionRequest,
  conclusionPushBindings,
  directionTerm,
  firstSentenceLengthOf,
  percentCountOf,
  sessionOpenPushBodyBudget,
  splitConclusionLines
} from './notifications/analysisConclusionPush'
export {
  analysisConclusionPushTriggerCopy,
  composePushTriggerSentence,
  conclusionPushReadableNames,
  conclusionPushTriggerLineOf,
  conclusionPushTriggerOriginOf
} from './notifications/analysisConclusionPushTriggerCopy'
export { analysisPushDayOf, createAnalysisConclusionNotifier } from './notifications/analysisConclusionNotifier'
export type { AnalysisConclusionNotice, AnalysisConclusionPushOutcome } from './notifications/analysisConclusionNotifier'
export { createAnalysisConclusionManualSend } from './notifications/analysisConclusionManualSend'
export type {
  AnalysisConclusionManualSendDeps,
  AnalysisConclusionSend,
  AnalysisConclusionSendChannel,
  AnalysisConclusionSendDelivery,
  AnalysisConclusionSendInput,
  AnalysisConclusionSendReceipt
} from './notifications/analysisConclusionManualSend'

export * from './analysis/analysisTriggerSourcePolicy'
export * from './analysis/analysisRoleBindings'

export {
  MATRIX_DOMAIN_ORDER,
  buildMarketAnalysisDomainAccessMatrix,
  compareMarketAnalysisAgentToolRegistration,
  formatMarketAnalysisDataAccessHarness,
  listMarketAnalysisSourceAccess
} from './analysis/analysisSourceAccess'
export type { MarketAnalysisDomainAccessMatrix } from './analysis/analysisSourceAccess'

export { buildMarketAnalysisContext } from './analysis/analysisContextQuery'
export { registerMarketAnalysisRuntime, type MarketAnalysisRuntime } from './analysis/registerMarketAnalysisRuntime'
export {
  buildSwitchedAnalysisSnapshot,
  createProductAnalysisHookRegistry,
  createProductHooksRunDriver,
  promptInputForHooks,
  validationResultForLine,
  type HooksPromptFrozen
} from './analysis/analysisHooksAssembly'

export { prepareMarketAnalysisSnapshot, type EvidenceScope, type PreparationDependencies, type PreparedMarketAnalysisSnapshot } from './analysis/analysisSnapshotPreparation'
