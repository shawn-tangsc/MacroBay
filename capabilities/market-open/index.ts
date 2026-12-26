/**
 * market-open 能力（酉鸡 · 开盘钟楼）的公开入口。
 *
 * 主进程/服务的唯一运行时入口：只导出声明与纯判定/服务（不导出 `.tsx`/CSS；渲染层走 `./ui`）。
 * 逐层加导出：① 声明与角色；② profile/问题/切片/上下文/plan；③ jobs；④ 记录内容；⑤ skills。
 */
export { marketOpenCapabilityManifest, type MarketOpenCapabilityManifest } from './capability.manifest'
export {
  MARKET_OPEN_ROOSTER_AGENT_ID,
  marketOpenAgentDeclarations,
  type MarketOpenAgentDeclaration
} from './agents/roles'

/* ② 盘口 profile / 问题 / 切片 / 上下文 / plan（纯判定层）。 */
export { sessionOpenQuestions, sessionOpenQuestionSet } from './analysis/sessionOpenQuestions'
export { sessionOpenProfile } from './analysis/sessionOpenProfile'
export { sessionOpenSlicesOf, type SessionOpenSliceFact } from './analysis/sessionOpenSlices'
export {
  analysisSessionContext,
  sessionBriefForTriggerKey,
  analysisSessionPromptRules,
  type AnalysisSessionBrief
} from './analysis/sessionOpenContext'
export { buildSessionOpenActionMessages } from './analysis/sessionOpenPlanPrompt'
export {
  runSessionPlanRound,
  sessionPlanFrom,
  sessionPlanGap,
  type SessionPlanRoundOutcome
} from './analysis/sessionOpenPlanRound'
export { isSessionOpenTrigger, isSessionPlanBlock, sessionPlanDefect } from './analysis/sessionOpenPlanRule'
export { previousSessionOf, type PreviousSession, type PreviousSessionReading } from './analysis/previousSession'
export { slotCatchUpOf, sessionSlotCatchUpOf } from './analysis/slotCatchUp'
export {
  isExplainableTriggerKey,
  projectTriggerStatus,
  signalBasisOfKey,
  triggerStatusPolicy,
  type TriggerStatus,
  type TriggerStatusRow,
  type TriggerStatusRun
} from './analysis/triggerStatusProjection'

/* ③ jobs：盘口节奏（到点/覆盖窗/补跑/次数）。 */
export { marketOpenSchedulePolicy } from './jobs/sessionSlotSchedule'
export {
  slotDedupeDay,
  slotInstantsWithin,
  slotInstantAtOrBefore,
  dueSessionSlots,
  type DueSessionSlotsInput
} from './jobs/sessionSlotCoverage'
export {
  analysisSlotTickPolicy,
  createAnalysisSlotTick,
  type SlotTickOutcome,
  type SlotTickResult,
  type SlotTickDependencies
} from './jobs/sessionSlotTick'
export {
  createSessionSlotChecks,
  type SessionSlotCheckSources
} from './jobs/sessionSlotChecks'
export { marketOpenSessionSlotsJobDefinition } from './jobs/sessionSlotJobDefinition'
export { MARKET_OPEN_NOTIFICATION_EVENT_IDS, marketOpenNotificationEvents } from './notifications/events'
export { configureMarketOpenNotifications, notifyMarketOpenVerdictReady, marketOpenNotificationsConfigured } from './notifications/verdictReadyNotifier'
export { verdictReadyPushCopyOf } from './records/verdictReadyCopy'
export { buildFrozenChartSeries } from './records/dailyStrategyChartSeries'
export {
  conditionSentenceOf,
  conditionTriggerPhraseOf,
  observedValueLabelOf,
  readingDisplayNameOf,
  type ConditionLevelsForSentence,
  type ConditionSentenceLanguage
} from './contracts/conditionSentence'
export {
  MARKET_OPEN_SLOT_ID,
  dailyOpenInstantFor,
  dailyOpenInstantOfLocalDay,
  dailyOpenInstantsWithin,
  dueDailySlots,
  type MarketOpenSlotId,
  type SessionSlotInstant
} from './jobs/dailyOpenSlot'
export { MARKET_OPEN_SESSION_SLOTS_JOB, MARKET_OPEN_VERDICT_WATCH_JOB } from './jobs/jobIds'
export { marketOpenVerdictWatchJobDefinition, MARKET_OPEN_VERDICT_WATCH_INTERVAL_MS } from './jobs/verdictWatchJobDefinition'
export {
  createVerdictWatcher,
  type VerdictWatchDeps,
  type VerdictWatchTickResult
} from './jobs/verdictWatch'
export {
  watchableReadings,
  watchableReadingKeyOf,
  watchableReadingEntryOf,
  watchableReadingEntryOfRef,
  watchableReadingsOfSnapshotFacts,
  type WatchableReadingEntry,
  type WatchableReadingPeriod,
  type WatchableReadingsCapability
} from './contracts/watchableReadings'
export {
  readConfirmedWatchableReading,
  type ConfirmedReading,
  type WatchableReadingRef
} from './jobs/watchableReadingReaders'
export {
  intradayAnomalyRules,
  INTRADAY_ANOMALY_RULES_VERSION,
  INTRADAY_LIQUIDATION_SAMPLE_POLICY,
  INTRADAY_R1_MIN_RETURN_FORMULA,
  INTRADAY_R5_THRESHOLD_PERCENT,
  intradayRuleEnabled
} from './contracts/anomalyRules'
export { verdictInvalidatedPushCopyOf } from './records/verdictInvalidatedCopy'
export { intradayAlertPushCopyOf, intradayTriggerInstantOf } from './records/intradayAlertCopy'
export { intradayAnomalySentenceOf, intradayAnomalyLinesOf, percentileHitsOf } from './records/intradayAnomalySentence'
export {
  recordIntradayReviewResult,
  isIntradayReviewOutput,
  intradayReviewAnalysisOutputOf,
  type IntradayReviewRecordRun,
  type IntradayReviewRecordOutcome
} from './records/intradayReviewResult'
export {
  notifyMarketOpenVerdictInvalidated,
  notifyMarketOpenIntradayAlert
} from './notifications/verdictReadyNotifier'

/* ④ 记录内容：盘口成功行的 payload、摘要缺口句、酉鸡的记录结构声明。 */
export { SESSION_OPEN_SUMMARY_MISSING, sessionOpenWorkLogSummary } from './records/sessionOpenWorkLog'
export {
  sessionOpenRowPayload,
  sessionOpenRowContent,
  sessionOpenWorkLogRunContentProvider,
  type SessionOpenRowRun,
  type SessionOpenRowContent
} from './records/sessionOpenRowContent'
export { roosterActorDeclaration } from './records/roosterRecord'

/* ⑥ 读口接线：盘口五问读数归属的能力（dependsOn 同这一份）。 */
export {
  sessionOpenReadingOwners,
  sessionOpenReadingCapabilities,
  sessionOpenReadingOwnerOf
} from './analysis/sessionOpenReadings'

export { marketOpenAgentRoles } from './agents/roles'

/* 第 2 类能力分析钩子槽位贡献（生成物聚合；装配处并入同身份基础钩子）。 */
export { marketOpenAnalysisHookContributions } from './analysis/hooks'
export {
  buildSessionOpenSnapshot,
  marketOpenRuntimeConfigured,
  sessionOpenSnapshotDomains,
  sessionOpenSnapshotReadCapabilities,
  type MarketOpenRuntimePorts
} from './analysis/sessionOpenSnapshot'
/** 新酉鸡统一装配入口：旧盘口读口 + 判断记录 store + marketOpenReadPorts（Agent 框架）。 */
export {
  configureMarketOpenRuntime,
  currentMarketOpenVerdictStore,
  marketOpenVerdictStoreConfigured,
  type MarketOpenPlatformRuntimePorts
} from './entry/configureMarketOpenRuntime'
export {
  publishDailyStrategyVerdict,
  isStrategyCallOutput,
  derivationSnapshotOf,
  type PublishDailyStrategyInput,
  type PublishDailyStrategyResult
} from './records/publishDailyStrategy'
export type { StrategyCallCall, StrategyCallDraft } from './analysis/strategyCallShape'
export {
  deriveDailyStrategyRevision,
  dailyStrategyAnalysisOutputOf,
  confidenceOf,
  type DailyStrategyDerivation
} from './records/dailyStrategyDerivation'
export {
  marketOpenReadPorts,
  configureMarketOpenReadPorts,
  marketOpenReadPortsConfigured,
  type MarketOpenReadPorts,
  type MarketOpenRecordRow,
  type MarketOpenIntradayReviewView,
  type MarketOpenReadingSourceView,
  type MarketOpenSlotStatus,
  type MarketOpenSlotRun
} from './public-query/marketOpenReadPorts'
export {
  createMarketOpenVerdictStore,
  marketOpenVerdictStorePolicy,
  type MarketOpenVerdictStore,
  type MarketOpenWriteOutcome
} from './store/marketOpenVerdictStore'
export {
  lateMinutesOf,
  marketOpenRecordIdOf,
  verdictExpiresAtOf,
  verdictStatusOf,
  VERDICT_HORIZONS,
  VERDICT_STATUSES,
  type RecordRevision,
  type InstrumentVerdict,
  type InvalidationEvent,
  type InvalidationCheck,
  type IntradayAnomaly,
  type IntradayCheckCategory,
  type IntradayReview,
  type IntradayReviewOutput,
  type IntradayWatchStatus,
  type ReadingCardKey,
  type ReadingFactGroup,
  type ReadingFactSource,
  type ReadingsBlock,
  type ChartSeriesBlock,
  type VerdictStatus,
  type VerdictHorizon,
  type VerdictDirection,
  type VerdictInstrument,
  type PriceBasis,
  type PriceConfirmation,
  type InvalidationCondition
} from './contracts/verdictRecord'
export {
  MARKET_OPEN_DAILY_OPEN_TRIGGER_KEY,
  MARKET_OPEN_INTRADAY_REVIEW_TRIGGER_KEY,
  MARKET_OPEN_INTRADAY_EVENT_GROUP_PREFIX,
  MARKET_OPEN_INTRADAY_TRIGGER_EVENT_PREFIX,
  LEGACY_SESSION_OPEN_TRIGGER_KEYS,
  isLegacySessionOpenTriggerKey,
  intradayEventGroupIdOf,
  intradayTriggerEventKeyOf,
  reviewIdOfIntradayRun
} from './contracts/triggerKeys'
export { validateSessionOpenOutput } from './analysis/sessionOpenValidate'
export { marketOpenSessionSlotChangeHash } from './analysis/sessionSlotSignificance'
export { buildSessionOpenWorkRecord } from './analysis/sessionOpenWorkRecord'

export * from './analysis/analysisOutputValidator'
