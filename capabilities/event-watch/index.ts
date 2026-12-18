/**
 * event-watch 能力（丑牛 · 事件监听台）的公开入口。
 *
 * 迁移中（G11-2）：日历事件四件与 `ui/blsIcs` 已搬入；
 * `capability.manifest.ts` 与 lead agent 后补。UI 经渲染层入口 `@capabilities/event-watch/ui` 取，
 * 运行时入口不导出 `.tsx`/CSS（主进程与渲染层分开）。
 */
export {
  createMarketEventJsonStorage,
  createMarketEventStore,
  type MarketEventStorage
} from './application/marketEventStore'
export {
  officialCalendarFeedsAvailability,
  officialCalendarSourceIds,
  type CalendarOfficialFeedsAvailability,
  type OfficialCalendarFeedView
} from './application/officialCalendarAvailability'
export { compareIsoTime, isValidIsoTime } from './application/isoTimeOrder'
export {
  emitCalendarStreamLine,
  emitEventLandings,
  notifyCalendarRefreshFailure,
  registerCalendarNotifyPort,
  registerEventLandedPort,
  registerPolicyPathLinkPort,
  registerStreamLinePort,
  requirePolicyPathLinkPort,
  resetCalendarPortsForTest,
  type CalendarNotifyPort,
  type CalendarRefreshFailureNotice,
  type EventLandedPort,
  type MacroEventLandingPortShape,
  type PolicyPathLinkPort,
  type StreamLinePort
} from './application/calendarPorts'
export {
  createEmptyMarketEventState,
  normalizeMarketEvent,
  type EventMatch,
  type EventRelevanceKind,
  type IntelligenceTimelineFilter,
  type IntelligenceTimelineItem,
  type IntelligenceTimelinePage,
  type IntelligenceTimelineQuery,
  type MarketEventCategory,
  type MarketEventDirection,
  type MarketEventSourceTrust,
  type MarketEventState,
  type NormalizedMarketEvent,
  type NormalizedMarketEventImpact
} from './schema/marketEvent'
export {
  BLS_RELEASE_CALENDAR_CAVEAT,
  BLS_RELEASE_HOUR_UTC,
  BLS_RELEASE_MINUTE_UTC,
  resolveBlsReleaseTime
} from './adapters/metricParsers/blsReleaseCalendar'
export * from './contracts/calendarConsensus'
export * from './contracts/calendarEventMetricKeys'
export * from './contracts/calendarFactMetrics'
export * from './contracts/calendarReaderEnteredFacts'
export * from './contracts/economicCalendarQueryContracts'
export type { SafeMacroCalendarProviderView } from './contracts/macroCalendarProviderContracts'
export * from './contracts/macroCalendarReleaseIdentity'
export * from './contracts/marketCalendarEventContracts'
export * from './contracts/marketCalendarPageFieldContracts'
export * from './contracts/marketCalendarPageShape'
export * from './contracts/marketCalendarQueryContracts'
export * from './contracts/marketCalendarShapeDiagnostics'
export * from './contracts/marketCalendarSurprise'
export * from './contracts/marketCalendarWriteFailureContract'
export * from './schema/macroCalendarContracts'
export * from './schema/marketCalendarEventIdentity'
export * from './schema/marketCalendarPeriodKey'
export * from './schema/marketCalendarPeriodProvenance'
export * from './schema/narwhalReleaseContracts'

// ---- E2: standard table, storage and rendering (moved from macro-calendar) ----
export { formatIndicatorCardDeviation, formatIndicatorCardValue, macroIndicatorDeviation } from './contracts/macroIndicatorCardDisplay'
export { StandardProjectionReadError, projectStandardValues, readStandardProjectionFrom } from './macro-calendar/0xrouter-calendar/marketCalendarStandardProjection'
export type { StandardProjectionLookup } from './macro-calendar/0xrouter-calendar/marketCalendarStandardProjection'
export { calendarEventDraft, calendarIdentity, calendarRecord, calendarText, parseCalendarEnvelope, zeroXRouterCalendarParserPolicy } from './macro-calendar/0xrouter-calendar/marketCalendarStorageContracts'
export type { ZeroXRouterCalendarDescriptor, ZeroXRouterCalendarLocale, ZeroXRouterCalendarParseResult, ZeroXRouterDisplayValue } from './macro-calendar/0xrouter-calendar/marketCalendarStorageContracts'
export { createMarketCalendarStorageQueries, operationGuard } from './macro-calendar/0xrouter-calendar/marketCalendarStorageQueries'
export type { MarketOperationControl } from './macro-calendar/0xrouter-calendar/marketCalendarStorageQueries'
export { ensureMarketCalendarObservationState, ensureRevisionImportanceNullable, marketCalendarRetentionPolicy, readMarketCalendarBilling, reclaimMarketCalendarStorage } from './macro-calendar/0xrouter-calendar/marketCalendarStorageReclaim'
export { MarketCalendarDataOnlySnapshotPolicy, captureMarketStorageSnapshot } from './macro-calendar/0xrouter-calendar/marketCalendarStorageSnapshot'
export { MarketStorageFailure, exact, instant, marketCalendarEffectiveLogicalBytes, marketCalendarObservationStateFields, marketScope, metadata, prepareMarketCollection, reject, zeroXRouterCalendarStoragePolicy } from './macro-calendar/0xrouter-calendar/marketCalendarStorageValidation'
export type { MarketCapacity, MarketCollectionContext, MarketRow } from './macro-calendar/0xrouter-calendar/marketCalendarStorageValidation'
export { calendarImportanceGradeForRow, calendarImportanceRows, eventInstantKindOf, gradeCalendarEvent, jurisdictionOf, linkedCalendarImportance } from './macro-calendar/calendarEventImportance'
export type { CalendarImportanceRow } from './macro-calendar/calendarEventImportance'
export { calendarFeedRegistry, collectingCalendarFeedIds } from './macro-calendar/calendarFeedRegistry'
export { planCalendarStandardValueMerge, recordCalendarStandardValueAudit } from './macro-calendar/calendarStandardValueMerge'
export { auditStandardWriteRecords, calendarStandardWriterVisibility, createCalendarStandardWriteLayer, createJsonFileCalendarStandardWriteStorage, isCurrentWriteFailure, latestCurrentWriteFailure, migrateLegacyWriteFailures, seedStandardWriteRecords } from './macro-calendar/calendarStandardWriteLayer'
export type { CalendarStandardWriteLayer, CalendarStandardWriterId } from './macro-calendar/calendarStandardWriteLayer'
export { coreIndicatorOfficialLegExceptions, gateSourceIdByProviderId, valueSourcesForMetric } from './macro-calendar/coreIndicatorValueSources'
export type { CoreIndicatorValueSource } from './macro-calendar/coreIndicatorValueSources'
export { applyOfficialYoY, createFredObservationsFetcher, fredSeriesFor, readFredIndicatorYoY, readFredObservationForPeriod, readFredSeriesByPeriod } from './macro-calendar/fredIndicatorYoY'
export type { FredObservationsFetcher, FredYoYReading } from './macro-calendar/fredIndicatorYoY'
export { calendarValueKey, resolveCalendarManualValues } from './macro-calendar/macroCalendarManualValues'
export { createCalendarMonthLevelProviders, optionsExpiryDaysForMonth, optionsExpiryDaysOf, optionsExpirySourceState, withMonthLevelFields } from './macro-calendar/macroCalendarMonthLevelProviders'
export type { CalendarMonthLevelProviders } from './macro-calendar/macroCalendarMonthLevelProviders'
export { getMacroCalendarReleaseValueMapping, macroCalendarReleaseValueMappings } from './macro-calendar/macroCalendarReleaseValueMappingPolicy'
export { sourceIdentityDisplayNames } from './macro-calendar/macroCalendarSourceIdentityNames'
export { isCalendarValueKey, macroCalendarValueOverridePolicy } from './macro-calendar/macroCalendarValueKey'
export { createMacroCalendarValueOverrideCache, createMacroCalendarValueOverrideJsonStorage, createMacroCalendarValueOverrideStore } from './macro-calendar/macroCalendarValueOverrideStore'
export type { MacroCalendarValueOverride, MacroCalendarValueOverrideStore, MacroCalendarValueOverrides } from './macro-calendar/macroCalendarValueOverrideStore'
export { parseWebBackfillJson } from './macro-calendar/macroCalendarWebBackfillValues'
export type { CalendarWebBackfillByMeasure, CalendarWebBackfillMeasure } from './macro-calendar/macroCalendarWebBackfillValues'
export { MACRO_INDICATOR_CARD_KEYS, applyBackupExpectation, legacyIndicatorIdsByMetricKey, narwhalMeasuresByMetricKey, resolveMacroIndicatorFacts } from './macro-calendar/macroIndicatorCardFacts'
export type { MacroIndicatorBackupExpectation, MacroIndicatorBackupExpectationRejection, MacroIndicatorCardFact, MacroIndicatorCardGap, MacroIndicatorCardKey, MacroIndicatorCardRow } from './macro-calendar/macroIndicatorCardFacts'
export { MACRO_INDICATOR_GROUPS, MACRO_INDICATOR_RETIRED_METRIC_KEYS, macroIndicatorCardRowKind } from './macro-calendar/macroIndicatorCardGroups'
export type { MacroIndicatorRowKind } from './macro-calendar/macroIndicatorCardGroups'
export { calendarNamesFor, eventTypeNameByCode, localizedPairFor, measureNameByMeasure, nameByMetricKey, nameForMetricKey, registeredSourceIdentityName } from './macro-calendar/marketCalendarCodeNames'
export type { UsMetricCode } from './macro-calendar/marketCalendarCodeNames'
export { codeTableReasonSets, marketCalendarCodeTable, validateCodeTableRows } from './macro-calendar/marketCalendarCodeTable'
export type { CodeTableRow, PendingReason } from './macro-calendar/marketCalendarCodeTable'
export { marketCalendarCountryAliases, marketCalendarCountryCodeExceptions } from './macro-calendar/marketCalendarCountryAliases'
export { marketCalendarCountryCodeTable } from './macro-calendar/marketCalendarCountryCodeTable'
export { countryCodeOfName } from './macro-calendar/marketCalendarCountryNameCodes'
export { marketCalendarCountrySourceMappings } from './macro-calendar/marketCalendarCountrySourceMappings'
export { marketCalendarCountryNames, marketCalendarEventTypeDisplayNames, marketCalendarMetricDisplayNames } from './macro-calendar/marketCalendarDisplayNameTables'
export { eventCodeBySourceType } from './macro-calendar/marketCalendarEventCodeTable'
export { zeroXRouterEventIdentities } from './macro-calendar/marketCalendarEventIdentities'
export { germanSourceMetricMappings } from './macro-calendar/marketCalendarGermanSourceMappings'
export { isUnknownCountryCode, narwhalCanonicalIdentityKey, narwhalSourceEventIdForIdentity, toAlpha2Country, toAlpha3Country, zeroXRouterCanonicalIdentity, zeroXRouterIndicatorIdentities } from './macro-calendar/marketCalendarMetricIdentity'
export type { MarketCalendarCanonicalIdentity } from './macro-calendar/marketCalendarMetricIdentity'
export { marketCalendarTierByMetricKey, tierOfMetricKey } from './macro-calendar/marketCalendarMetricTiers'
export { narwhalMeasureMetricKeys } from './macro-calendar/marketCalendarNarwhalMeasureKeys'
export { calendarNumericJsonFor, calendarNumericJsonFromSourceValues, calendarNumericStateOf } from './macro-calendar/marketCalendarNumericParse'
export type { CalendarNumericField, CalendarNumericSourceValue, CalendarNumericState, CalendarNumericUnit } from './macro-calendar/marketCalendarNumericParse'
export { calendarNumericUnitHintForMetricKey } from './macro-calendar/marketCalendarNumericUnits'
export { derivePublishWindow, derivePublishWindows } from './macro-calendar/marketCalendarPublishWindow'
export { releaseGroupOfEvent, releaseGroupOfMetricKey, releaseGroupPrimaryCode } from './macro-calendar/marketCalendarReleaseGroupAliases'
export { isPolicyRateDecisionKey, isReleasePrimaryMetricKey, marketCalendarReleaseGroupByMetricKey, marketCalendarReleaseGroupPrimary, marketCalendarTier1MetricKeys, tierOf } from './macro-calendar/marketCalendarReleaseGroups'
export { ensureReleaseStatusCheckExtended } from './macro-calendar/marketCalendarReleaseStatusMigration'
export { mergeSameSourceNameRows } from './macro-calendar/marketCalendarSameIdentityMerge'
export { correctSourceRecordedCountries } from './macro-calendar/marketCalendarSourceCountryCorrection'
export { periodFromSourceTitle } from './macro-calendar/marketCalendarSourcePeriodFromTitle'
export { normalizeSourcePeriods, normalizeSourcePeriodsByShape } from './macro-calendar/marketCalendarSourcePeriodMigration'
export { backfillStandardRowsFromObservations, readObservationWatermark, reportWriteFailure } from './macro-calendar/marketCalendarStandardBackfill'
export type { StandardBackfillProviderId } from './macro-calendar/marketCalendarStandardBackfill'
export { backfillStandardRowsFromObservationsInBatches, standardBackfillBatchPolicy } from './macro-calendar/marketCalendarStandardBackfillBatches'
export { calendarStandardConservation } from './macro-calendar/marketCalendarStandardConservation'
export { dualWriteMeasureRows } from './macro-calendar/marketCalendarStandardDualWrite'
export { standardRowToMarketEvent, standardRowsToMarketEvents } from './macro-calendar/marketCalendarStandardEventAdapter'
export { createStandardMonthPageReader } from './macro-calendar/marketCalendarStandardMonthPage'
export { readNextReleaseForMetric, readStandardCalendarMonth } from './macro-calendar/marketCalendarStandardMonthRead'
export { calendarStandardTablePolicy } from './macro-calendar/marketCalendarStandardPolicy'
export { ensureCalendarStandardTables } from './macro-calendar/marketCalendarStandardSchema'
export { fillStandardSeriesIds } from './macro-calendar/marketCalendarStandardSeriesIdFill'
export { hasActualValue, recordCalendarUnmapped, upsertCalendarStandardRow } from './macro-calendar/marketCalendarStandardTable'
export type { CalendarReleaseStatus, CalendarStandardRow, CalendarUnmappedReason } from './macro-calendar/marketCalendarStandardTable'
export { decisionEventMetricKeyForTitleKey, filterVisibleByTier, isDecisionEventMetricKey, tierVisibilityPolicy } from './macro-calendar/marketCalendarTierVisibility'
export { groupKeyOf, groupUnmappedByRelease } from './macro-calendar/marketCalendarUnmappedGrouping'
export { displayValueFromJson, valueObjectFromJson } from './macro-calendar/marketCalendarValueEncoding'
export { calendarValueRevisionPolicy, crossSourceConflictDecision, ensureCalendarValueRevisionTable, hashIncomingValues, inspectCalendarValueRevisions, readCalendarValueRevisions, recordCalendarValueRevision } from './macro-calendar/marketCalendarValueRevisionAudit'
export type { CalendarValueField } from './macro-calendar/marketCalendarValueRevisionAudit'
export { zeroXRouterSourceMetricMappings } from './macro-calendar/marketCalendarZeroXRouterSourceMappings'
export { feedByKind } from './macro-calendar/narwhal-calendar/narwhalCalendarDrafts'
export { narwhalObservationBatches, narwhalStandardRowInputsDetailed } from './macro-calendar/narwhal-calendar/narwhalCalendarObservationBatches'
export type { NarwhalCalendarBatch, NarwhalStandardRowInput } from './macro-calendar/narwhal-calendar/narwhalCalendarObservationBatches'
export { parseNarwhalCalendarPage } from './macro-calendar/narwhal-calendar/narwhalCalendarParser'
export type { NarwhalParsedRelease } from './macro-calendar/narwhal-calendar/narwhalCalendarParser'
export { narwhalPrimaryMetricBySeriesId } from './macro-calendar/narwhal-calendar/narwhalSeriesPrimaryMetric'
export { calendarDayNotePolicy } from './macro-calendar/narwhal-holidays/calendarDayNotesModel'
export type { CalendarDayNote, CalendarDayNoteStatus } from './macro-calendar/narwhal-holidays/calendarDayNotesModel'
export { calendarDayNotesAvailability, countCalendarDayNotesWithoutName, loadUsEquityTradingDayClosures, readCalendarDayNoteFetchStates, readCalendarDayNotes, recordCalendarDayNoteFetch, writeCalendarDayNotes } from './macro-calendar/narwhal-holidays/calendarDayNotesStore'
export { aggregateOptionsExpiries, aggregateOptionsExpiryDays, optionsExpirySnapshotPolicy, readOptionsExpirySourceMonths } from './macro-calendar/options-expiry/optionsExpiryAggregator'
export type { OptionsExpiryCurrency, OptionsExpiryPeriodRow, OptionsExpiryRoundSummary, OptionsExpirySnapshot, OptionsExpirySnapshotState, OptionsExpirySourceMonth } from './macro-calendar/options-expiry/optionsExpiryAggregator'
export { purgeOptionsExpiryDays, readOptionsExpiryDayRows, readOptionsExpiryRoundRows, readOptionsExpiryRounds, writeOptionsExpiryRound } from './macro-calendar/options-expiry/optionsExpiryDaysStore'
export { readOptionsExpiryPageEntries } from './macro-calendar/options-expiry/optionsExpiryPageRead'
export { lastFridayOfMonth, optionsExpiryDates, optionsExpiryScheduleDifferenceLine, optionsExpiryScheduleDifferences, optionsExpirySchedulePolicy, writeOptionsExpirySchedule } from './macro-calendar/options-expiry/optionsExpirySchedule'
export { significanceForRound } from './macro-calendar/options-expiry/optionsExpirySignificance'
export type { ExpirySignificanceRow } from './macro-calendar/options-expiry/optionsExpirySignificance'
export { readCalendarCodeTable } from './macro-calendar/rendering/marketCalendarCodeTableRead'
export type { CodeTableRead, CodeTableReadRow } from './macro-calendar/rendering/marketCalendarCodeTableRead'
export { readCalendarEventIndex } from './macro-calendar/rendering/marketCalendarEventIndexRead'
export type { CalendarEventIndexRead, CalendarEventIndexRow } from './macro-calendar/rendering/marketCalendarEventIndexRead'
export { countryNameOf, readCalendarEventList } from './macro-calendar/rendering/marketCalendarEventListRead'
export type { CalendarEventListRead, CalendarEventRow } from './macro-calendar/rendering/marketCalendarEventListRead'
export { readEventSourceWrites } from './macro-calendar/rendering/marketCalendarEventSourceWritesRead'
export type { EventSourceWriteRow, EventSourceWritesRead } from './macro-calendar/rendering/marketCalendarEventSourceWritesRead'
export { officialSourceStateFor, readCalendarMappingRules } from './macro-calendar/rendering/marketCalendarMappingRulesRead'
export type { MappingRulesRead, OfficialPageState, UnmappedSourceIdRow } from './macro-calendar/rendering/marketCalendarMappingRulesRead'
export { listUnmappedCalendarObservationsForRendering } from './macro-calendar/rendering/marketCalendarUnmappedMonthRead'
export type { UnmappedCalendarMonthRead, UnmappedCalendarObservation } from './macro-calendar/rendering/marketCalendarUnmappedMonthRead'
export { officialSourceStateWithOverride } from './macro-calendar/rendering/officialSourceResolve'
export { tradingDayBasis } from './macro-calendar/usEquityTradingDayClosures'
export type { UsEquityTradingDayClosures } from './macro-calendar/usEquityTradingDayClosures'
