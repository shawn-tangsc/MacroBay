/**
 * data-sources 的**浏览器安全入口**：只转出纯函数、常量与纯数据表，不 import 任何 node-only 模块。
 *
 * 渲染层可达的代码（产品/壳渲染层与它们引用的纯数据模块）只从这里取这些值；
 * 运行时入口 `@capabilities/data-sources` 含 fs/crypto 等 node-only 模块，渲染层不得 value-import。
 */
export * from './contracts/syncRunRecords'
export * from './contracts/intelligenceDataChangedEvent'
export * from './contracts/ipcMethods'
export * from './contracts/sourceConnection'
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
  dispatchMetricWindowSink,
  metricWindowSinkKeys,
  resetMetricWindowSinksForTests,
  type MetricWindowSink,
  type MetricWindowSinkInput
} from './application/metricWindowSinkRegistry'
export type { CellEnabledClient } from './contracts/cellEnabled'
export { intelligenceSourcesText } from './i18n/intelligenceSources'
export { sourceNotificationCopy } from './i18n/sourceNotificationCopy'
export {
  SOURCE_UNAVAILABLE_FALLBACK_KEY,
  looksLikeReasonCode,
  sourceUnavailableSentence
} from './i18n/sourceUnavailableCopy'
export {
  subscribeIntelligenceDataChanged,
  type IntelligenceDataChangedSubscribe
} from './ui/read/intelligenceDataChangedClient'
export {
  SOURCE_REPEATED_FAILURE_THRESHOLD,
  agentView,
  countAgentGroups,
  countAgentSources,
  isFailingHealthState,
  panelCount,
  panelView,
  providerCount,
  providerHealthMarker,
  providerHealthState,
  settingsView,
  sourceConfigSurface,
  sourceHealthMarker,
  sourceHealthState
} from './application/sourceProjection'
export * from './application/configView/sourceHealthTone'
export * from './application/configView/staleReasonLines'
export * from './application/configView/sourceCadence'
export * from './application/configView/connectionFailureSentence'
export * from './application/configView/intelligenceCredentialResultPolicy'
export * from './application/configView/providerDetailContract'
export * from './application/configView/providerSwitchBlock'
export { providerSites } from './application/providerSites'
export { providerLinks } from './application/providerLinks'
export { narwhalSourcePolicy } from './application/narwhalSourcePolicy'
export { zeroXRouterSourcePolicy } from './application/zeroXRouterSourcePolicy'
export { defaultEventFamily, defaultImpactScopes, inferDataDomain, inferIntelligenceLayer, inferReliabilityTier } from './application/sourceCatalogMetadata'
export {
  attachSourceApplicability,
  DEFAULT_SOURCE_APPLICABILITY,
  listCatalogApplicabilitySeeds,
  resolveSourceApplicability,
  type SourceApplicabilitySeeds
} from './application/sourceCatalogApplicability'
export { createSourceCatalogEntryFactory } from './application/sourceCatalogEntryFactory'
export { createProviderRegistry, type ProviderRegistry, type ProviderRegistryInput } from './application/providerRegistry'
export { createConfiguredProviderRegistry } from './application/providerRegistry'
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
export { agentRegistry, activationGroupSourceViolations, panelRegistry } from './application/activationRegistry'
export { createSourceRegistryReaders, type SourceRegistryReaders } from './application/sourceRegistryPorts'
export type { CapabilitySourceEntry, CapabilitySourceParserRef } from './schema/sourceEntry'
export { createSourceCatalog, type SourceCatalog } from './application/sourceCatalog'
export {
  configureSourceRegistry,
  currentSourceRegistry,
  getIntelligenceSourceDefinition,
  listIntelligenceSourceDefinitions,
  type SourceRegistryData
} from './application/sourceRegistry'
