/**
 * market-open 的浏览器/纯值入口：只导出不依赖 node 的纯函数与类型。
 *
 * 供其他能力在运行时入口之外引用纯规则，避免为了一个纯函数把整个能力运行时入口拖进模块图。
 */
export {
  conditionSentenceOf,
  conditionTriggerPhraseOf,
  observedValueLabelOf,
  readingDisplayNameOf,
  type ConditionSentenceLanguage,
  type ResolvedConditionForSentence,
  type ConditionLevelsForSentence
} from './contracts/conditionSentence'
export {
  intradayAnomalyRules,
  intradayRuleEnabled,
  INTRADAY_ANOMALY_RULES_VERSION
} from './contracts/anomalyRules'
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
export { intradayAnomalySentenceOf, intradayAnomalyLinesOf } from './records/intradayAnomalySentence'
export {
  slotDedupeDay,
  slotInstantAtOrBefore,
  slotInstantsWithin,
  type SessionSlotInstant
} from './jobs/sessionSlotCoverage'

export {
  MARKET_OPEN_DAILY_OPEN_TRIGGER_KEY,
  MARKET_OPEN_INTRADAY_REVIEW_TRIGGER_KEY,
  LEGACY_SESSION_OPEN_TRIGGER_KEYS,
  isLegacySessionOpenTriggerKey,
  MARKET_OPEN_INTRADAY_EVENT_GROUP_PREFIX,
  MARKET_OPEN_INTRADAY_TRIGGER_EVENT_PREFIX,
  intradayEventGroupIdOf,
  intradayTriggerEventKeyOf,
  reviewIdOfIntradayRun
} from './contracts/triggerKeys'
export {
  INTRADAY_CHECK_CATEGORIES,
  READING_CARD_KEYS,
  lateMinutesOf,
  marketOpenRecordIdOf,
  verdictExpiresAtOf,
  verdictStatusOf,
  VERDICT_HORIZONS,
  VERDICT_STATUSES,
  type IntradayCheckCategory,
  type IntradayWatchStatus,
  type ReadingCardKey,
  type ReadingFactGroup,
  type ReadingFactSource,
  type ReadingsBlock,
  type RecordRevision,
  type InstrumentVerdict,
  type VerdictStatus
} from './contracts/verdictRecord'
