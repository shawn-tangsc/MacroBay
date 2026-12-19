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
export * from './contracts/analysis/marketAnalysisContracts'
export * from './contracts/analysis/analysisKinds'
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
