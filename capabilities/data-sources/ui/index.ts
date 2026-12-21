/**
 * data-sources 的**渲染层公开入口**（`@capabilities/data-sources/ui`）。
 *
 * 只有产品渲染层与壳的渲染层入口可以 import；主进程只走 `capabilities/data-sources/index.ts`。
 * 这里只转出配置页组件与它们自己的样式，不做注册、不写组件。
 */
export * from './SourcesUiContext'
export * from './SourcesSettingsPanel'
export * from './SourcesSettingsPane'
export {
  BusinessSettingsContent, cellGroupsOf, providerGroupsOf, otherBusinessGroups,
  type BusinessFocus, type BusinessKey, type CellGroup, type ProviderGroup
} from './BusinessSettingsContent'
export * from './BusinessCardFrequencyRow'
export * from './FrequencyReadout'
export * from './ProviderDetail'
export * from './ProviderSourceRow'
export * from './SettingsSourceTree'
export * from './SourceConfigSurface'
export * from './SourceRows'
export * from './dashboard/dashboardCellEnabled'
export * from './dashboard/dashboardCellOff'
export * from './dashboard/dashboardQuotesRows'
export * from './dashboard/dashboardSourceModules'
export * from './useDataChangeRevision'
export {
  DATA_SOURCES_SOURCE_ROWS,
  SOURCE_ROW_TEMPLATES,
  sourceRowAttributes,
  sourceRowDescriptor,
  sourceRowInstanceKey,
  sourceRowView,
  visibleSourceRows,
  type SourceRowTemplate,
  type SourceRowView
} from '../settings/sourceSettingRows'
export * from './NetworkProxyBanner'
export * from './NoticeBanner'
export * from './useProxyConfigured'
export * from './SyncRunAggregates'
export * from './SyncRunAnalysisCell'
export * from './SyncRunSection'
export * from './cellRow'
export * from './intelligenceSourceDisplay'
export * from './intelligenceSourceProfileEditor'
export * from './sourceWrites'
export * from './syncRunRowText'
export * from './useIntelligenceSourcesSettings'
export * from './useSourceCadence'
export * from './useSourceRowTests'
export * from './filter/SourceFilterBar'
export * from './filter/SourceFilterList'
export * from './filter/SourceFilterTabs'
export * from './events/settingsRevision'
export * from './sourcesText'
export * from './browserSafe'
export { cellEnabledClient } from './read/cellEnabledClient'
export { dashboardSourceConnectionClient, type DashboardConnectionSourceId } from './read/dashboardSourceConnectionClient'
export {
  IntelligenceSourcesClientError,
  intelligenceSourcesClient,
  type IntelligenceSourcesClientErrorCode,
  type SourceEnableResult
} from './read/intelligenceSourcesClient'
export { IntelligenceTranslationClientError, intelligenceTranslationClient } from './read/intelligenceTranslationClient'
export {
  subscribeIntelligenceDataChanged,
  type IntelligenceDataChangedSubscribe
} from './read/intelligenceDataChangedClient'
export { sanitize, sanitizeAggregates, syncRunClient } from './read/syncRunClient'
export { setSourceEnabled } from './read/intelligenceSourceToggle'
export {
  isNetworkConnectionFailure,
  testSourceConnection,
  type CalendarProviderConnectionProbe,
  type SourceConnectionResult
} from './read/sourceConnectionTest'
