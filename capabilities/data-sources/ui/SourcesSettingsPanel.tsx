import { useCallback, useEffect, useState } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'

import type { IntelligenceSourceProfile, SourcesUiRuntime } from '@capabilities/data-sources'
import type { BusinessFocus } from './BusinessSettingsView'
import type { SourceFilter } from './SettingsSourceTree'
import { SourcesUiProvider, useSourcesUi } from './SourcesUiContext'
import { SourcesSettingsPane } from './SourcesSettingsPane'
import type { SourcesSettingsText } from './sourcesText'
import { useIntelligenceSourcesSettings } from './useIntelligenceSourcesSettings'

/**
 * 配置抽屉「来源与采集」那两栏：**设置页同一块实现**（`SourcesSettingsPane`）。
 *
 * 数据源配置界面由 data-sources 拥有，产品只提供挂载位置、文案、端口与市场参数。
 * 这个组件只在抽屉打开、且停在「来源与采集」时才挂载，所以那几个 hook 的读也只在这时发生。
 */
export type SourcesSettingsPanelProps = Readonly<{
  /** 产品提供的来源文案（结构见 `SourcesSettingsText`）。 */
  text: SourcesSettingsText
  /** 产品挂载处构造的注入端口。 */
  runtime: SourcesUiRuntime
  /** 格级开关的读写（产品看板读取链同一个客户端实例）。 */
  cellEnabledIo?: Readonly<{
    read: () => Promise<Record<string, boolean>>
    write: (cellId: string, enabled: boolean) => Promise<void>
    writeSelection?: (cellId: string, sourceId: string | null) => Promise<void>
  }>
  onDraftChange?: (dirty: boolean) => void
  pane?: 'sources' | 'business'
  initialSourceId?: string
  onOpenSourceConfig?: (sourceId: string) => void
  onOpenProcessingSettings?: () => void
  initialBusinessPosition?: BusinessFocus
  initialFilter?: SourceFilter
}>

export function SourcesSettingsPanel(props: SourcesSettingsPanelProps): React.ReactElement {
  return <SourcesUiProvider runtime={props.runtime}><SourcesSettingsPanelInner {...props} /></SourcesUiProvider>
}

function SourcesSettingsPanelInner(props: SourcesSettingsPanelProps): React.ReactElement {
  const runtime = useSourcesUi()
  const t = props.text
  // 抽屉落「看板」：打开就省一步。**设置页仍默认「全部」**（那是完整管理面），两边不一致是有意的。
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>(props.initialFilter ?? 'all')
  const [selectedProviderId, setSelectedProviderId] = useState<string>()
  const [focusSourceId, setFocusSourceId] = useState<string | undefined>(props.initialSourceId)
  const settings = useIntelligenceSourcesSettings(runtime, t)
  const { settingsView, runSourceNow, toggleSourceEnabled, setDraftDirty, profiles, definitions, updateSourceProfile } = settings
  const reportDraftDirty = useCallback((dirty: boolean) => {
    setDraftDirty(dirty)
    props.onDraftChange?.(dirty)
  }, [props.onDraftChange, setDraftDirty])

  const policyProfiles: Readonly<Record<string, IntelligenceSourceProfile>> = Object.fromEntries(
    profiles.map((profile) => [profile.sourceId, profile])
  )
  const supportsRunNowById: Readonly<Record<string, boolean>> = Object.fromEntries(
    definitions.map((definition) => [definition.sourceId, definition.supportsRunNow])
  )

  const providerOfSource = (sourceId: string): string | undefined => settingsView?.groups
    .flatMap((group) => group.providers)
    .find((provider) => provider.sources.some((source) => source.sourceId === sourceId))?.providerId
  const initialFocusProvider = props.initialSourceId === undefined ? undefined : providerOfSource(props.initialSourceId)

  useEffect(() => {
    if (selectedProviderId !== undefined || settingsView === undefined) return
    if (initialFocusProvider !== undefined) return
    const first = settingsView.groups.flatMap((group) => group.providers)[0]
    if (first !== undefined) setSelectedProviderId(first.providerId)
  }, [settingsView, selectedProviderId, initialFocusProvider])

  useEffect(() => {
    if (initialFocusProvider === undefined) return
    setSelectedProviderId((current) => current ?? initialFocusProvider)
  }, [initialFocusProvider])

  const openSourceConfig = (sourceId: string): void => {
    const providerId = providerOfSource(sourceId)
    if (providerId !== undefined) setSelectedProviderId(providerId)
    setFocusSourceId(sourceId)
    props.onOpenSourceConfig?.(sourceId)
  }

  const state = sourcesPanelState({ errorCode: settings.errorCode, loading: settings.loading, view: settingsView })
  if (state === 'loading') {
    return <div className="config-drawer__sources-state" data-sources-state="loading"><LoadingState label={t.loading} fill /></div>
  }
  if (state === 'error') {
    return <div className="config-drawer__sources-state" data-sources-state="error">
      <StateView
        action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: settings.reload }}
        reasonCode="unreadable"
        size="md"
        state="error" />
    </div>
  }
  if (state === 'empty') {
    return <div className="config-drawer__sources-state" data-sources-state="empty">
      <StateView reasonCode="not-yet" size="md" state="empty" />
    </div>
  }

  return <SourcesSettingsPane
    {...(props.pane === undefined ? {} : { pane: props.pane })}
    onOpenSourceConfig={openSourceConfig}
    {...(props.onOpenProcessingSettings === undefined ? {} : { onOpenProcessingSettings: props.onOpenProcessingSettings })}
    {...(props.initialBusinessPosition === undefined ? {} : { initialBusinessPosition: props.initialBusinessPosition })}
    {...(props.cellEnabledIo === undefined ? {} : { cellEnabledIo: props.cellEnabledIo })}
    filter={sourceFilter}
    onRetrySave={settings.retryFailedSave}
    saveFailure={settings.saveFailure}
    onFilterChange={setSourceFilter}
    onSelectProvider={(providerId) => setSelectedProviderId(providerId)}
    selectedProviderId={selectedProviderId}
    surface={{
      text: t,
      policy: { labels: t.collectionPolicy, onChange: updateSourceProfile, profiles: policyProfiles },
      supportsRunNowById,
      onRunNow: runSourceNow,
      onToggleSource: toggleSourceEnabled,
      onDraftChange: reportDraftDirty,
      showSourceDetails: true,
      surface: 'settings',
      revisionOrigin: settings.revisionOrigin,
      ...(focusSourceId === undefined ? {} : { initialSourceId: focusSourceId })
    }}
    treeLabels={{ title: t.title, categories: t.sourceCategories, providerNames: t.providerNames, unavailableCountOne: t.unavailableCountOne, unavailableCountOther: t.unavailableCountOther }}
    view={settingsView} />
}

/**
 * 这一屏的四态判据（纯函数：加载 / 读不到 / 确实没有 / 就绪）。
 */
export function sourcesPanelState(input: Readonly<{
  loading: boolean
  errorCode: string | null
  view: { groups: readonly { providers: readonly unknown[] }[] } | undefined
}>): 'loading' | 'error' | 'empty' | 'ready' {
  if (input.view === undefined) return input.errorCode === null ? 'loading' : 'error'
  return input.view.groups.some((group) => group.providers.length > 0) ? 'ready' : 'empty'
}
