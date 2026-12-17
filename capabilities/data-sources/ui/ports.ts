import type { ComponentType } from 'react'

import type { SourceStaleMeasurements } from '../application/pipelineHealth'
import type { SourceStaleReason } from '../application/sourceStaleness'
import type {
  ProviderView,
  SettingsView,
  SourceHealthMarker,
  SourceHealthState,
  SourceView
} from '../application/sourceViewTypes'
import type { SyncRunAggregateResult, SyncRunQuery, SyncRunResult } from '../contracts/syncRunRecords'
import type { IntelligenceSourceProfile } from '../schema/intelligenceSource'
import type {
  SafeCredentialProviderConnectionResult,
  SafeCredentialSaveResult,
  SafeCredentialTestResult,
  SafeIntelligenceSourceDetailView,
  SafeIntelligenceSourcesPageState,
  SaveIntelligenceSourceProfileInput
} from '../schema/intelligenceSourcesContracts'

/**
 * 数据源配置界面（`capabilities/data-sources/ui/`）的**注入端口**。
 *
 * 界面由 data-sources 拥有，但文案、产品 IPC 客户端、源项/市场数据与共享 UI 仍归产品与
 * 各能力包。这里只声明端口形状：产品在挂载处构造实现，能力层按契约调用。
 * 这样能力层不 import 产品、不出现产品 id，产品也只保留挂载位置与市场参数。
 */
export type SourcesUiResolveText = (
  key: string,
  params?: Readonly<Record<string, string | number>>
) => string

export type SourcesUiLabels = Readonly<Record<string, unknown>>

export type SourceToggleTarget = Readonly<{ sourceId: string; kind: string }>

export type SourceConnectionResult = Readonly<{
  ok: boolean
  unsupported?: boolean
  failureCode?: string
}>

export type SourceEnableResult =
  | Readonly<{ state: 'saved'; detail: SafeIntelligenceSourceDetailView }>
  | Readonly<{ state: 'rejected'; reasonCode: 'credential-required' }>

export type IntelligenceSourcesClientPort = Readonly<{
  getPageState: (sourceId?: string) => Promise<SafeIntelligenceSourcesPageState>
  listProfiles: () => Promise<IntelligenceSourceProfile[]>
  getSettingsView: () => Promise<SettingsView>
  revealCredential: (sourceId: string) => Promise<{ apiKey: string | null }>
  setCalendarEnabled: (sourceId: string, enabled: boolean) => Promise<{ ok: boolean; failureCode?: string }>
  saveProfile: (input: SaveIntelligenceSourceProfileInput) => Promise<SafeIntelligenceSourceDetailView>
  setEnabled: (sourceId: string, enabled: boolean) => Promise<SourceEnableResult>
  testCredentials: (input: {
    sourceId: string
    credentialDraft?: string
  }) => Promise<SafeCredentialTestResult | SafeCredentialSaveResult>
  runNow: (sourceId: string) => Promise<{ action: string }>
  replayWindow: (input: { sourceId: string; from?: string; to?: string }) => Promise<{ summary: string }>
  getHealth: (sourceId: string) => Promise<SafeIntelligenceSourceDetailView['health']>
  testConnection: (
    sourceId: string
  ) => Promise<{ ok: boolean; message: string; testedAt: string } | SafeCredentialProviderConnectionResult>
}>

export type CoreIndicatorSourcePrefsClientPort = Readonly<{
  read: () => Promise<Record<string, boolean>>
  write: (preferenceKey: string, enabled: boolean) => Promise<void>
}>

export type ManualBlsIcsInput = { body: string; truncated: boolean }

export type ManualBlsIcsPreview =
  | {
    state: 'ready'
    totalEvents: number
    supportedReleaseGroups: number
    generatedEvents: number
    unsupportedEvents: number
    insertedCount: number
    rescheduledCount: number
    unchangedCount: number
  }
  | { state: 'failed'; failureCode: 'invalid-file' | 'unsupported-calendar' | 'no-supported-events' | 'persistence-failed' }

export type ManualBlsIcsImportResult =
  | {
    state: 'imported'
    totalEvents: number
    supportedReleaseGroups: number
    generatedEvents: number
    unsupportedEvents: number
    insertedCount: number
    rescheduledCount: number
    unchangedCount: number
  }
  | {
    state: 'unchanged'
    totalEvents: number
    supportedReleaseGroups: number
    generatedEvents: number
    unsupportedEvents: number
    unchangedCount: number
  }
  | { state: 'failed'; failureCode: 'invalid-file' | 'unsupported-calendar' | 'no-supported-events' | 'persistence-failed' }

export type MacroEconomicCalendarUiClientPort = Readonly<{
  previewManualBlsIcs: (input: ManualBlsIcsInput) => Promise<ManualBlsIcsPreview>
  importManualBlsIcs: (input: ManualBlsIcsInput) => Promise<ManualBlsIcsImportResult>
}>

export type SyncRunClientPort = Readonly<{
  list: (query: SyncRunQuery) => Promise<SyncRunResult>
  aggregates: () => Promise<SyncRunAggregateResult>
}>

export type SourcesClientsPort = Readonly<{
  intelligenceSources: IntelligenceSourcesClientPort
  coreIndicatorSourcePrefs: CoreIndicatorSourcePrefsClientPort
  macroEconomicCalendar: MacroEconomicCalendarUiClientPort
  syncRun: SyncRunClientPort
}>

export type SourceControlPort = Readonly<{
  setSourceEnabled: (source: SourceToggleTarget, enabled: boolean) => Promise<void>
  testSourceConnection: (source: SourceToggleTarget) => Promise<SourceConnectionResult>
  isNetworkConnectionFailure: (result: SourceConnectionResult) => boolean
}>

export type SourcesNavigationPort = Readonly<{
  openProxySettings: () => void
}>

export type SourcesRevisionDomain = 'sources' | 'notifications' | 'briefing' | 'platform'

export type SourcesEventsPort = Readonly<{
  notifySettingsRevision: (domain: SourcesRevisionDomain, origin: string) => void
  subscribeSettingsRevision: (
    domain: SourcesRevisionDomain,
    listener: (detail: Readonly<{ domain: SourcesRevisionDomain; origin: string }>) => void
  ) => () => void
}>

export type CalendarFeedLookup = Readonly<{
  owner?: string
  coveredBy?: string
  providerId?: string
  providerDisplayName?: string
}>

export type MacroIndicatorGroupRowShape = Readonly<{
  metricKey: string
  labelKey: string
  kind: string
  metricNameKey: string
}>

export type MacroIndicatorGroupShape = Readonly<{
  id: string
  titleKey: string
  rows: readonly MacroIndicatorGroupRowShape[]
}>

export type MetricCatalogSourceShape = Readonly<{
  providerId: string
  kind: string
  role: string
}>

export type MetricCatalogEntryShape = Readonly<{
  sources: readonly MetricCatalogSourceShape[]
}>

/**
 * 源项/日历数据由服务它的能力包提供：data-sources 不认识日历 feed 或指标分组。
 */
export type SourcesCalendarPort = Readonly<{
  feedOf: (sourceId: string) => CalendarFeedLookup | undefined
  macroIndicatorGroups: readonly MacroIndicatorGroupShape[]
  macroIndicatorCardKeys: readonly string[]
  metricCatalog: () => ReadonlyMap<string, MetricCatalogEntryShape>
  coreIndicatorSourcePreferenceKey: (metricKey: string, providerId: string) => string
  gateSourceIdByProviderId: Readonly<Record<string, string>>
}>

export type DashboardCellShape = Readonly<{
  label: string
  cellKey: string
  sourceId: string
  fact?: string
  fallback?: boolean
  onDemand?: boolean
}>

export type DashboardSourceModuleShape = Readonly<{
  id: string
  labelKey: string
  cells: readonly DashboardCellShape[]
  sourceIds: readonly string[]
}>

export type SourcesBusinessKey = 'dashboard' | 'calendar' | 'sentiment' | 'coreIndicators'

/**
 * 市场参数：看板模块 / 格、官方源覆盖口径等由产品提供，不写进 data-sources。
 */
export type SourcesMarketPort = Readonly<{
  modulesForBusiness: (business: SourcesBusinessKey) => readonly DashboardSourceModuleShape[]
  sourceCountForBusiness: (business: SourcesBusinessKey) => number
  cellIdOf: (moduleId: string, cell: DashboardCellShape) => string
  cellEnabledOrDefault: (value: boolean | undefined, fallback: boolean) => boolean
  dashboardTabModules: readonly DashboardSourceModuleShape[]
  officialCoverage: Readonly<Record<string, string>>
}>

export type SourceRowViewShape = Readonly<{
  descriptor: Readonly<{ labelText?: (view: unknown) => string }>
  value: unknown
  visible: boolean
}>

export type SourcesSourceRowsPort = Readonly<{
  templates: Readonly<{ enabled: string; collectionPreset: string }>
  view: (template: string, view: unknown) => SourceRowViewShape
  attributes: (template: string, sourceId: string) => Readonly<Record<string, string>>
}>

export type SourcesInfoProps = Readonly<{
  ariaLabelKey: string
  labelKeys: readonly string[]
  resolveText: (key: string) => string
}>

export type SourcesComponentsPort = Readonly<{
  SettingsInfo: ComponentType<SourcesInfoProps>
  ProcessingEntryRow: ComponentType<Readonly<{ onOpen: () => void }>>
}>

export type SourcesUiRuntime = Readonly<{
  resolveText: SourcesUiResolveText
  clients: SourcesClientsPort
  sourceControl: SourceControlPort
  proxy: Readonly<{ useProxyConfigured: () => boolean }>
  calendar: SourcesCalendarPort
  market: SourcesMarketPort
  sourceRows: SourcesSourceRowsPort
  navigation: SourcesNavigationPort
  events: SourcesEventsPort
  components: SourcesComponentsPort
}>

export type {
  ProviderView,
  SettingsView,
  SourceHealthMarker,
  SourceHealthState,
  SourceStaleMeasurements,
  SourceStaleReason,
  SourceView
}
