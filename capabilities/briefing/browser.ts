/**
 * briefing 的浏览器安全纯值入口（渲染层与主进程共用的契约 / 纯函数 / 文案）。
 *
 * 不含任何 node-only 模块；产品旧转发壳在能力层允许 `briefing/browser` 后改指向这里。
 * 只 re-export 纯契约与纯函数，不 import 运行时入口或任何 node 服务。
 */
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
export * from './contracts/analysis/analystSharedWriting'
export * from './contracts/analysis/marketAnalysisWorkRecord'
export * from './contracts/analysis/newsInterpretationContracts'
export * from './contracts/analysis/newsAudience'
export * from './contracts/analysis/marketAnalysisEvidenceContracts'
export * from './contracts/analysis/marketAnalysisRunContracts'
export * from './contracts/analysis/marketAnalysisCaveats'
export * from './contracts/analysis/analysisSummaryFields'
export * from './contracts/analysis/analysisFailureReasons'
export * from './contracts/analysis/analysisOutputSectionFields'
export * from './contracts/analysis/analysisProfiles'
export * from './contracts/analysis/analysisProfileTexts'
export * from './contracts/analysis/analysisTriggerOrigin'
export * from './contracts/analysis/analysisReaderVisibleText'
export * from './contracts/analysis/analysisProbabilityCitation'
export * from './contracts/marketPulse'
export * from './contracts/marketAnalysisReadableText'
export * from './contracts/factSources'
export * from './contracts/latestPublishedAnalysis'
export * from './contracts/moduleSignal'
export * from './contracts/moduleSignalRead'
export * from './contracts/signalSeverityLabels'
export * from './contracts/analysis/marketAnalysisDragonWork'
export type { DailyBriefingAiSettings, DailyBriefingAiSettingsPatch } from './schema/dailyBriefingAiSettings'
export {
  applyDailyBriefingAiSettingsPatch,
  createDefaultDailyBriefingAiSettings,
  dailyBriefingAiSettingsPolicy,
  normalizeDailyBriefingAiSettings
} from './schema/dailyBriefingAiSettings'

/* 日报两语总文案与共享发布时刻词。 */
export { dailyBriefingText } from './i18n/dailyBriefingText'
export { releaseTimeWords } from './i18n/releaseTimeWords'

export * from './contracts/briefingIdentity'
export { briefingNotificationCopy } from './i18n/briefingNotificationCopy'
export type { BriefingCalendarCatchUp, BriefingCalendarFreshnessReading } from './contracts/briefingCalendarFreshness'
export * from './contracts/dailyBriefingDocument'
export * from './contracts/dailyBriefingFailureCodes'

/* A9：简报自己的分析侧投影（时间线的日报行；纯形状/纯函数）。 */
export * from './analysis/analysisTimelineBriefing'
export * from './contracts/analysisVocabulary'
export * from './service/dailyBriefingReadingSources'
