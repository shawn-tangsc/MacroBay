/**
 * 统一数据源管理的公开入口：能力包与产品都只从这里调用。
 * 源登记（目录、provider 注册、日历 feed）与后续的源框架治理都经这一处导出。
 */
export * from './application/narwhalSourcePolicy'
export * from './application/providerLinks'
export * from './application/providerRegistryTypes'
export * from './application/providerSites'
export * from './application/sourceRetirementPolicy'
export * from './application/zeroXRouterSourcePolicy'
export * from './schema/intelligenceSource'
export * from './schema/intelligenceLayer'

export type {
  IntelligenceSourceAdapter,
  IntelligenceSourceCollectInput,
  IntelligenceSourceCollectOutcome,
  IntelligenceSourcePartialFailure,
  NormalizedIntelligenceItemDraft,
  ParsedIntelligenceRecord
} from './adapters/sourceAdapter'
export type { CellEnabledClient } from './contracts/cellEnabled'
export type { CellEnabledStore } from './application/cellEnabledStore'
export type { IntelligenceArchiveService } from './application/intelligenceArchiveService'
export type { RawRecordStore } from './application/rawRecordStore'
export type { RawRecordDeleteResult } from './application/rawRecordDeletion'
export type { PipelineRawRecordPurgeResult } from './application/intelligencePipelineWrite'
export type { SourceStaleReason } from './application/sourceStaleness'
export type { ZeroXRouterBodyTransportResult, ZeroXRouterTransportRejectionStage } from './application/zeroXRouterHttpTransport'
export type { BatchFailureReason } from './contracts/intelligenceTranslationFailure'
export type { BarRetentionCutoffs } from './retention/barRetention'
export type { MetricComparisonBasis, MetricEventKind, MetricSurpriseDirection, MetricIntelligenceEventDraft } from './schema/intelligenceMetricEvent'
export type { AppendRawRecordInput, IgnoredRawRecordAudit, IntelligenceItemRevision, RawIntelligenceRecord, SafeRawRecordSummary } from './schema/intelligenceRecord'
export type { IntelligenceTranslationRecord, IntelligenceTranslationSettings, IntelligenceTranslationStatus, IntelligenceTranslationTargetLocale, SafeIntelligenceTranslationSettings, SafeTranslationDisplayText, SafeTranslationJobSummary, SafeTranslationModuleStatus, SafeTranslationStatus, TranslateIntelligenceItemsJobInput } from './schema/intelligenceTranslation'
export * from './schema/intelligenceRelevanceScope'
export type { ReadPayloadBytesResult, ReadPayloadResult, WriteVerifiedPayloadResult } from './storage/contentAddressedPayloads'
export type { IntelligenceCredentialStore } from './store/intelligenceCredentialStore'
export type { IntelligenceRuntimeStateHistoryStorage } from './store/intelligenceRuntimeStateHistoryStorage'
export type { IntelligenceRuntimeStateStorage } from './store/intelligenceRuntimeStateStorage'
export type { IntelligenceTranslationStorage } from './store/intelligenceTranslationStorage'
export { buildBinanceListQueryUrl, buildBinanceRequestHeaders, isBinanceHtmlSource, parseBinanceArticleListResponse } from './adapters/binanceAnnouncementsParser'
export { buildGithubReleaseDedupeKey, parseGithubReleasePayload, parseGithubReleasesResponse } from './adapters/githubReleasesParser'
export { htmlPagePollerAdapter } from './adapters/htmlPagePoller'
/** 币种符号归一（基础资产提取）：持仓解析器（derivatives）与行情解析器（market-watch）共用的纯函数。 */
export { extractBaseAsset } from './adapters/metricParsers/extractBaseAsset'
export { intelligenceHttpRequest } from './adapters/intelligenceHttpClient'
export { metricRestApiAdapter } from './adapters/metricRestApiAdapter'
export { buildOkxAnnouncementsQueryUrl, buildOkxAnnouncementsRequestHeaders, isOkxAnnouncementsSource, normalizeOkxPublishedAt, parseOkxAnnouncementPayload, parseOkxAnnouncementsResponse } from './adapters/okxAnnouncementsParser'
export {
  registerMetricFetchTargetsResolver,
  resolveMetricFetchTargets,
  resolveRegisteredMetricFetchTargets,
  resetMetricFetchTargetsResolversForTests,
  type MetricFetchTarget,
  type MetricFetchTargetsResolution,
  type MetricFetchTargetsResolver
} from './adapters/resolveMetricFetchTargets'
export {
  registerMetricSourceParser,
  registeredMetricSourceParserOf,
  resetMetricSourceParserRegistryForTests,
  type MetricSourceParser,
  type MetricSourceParserPayloadMeta
} from './adapters/metricSourceParserRegistry'
export {
  registerMetricWindowSink,
  unregisterMetricWindowSink,
  metricWindowSinkKeys,
  dispatchMetricWindowSink,
  resetMetricWindowSinksForTests,
  type MetricWindowSink,
  type MetricWindowSinkInput
} from './application/metricWindowSinkRegistry'
export { restApiPollerAdapter } from './adapters/restApiPoller'
export { rssPollerAdapter } from './adapters/rssPoller'
export { statuspagePollerAdapter } from './adapters/statuspagePoller'
export { createCellEnabledStore } from './application/cellEnabledStore'
export { normalizeEventType } from './application/eventTypeNormalizer'
export { createIntelligenceArchiveService } from './application/intelligenceArchiveService'
export { chainSourceToggle } from './application/sourceToggleChain'
export { buildFixtureRawRecords } from './application/intelligencePipelineFixtureRecords'
export { buildSourceCollectionCheckpoint, formatSourceCheckpointPreview } from './application/intelligenceSourceCheckpoint'
export { buildTranslationCompactionPlan, translationRecordsBytes } from './application/intelligenceTranslationCache'
export { INTELLIGENCE_TRANSLATION_PROMPT_VERSION, buildItemTranslationFields, computeTranslationSourceHash, createDefaultTranslationSettings, createSafeEvidenceExcerpt, createTranslationGroupId, createTranslationId, findActiveTranslationRecord, markStaleTranslationsForSource, needsTranslation, resolveEffectiveRevision, resolveItemSourceLanguage, resolveTargetLocale, shouldTranslateForReason, splitTranslationBatchBySource } from './application/intelligenceTranslationHelpers'
export { resolveTranslationModel } from './application/intelligenceTranslationModel'
export { createTranslationBatchTally, translationAutoOffConclusion } from './application/intelligenceTranslationOutcome'
export { buildTranslationSystemPrompt, buildTranslationUserPrompt, parseTranslationModelOutput } from './application/intelligenceTranslationPrompt'
export type {
  IntelligenceTranslationPipeline,
  IntelligenceTranslationPipelineCluster,
  IntelligenceTranslationPipelineItem,
  IntelligenceTranslationService,
  IntelligenceTranslationServiceDeps,
  IntelligenceTranslationSourceDefinition
} from './application/intelligenceTranslationService'
export { createIntelligenceTranslationService } from './application/intelligenceTranslationService'
export { KEYLESS_MAINTENANCE_SOURCES_DISABLED_MARKER, KEYLESS_SOURCES_ENABLED_MARKER, disableMaintenanceOnlyKeylessSources, migrateKeylessSourceDefaults } from './application/keylessSourceDefaultsMigration'
export { parseRecordForNormalization } from './application/normalizeRecordParsing'
export { normalizationBatchPolicy, selectNormalizationBatch, type NormalizationBatchSource } from './application/normalizationBatchSelection'
export { countStaleNewsRecords, describeNormalizeQueue, staleNewsRecordPolicy, staleReceivedRecordPolicy, type NormalizeQueueDiagnostics } from './application/normalizeQueueDiagnostics'
export { settleNormalizedRecord, type NormalizedRecordOutcome } from './application/normalizeRecordOutcome'
export { probeSourceConnection, type SourceConnectionProbeDeps, type SourceConnectionProbePorts, type SourceConnectionTestResult } from './application/sourceConnectivity'
export { createIntelligenceDataChangedEmitter, type DataChangedEmitterDeps, type DataChangedTarget } from './application/intelligenceDataChangedEmitter'
export { EMPTY_DATA_CHANGED_TARGET, createIntelligenceDataChangedTargetResolver, type DataChangedJobMapDeps } from './application/dataChangedJobMap'
export { REGISTERED_DATA_CHANGED_HANDLER_IDS, intelligenceDataChangedTarget } from './jobs/dataChangedJobMap'
export { registerIntelligenceDataChangedEvents } from './application/registerIntelligenceDataChanged'
export type { SourceCollectionStreamLine, SourceCollectionStreamLineDeps, SourceCollectionStreamOutcome } from './application/sourceCollectionStreamLine'
export { beginSourceCollectionStreamLine } from './application/sourceCollectionStreamLine'
export {
  NO_SOURCE_COLLECTION_STREAM_LINE_DEPS,
  createSourceCollectionStreamLineDeps,
  sourceCollectionActorOf,
  sourceCollectionNameOf
} from './application/sourceCollectionActor'
export { RAW_RECORD_RECOVERY_INTERVAL_MS, rawRecordRecoveryDefinition, registerRawRecordRecoveryJob, type RawRecordRecoveryDeps, type RawRecordRecoveryRegistration, type RawRecordRecoveryRunResult } from './application/rawRecordRecoveryJob'
export {
  INTELLIGENCE_RAW_RECORD_RECOVERY_JOB_TITLE,
  intelligenceRawRecordRecoveryJobDefinition,
  intelligenceRawRecordStartupRecoveryJobDefinition
} from './jobs/jobDefinitions'
export {
  registerIntelligenceJobs,
  type CapitalConditionsRefreshLog,
  type IntelligenceJobsDeps,
  type IntelligenceNewsSentimentJobDeps,
  type IntelligencePipelineJobTitleOf
} from './jobs/registerIntelligenceJobs'
export { normalizePublishedAt, stripCdata, stripHtmlFragments } from './application/publishedAtNormalizer'
export { createRawRecordStore } from './application/rawRecordStore'
export type { SourceCollectionCounts, SourceCollectionDeps, SourceCollectionResult } from './application/sourceCollectionRun'
export { EMPTY_SOURCE_COLLECTION_COUNTS, collectSourceOnce } from './application/sourceCollectionRun'
export type { IntelligencePipelineEnqueueIdentity } from './application/enqueueIntelligencePipelineJobs'
export { enqueueIntelligencePipelineJobs } from './application/enqueueIntelligencePipelineJobs'
export type { JobAwareSource, SourceJobOwnership } from './application/sourceJobRegistration'
export { EMPTY_SOURCE_JOB_OWNERSHIP, needsSourceJob, projectJobRegistration, sourceJobIds } from './application/sourceJobRegistration'
export type { SourceOwnedJobDefinition, SourceOwnedJobOwnership } from './application/sourceOwnedJobSchedules'
export { createSourceOwnedJobDefinitions, sourceOwnedJobSourceId, syncSourceOwnedJobSchedules } from './application/sourceOwnedJobSchedules'
export { resolveRevision } from './application/revisionResolver'
export { canonicalRuntimeFingerprint, sourceRuntimeEligibilityParityPolicy } from './application/runtimeFingerprint'
export { resolveSourceCapabilities } from './application/sourceCapabilities'
export { sourceDisplayNameFor } from './application/sourceDisplayNames'
export { isCollectionPresetValue, isExactProfile, isOptionalString, isOptionalStringArray } from './application/sourceProfileGuards'
export { SourceRequestGovernanceError, createSourceRequestGovernanceQueue } from './application/sourceRequestGovernance'
export { evaluateSourceStaleness, lastPublishedAtAdvanced, mergeNormalizeStreak, normalizeStreakFromCheckpoint, normalizeStreakUpdate, preserveLastPublishedAt, preserveNormalizeStreak, stalenessThresholdMs } from './application/sourceStaleness'
export { intelligenceSourceStartupRecoveryPolicy, startupRecoveryFailureIsolationPolicy } from './application/sourceStartupRecoveryPolicies'
export { V2_REQUIRED_LIVE_SOURCE_IDS } from './application/v2RequiredSources'
export { requestZeroXRouterCalendarJsonBody, requestZeroXRouterEtfFlowHistoryJson, requestZeroXRouterJson, requestZeroXRouterJsonBody } from './application/zeroXRouterHttpTransport'
export { BATCH_FAILURE_REASONS, TRANSLATION_AUTO_OFF_REASON_CODE, countTranslationFailure, dominantTranslationFailure, settledTranslationFailures, translationFailureKindOf, translationReasonDistribution, translationRunReasonCode } from './contracts/intelligenceTranslationFailure'
export { barRetentionCutoffs, barRetentionPolicy } from './retention/barRetention'
export { contentAddressedPayloadPolicy, payloadBytesHash, payloadHash, readPayload, readPayloadBytes, resolvePayloadDirectory, writeVerifiedPayload, writeVerifiedPayloadBytes } from './storage/contentAddressedPayloads'
export { createInMemoryIntelligenceCredentialStorage, createIntelligenceCredentialJsonStorage, createIntelligenceCredentialStore, defaultIntelligenceCredentialRef } from './store/intelligenceCredentialStore'
export { createIntelligenceRuntimeStateHistoryJsonStorage, readIntelligenceRuntimeStateHistorySync } from './store/intelligenceRuntimeStateHistoryStorage'
export { createIntelligenceRuntimeStateJsonStorage, readIntelligenceRuntimeStateSync } from './store/intelligenceRuntimeStateStorage'
export { createInMemoryIntelligenceTranslationStorage, createIntelligenceTranslationJsonStorage } from './store/intelligenceTranslationStorage'
export { createRawRecordJsonStorage, readRawRecordSnapshotSync } from './store/rawRecordStorage'



export type { IntelligencePipelineHealth, SourceStaleMeasurements } from './application/pipelineHealth'
export type { SourceConfigFact, SourceHealthFact } from './application/sourceProjection'
export type { AgentView, PanelView, ProviderView, SettingsView, SourceHealthMarker, SourceHealthState, SourceView } from './application/sourceViewTypes'
export { buildPipelineHealthSnapshot } from './application/pipelineHealth'
export { agentView, countAgentGroups, countAgentSources, isFailingHealthState, panelCount, panelView, providerCount, providerHealthMarker, providerHealthState, settingsView, sourceConfigSurface, sourceHealthMarker, sourceHealthState } from './application/sourceProjection'
export type {
  CalendarOfficialFeedsAvailability,
  CalendarOfficialFeedsProjectionPort,
  SourceProjectionInputParts,
  SourceProjectionInput,
  SourceSiteDefinition
} from './application/sourceProjectionInput'
export { buildSourceProjectionInput } from './application/sourceProjectionInput'
export {
  configureDataSourcesServicePorts,
  configureDataSourcesRuntime,
  dataSourcesReadPorts,
  dataSourcesRuntime,
  dataSourcesRuntimeConfigured,
  withDataSourcesSyncAudit,
  SOURCE_REGISTRY_READ_PORT,
  type DataSourcesReadPorts,
  type DataSourcesRuntimeLifecycle,
  type DataSourcesServicePorts,
  type DataSourcesSourceCredentialsPort,
  type DataSourcesRuntime,
  type DataSourcesRuntimePorts
} from './application/dataSourcesRuntime'

export type { CredentialProbeFailureCode } from './schema/credentialProbeFailureCode'
export type { CredentialProbeOutcome } from './contracts/credentialProbe'
export type { IntelligenceSourceFreshnessStatus, SafeConnectionTestResult, SafeCredentialProviderConnectionResult, SafeCredentialSaveResult, SafeCredentialTestResult, SafeIntelligenceSourceDefinition, SafeIntelligenceSourceDetailView, SafeIntelligenceSourceHealthView, SafeIntelligenceSourcesPageState, SafeReplayWindowResult, SafeRunNowResult, SafeSourceScheduleRule, SafeZeroXRouterConnectionResult, SaveIntelligenceSourceProfileInput } from './schema/intelligenceSourcesContracts'
export { DASHBOARD_SOURCE_CONNECTION_IPC_METHOD, dashboardSourceSurfacePolicy, resolveConnectivityStatus, resolveSourceFreshnessStatus, sanitizeSafeView, toSafeHealthView } from './schema/intelligenceSourcesContracts'
export { registerDashboardSourceConnectionIpc } from './ipc/registerDashboardSourceConnectionIpc'
export { registerCellEnabledIpc, parseCellEnabledWrite, parseCellSelectionWrite } from './ipc/registerCellEnabledIpc'
export {
  registerIntelligenceSourcesIpc,
  type IntelligenceSourcesIpcHooks,
  type IntelligenceSourcesIpcService
} from './ipc/registerIntelligenceSourcesIpc'

export type { SourceProfileStore } from './application/sourceProfileStore'
export { INTELLIGENCE_DEFAULT_USER_AGENT, IntelligenceSourceFetchError, applySourceCredential, createIntelligenceFetchText, executeIntelligenceFetchTarget } from './adapters/intelligenceHttpFetch'
export { materializeDefaultSourceProfiles } from './application/defaultSourceProfiles'
export { validateIntelligenceCredential } from './application/intelligenceCredentialValidation'
export { createInMemoryProfileStorage, createProfileJsonStorage, createSourceProfileStore } from './application/sourceProfileStore'
export { blocksProductionCollection, createDefaultSourceProfile, hasProductOwnedCollection, resolveAndValidateRuntimeConfig, resolveMonitoredSymbols, resolveRuntimeConfig, resolveSafeDashboardSourceScheduleRule } from './application/sourceRuntimeConfig'
export {
  registerSourceConfigParser,
  resolveRegisteredSourceConfigParser,
  resetSourceConfigParsersForTests,
  type SourceConfigParser,
  type SourceConfigParserInput,
  type SourceConfigParserResult
} from './application/sourceConfigParserRegistry'
export { probeZeroXRouterConnection } from './application/zeroXRouterConnectionProbe'

export {
  auditSourceRegistries,
  reportSourceSiteUsage,
  type CatalogView,
  type ProviderSourceView,
  type CalendarFeedView,
  type RegistryAuditFinding,
  type RegistryAuditInput,
  type SourceSiteUsageReport
} from './application/sourceRegistryConsistency'

export {
  createRawRecordRetentionTarget,
  logRawRecordRetention,
  rawRecordRetentionPolicy,
  type RawRecordRetentionRun
} from './retention/rawRecordRetention'
export type { MarketHistoryRetentionResult, RetainedStore } from './retention/retainedStore'
export { createMarketHistoryRetention, marketHistoryRetentionPolicy, registerMarketHistoryRetentionJob, type MarketHistoryRetentionSummary } from './retention/marketHistoryRetentionJob'
export {
  logRetentionStoreSkip,
  registerMarketRetention,
  type RegisterMarketRetentionInput,
  type RetentionStoreId,
  type RetentionStoreSkip
} from './retention/marketRetentionRegistration'

export * from './contracts/syncRunRecords'
export { createSyncAuditStore, createSyncAuditStoreIfAvailable, syncAuditPolicy, type SyncAuditStore } from './audit/syncAuditStore'
export { withSyncAudit } from './audit/syncAuditRecorder'
export { projectDailyAggregates } from './audit/syncRunAggregation'
export { projectSyncAudit, projectSyncRun, projectSyncRuns, syncRunHandlerCatalog, type SyncRunAnalysisLookup } from './audit/syncRunProjection'
export { registerSyncRunIpc, type SyncRunAnalysisSource } from './ipc/registerSyncRunIpc'
export { registerIntelligenceTranslationIpc, type IntelligenceTranslationIpcModule, type IntelligenceTranslationIpcService } from './ipc/registerIntelligenceTranslationIpc'

export { isAcceptedConnectionResult, isAcceptedCredentialSave } from './application/configView/intelligenceCredentialResultPolicy'
export { credentialVerificationLine, failureSentenceOf, type ConnectionFeedback, type VerificationLineTone } from './application/configView/connectionFailureSentence'
export { offersConnectionTest, PROVIDER_NOTICE_KEYS, type ProviderDetailLabels } from './application/configView/providerDetailContract'
export { providerSwitchBlock, type ProviderSwitchBlock } from './application/configView/providerSwitchBlock'
export { catalogMarkerClass, HEALTH_STATE_LABEL_KEYS, healthStateBadge, sourceHealthTone, type SourceHealthTone } from './application/configView/sourceHealthTone'
export { staleReasonLines, type StaleReasonSource } from './application/configView/staleReasonLines'
export { frequencyReadoutView, readSourceCadence, type FrequencyNext, type FrequencyReadoutInput, type FrequencyReadoutView, type SourceCadenceReadout } from './application/configView/sourceCadence'
export type { CollectionPolicyLabels, CollectionPolicyNotConfigurable } from './application/configView/collectionPolicyLabels'
export type * from './contracts/sourcesUiPorts'
export type { SourceCatalogReader, SourceItemReader } from './application/sourceRegistryPorts'
export { RETIRED_ANALYSIS_TABLES, retireLegacyAnalysisTables, type LegacyRetirementReport } from './store/legacyTableRetirement'

export { defaultEventFamily, defaultImpactScopes, inferDataDomain, inferIntelligenceLayer, inferReliabilityTier } from './application/sourceCatalogMetadata'
export {
  attachSourceApplicability,
  DEFAULT_SOURCE_APPLICABILITY,
  listCatalogApplicabilitySeeds,
  resolveSourceApplicability,
  type SourceApplicabilitySeeds
} from './application/sourceCatalogApplicability'
export { createSourceCatalogEntryFactory } from './application/sourceCatalogEntryFactory'
export { createConfiguredProviderRegistry, createProviderRegistry, type ProviderRegistry, type ProviderRegistryInput } from './application/providerRegistry'
export {
  allSources,
  configuredProviderRegistry,
  configuredSourceProjectionInput,
  getAgent,
  getPanel,
  getProvider,
  getSource,
  sourceCatalogReader,
  sourceItemReader
} from './application/configuredSources'
export { createSourceRegistryReaders, type SourceRegistryReaders } from './application/sourceRegistryPorts'
export { configureSourceServices, registerSourceServiceDefaults, requireSourceServiceDefaults, sourceServices, type SourceServiceDefaults } from './application/sourceServices'
export * from './contracts/jobIds'
export {
  DATA_SOURCES_NOTIFICATION_EVENT_IDS,
  DATA_SOURCES_PRODUCT_ID
} from './contracts/notificationEventIds'
export { dataSourcesNotificationEvents } from './notifications/events'

export { planIntelligenceReevaluation, type IntelligenceReevaluationPlan, type IntelligenceReevaluationTrigger } from './application/intelligenceReevaluation'
export { createIntelligenceReplayService, type IntelligenceReplayPipeline, type IntelligenceReplayService, type IntelligenceReplaySummary } from './application/intelligenceReplayService'
export { readHealth, type SourceHealthReaderDeps, type SourceHealthView } from './application/sourceHealthReader'
export {
  createIntelligenceSourcesService,
  type IntelligenceSourcesService
} from './application/intelligenceSourcesService'
export type {
  IntelligenceSourcesPipelinePort, IntelligenceSourcesServiceDeps, SourceWriteFailureViewLike
} from './application/intelligenceSourcesTypes'
export { createDefaultProfileForDefinition } from './application/intelligenceSourcesConfigSurface'

export * from './application/sourceAgentProjection'
export {
  handleGetOperationsHealth,
  handleGetSourceDetail,
  handleListIntelligenceSources,
  type ReadSourceHandlerDeps,
  type SourceHealthOperations,
  type SourceReadHandlerSourcesPort
} from './application/sourceReadHandlers'
export {
  handleConfigureTranslation,
  type TranslationWriteHandlerDeps
} from './application/translationWriteHandlers'
export {
  handleConfigureIntelligenceSource,
  handleOperateIntelligenceSource,
  handleRequestSourceCredential,
  type SourceWriteHandlerDeps,
  type SourceWriteServicePort
} from './application/sourceWriteHandlers'
export {
  configureIntelligenceSourceInputSchema,
  configureIntelligenceSourceOutputSchema,
  configureTranslationInputSchema,
  configureTranslationOutputSchema,
  dataSourcesWriteActionRules,
  operateIntelligenceSourceInputSchema,
  operateIntelligenceSourceOutputSchema,
  requestSourceCredentialInputSchema,
  requestSourceCredentialOutputSchema
} from './tools/sourceToolSchemas'
export {
  configureIntelligenceSourceTool,
  configureTranslationTool,
  operateIntelligenceSourceTool,
  requestSourceCredentialTool
} from './tools/sourceToolDeclarations'
export {
  handleConfigureIntelligenceSourceTool,
  handleConfigureTranslationTool,
  handleOperateIntelligenceSourceTool,
  handleRequestSourceCredentialTool,
  setDataSourcesToolPorts,
  type DataSourcesToolPorts
} from './tools/sourceToolHandlers'

export { createDashboardSourceConnectionService, dashboardSourceConnectionPolicy, type DashboardSourceConnectionService, type DashboardSourceConnectionServiceDeps, type DashboardSourceConnectionTransportPolicy } from './application/dashboardSourceConnectionService'

export { createSourceRuntimeOrchestrator, intelligenceCollectJobId, intelligenceWorkerId, type SourceRuntimeOrchestrator } from './application/sourceRuntimeOrchestrator'

export { enqueueTranslationBatches, type TranslationQueueOwner } from './application/intelligenceTranslationQueue'

export {
  NEWS_SILENCE_MS,
  SOURCE_ISSUE_FAILURE_THRESHOLD,
  WEEKDAY_SILENCE_MS,
  WEEKEND_SILENCE_MS,
  createSourceIssueNotifier,
  decideSourceIssue,
  decideSourceIssues,
  isWeekendIn,
  notifySourceIssueForSource,
  resolveSilenceWindow,
  silenceHoursBySource,
  silenceWindowFor,
  sourceNoticeActions,
  sourceNoticeDeeplink,
  type SourceIssueKind,
  type SourceIssueNotifier,
  type SourceIssueNotifierDeps,
  type SourceIssueSnapshot
} from './application/sourceIssueNotifier'
export { createSourceIssueWiring } from './application/sourceIssueWiring'

export { buildSourceCoverage, type IntelligenceSourceCoverageAction, type IntelligenceSourceCoverageView, type IntelligenceSourceProductionState } from './application/intelligenceSourceCoverage'

export { agentRegistry, activationGroupSourceViolations, panelRegistry } from './application/activationRegistry'
export {
  CREDENTIAL_PROBE_MAX_BODY_BYTES,
  createCredentialedProviderProbes,
  narwhalOutcome,
  type CredentialedProviderProbe,
  type CredentialedProviderProbeDeps,
  type CredentialedProviderProbeSource
} from './application/credentialedProviderProbes'

export { createIntelligencePipeline } from './application/intelligencePipeline'
export type {
  IntelligencePipeline,
  IntelligencePipelineBindings,
  IntelligencePipelineDeps
} from './application/intelligencePipeline'
export type { IntelligencePipelineJudgementPort, PipelineClusterResolverIndex } from './contracts/intelligencePipelinePorts'

export { registerTranslationRecordsCache } from './application/registerTranslationRecordsCache'
