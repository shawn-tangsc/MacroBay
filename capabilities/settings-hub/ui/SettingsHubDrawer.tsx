import { useEffect, useMemo, useState, type ComponentType, type ReactElement, type ReactNode } from 'react'

import { Button } from 'antd'

import type { SourcesUiSiteRuntime } from '@capabilities/data-sources'
import {
  SourcesSettingsPanel,
  SourcesUiProvider,
  SyncRunSection,
  type SourcesSettingsText,
  type SyncRunText
} from '@capabilities/data-sources/ui'
import { ConfirmProvider, useConfirm } from '@platform/ui/components/confirm'
import { Drawer } from '@platform/ui/components/drawer'
import { InlineNotice } from '@platform/ui/components/inline-notice'
import { LoadingState } from '@platform/ui/components/loading'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import {
  settingsHubLabelOf,
  settingsHubModuleEntryId,
  settingsHubModules,
  settingsHubSettingLoader,
  type SettingsHubEntryId,
  type SettingsHubModule
} from './settingsHubDiscovery'
import { resolveSettingsHubText, type SettingsHubTextKey } from './settingsHubText'
import type { SettingsHubPaneState, SettingsHubSettingComponentProps } from './settingsHubTypes'
import { SettingsHubAiAnalysis } from './SettingsHubAiAnalysis'

import './settingsHub.css'

/**
 * 通用设置区（站点级数据源 + 运行日志）注入给 `@capabilities/data-sources/ui` 的全部入参。
 * 加载与错误态由 data-sources 组件自己负责；壳只负责把它们放进抽屉。
 */
export type SettingsHubCommonSettingsProps = Readonly<{
  runtime: SourcesUiSiteRuntime
  sourcesText: SourcesSettingsText
  runLogText: SyncRunText
  knownSources?: readonly Readonly<{ sourceId: string; label: string }>[]
  analysisFailureReasons?: Readonly<Record<string, string>>
}>

export type SettingsHubDrawerProps = Readonly<{
  open: boolean
  onClose: () => void
  /** 初始选中的入口：`'sources'` / `'runLog'` / `'module:<capabilityId>'`；缺省为 `'sources'`。 */
  initialEntry?: SettingsHubEntryId
  /** 仅在入口指向模块设置面时生效：经 `SettingComponentProps.focusTarget` 交给该模块的初始设置面。 */
  initialFocusTarget?: string
  /** 未接线（产品挂载前）可缺省，此时通用设置屏显示平台 disabled 态，不画假界面。 */
  commonSettings?: SettingsHubCommonSettingsProps
}>

type SettingComponent = ComponentType<SettingsHubSettingComponentProps>

const ENTRY_SOURCES: SettingsHubEntryId = 'sources'
const ENTRY_RUN_LOG: SettingsHubEntryId = 'runLog'
const ENTRY_AI_ANALYSIS: SettingsHubEntryId = 'aiAnalysis'

/**
 * 设置抽屉壳（能力层通用件）：左栏导航/分组、pane 容器、保存栏、脏检查与丢弃确认。
 * 模块设置按注册表 `settings` 声明发现，经生成的 `capabilitySettingsLoaders` 懒加载。
 */
export function SettingsHubDrawer(props: SettingsHubDrawerProps): ReactElement {
  return (
    <ConfirmProvider>
      <SettingsHubDrawerContent {...props} />
    </ConfirmProvider>
  )
}

function SettingsHubDrawerContent(props: SettingsHubDrawerProps): ReactElement {
  const language = useShellLanguage()
  const t = (key: SettingsHubTextKey): string => resolveSettingsHubText(language, key)
  const confirm = useConfirm()
  const modules = useMemo(() => settingsHubModules(), [])

  const normalizedInitial = useMemo<SettingsHubEntryId>(() => {
    const wanted = props.initialEntry
    if (wanted === undefined) return ENTRY_SOURCES
    if (wanted === ENTRY_SOURCES || wanted === ENTRY_RUN_LOG || wanted === ENTRY_AI_ANALYSIS) return wanted
    const found = modules.find((module) => settingsHubModuleEntryId(module.capabilityId) === wanted)
    return found === undefined ? ENTRY_SOURCES : settingsHubModuleEntryId(found.capabilityId)
  }, [modules, props.initialEntry])

  const [entry, setEntry] = useState<SettingsHubEntryId>(normalizedInitial)
  const activeModule = entry.startsWith('module:')
    ? modules.find((module) => settingsHubModuleEntryId(module.capabilityId) === entry)
    : undefined
  const initialModule = normalizedInitial.startsWith('module:')
    ? modules.find((module) => settingsHubModuleEntryId(module.capabilityId) === normalizedInitial)
    : undefined
  const [settingId, setSettingId] = useState<string | undefined>(() => activeModule?.settings[0]?.id)
  const activeSetting = activeModule?.settings.find((setting) => setting.id === settingId)
    ?? activeModule?.settings[0]
  const [pendingFocusTarget, setPendingFocusTarget] = useState<string | undefined>(() => {
    if (props.initialFocusTarget === undefined) return undefined
    return initialModule !== undefined && initialModule.settings.length > 0 ? props.initialFocusTarget : undefined
  })

  const [paneState, setPaneState] = useState<SettingsHubPaneState>({ dirty: false })
  const [sourceFocusId, setSourceFocusId] = useState<string | undefined>()
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading')
  const [loadedComponent, setLoadedComponent] = useState<SettingComponent | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const Setting = loadedComponent

  const moduleKey = activeModule?.capabilityId
  const settingKey = activeSetting?.id
  useEffect(() => {
    if (moduleKey === undefined || settingKey === undefined) return undefined
    let alive = true
    setPhase('loading')
    setLoadedComponent(null)
    const loader = settingsHubSettingLoader(moduleKey, settingKey)
    if (loader === undefined) {
      setPhase('error')
      return undefined
    }
    void loader().then((loaded) => {
      if (!alive) return
      if (typeof loaded !== 'function') {
        setPhase('error')
        return
      }
      setLoadedComponent(() => loaded as SettingComponent)
      setPhase('ready')
    }).catch(() => {
      if (alive) setPhase('error')
    })
    return () => { alive = false }
  }, [moduleKey, settingKey, reloadToken])

  const applyNavigation = (
    nextEntry: SettingsHubEntryId,
    nextSettingId: string | undefined,
    nextSourceId?: string
  ): void => {
    setEntry(nextEntry)
    setSettingId(nextSettingId)
    setSourceFocusId(nextEntry === ENTRY_SOURCES ? nextSourceId : undefined)
    setPendingFocusTarget(undefined)
    setPaneState({ dirty: false })
    setReloadToken(0)
  }

  const requestNavigation = (nextEntry: SettingsHubEntryId, nextSettingId: string | undefined): void => {
    if (nextEntry === entry && nextSettingId === settingId) {
      setSourceFocusId(undefined)
      return
    }
    if (!paneState.dirty) {
      applyNavigation(nextEntry, nextSettingId)
      return
    }
    confirm({
      title: t('settingsHub.discardTitle'),
      description: t('settingsHub.discardBody'),
      confirmLabel: t('settingsHub.discardConfirm'),
      cancelLabel: t('settingsHub.discardCancel'),
      tone: 'danger',
      onConfirm: () => applyNavigation(nextEntry, nextSettingId)
    })
  }

  /** 模块设置面请求「去配置这个源」：切到通用数据源入口，并让来源面板定位到该源。 */
  const openSourceConfig = (sourceId: string): void => {
    if (!paneState.dirty) {
      applyNavigation(ENTRY_SOURCES, undefined, sourceId)
      return
    }
    confirm({
      title: t('settingsHub.discardTitle'),
      description: t('settingsHub.discardBody'),
      confirmLabel: t('settingsHub.discardConfirm'),
      cancelLabel: t('settingsHub.discardCancel'),
      tone: 'danger',
      onConfirm: () => applyNavigation(ENTRY_SOURCES, undefined, sourceId)
    })
  }

  const requestClose = (): void => {
    if (!paneState.dirty) {
      props.onClose()
      return
    }
    confirm({
      title: t('settingsHub.discardTitle'),
      description: t('settingsHub.discardBody'),
      confirmLabel: t('settingsHub.discardConfirm'),
      cancelLabel: t('settingsHub.discardCancel'),
      tone: 'danger',
      onConfirm: () => {
        setPaneState({ dirty: false })
        props.onClose()
      }
    })
  }

  const handlePaneState = (state: SettingsHubPaneState): void => { setPaneState(state) }
  const handleSourcesDraft = (dirty: boolean): void => { setPaneState({ dirty }) }

  const renderCommonPane = (): ReactElement => {
    if (entry === ENTRY_AI_ANALYSIS) return <SettingsHubAiAnalysis onState={handlePaneState} />
    const common = props.commonSettings
    if (common === undefined) return <StateView state="disabled" reasonCode="capability-not-wired" />
    if (entry === ENTRY_SOURCES) {
      return <SourcesSettingsPanel
        {...(sourceFocusId === undefined ? {} : { initialSourceId: sourceFocusId })}
        onDraftChange={handleSourcesDraft}
        pane="sources"
        runtime={common.runtime}
        text={common.sourcesText} />
    }
    return <SourcesUiProvider runtime={common.runtime}>
      <SyncRunSection
        analysisFailureReasons={common.analysisFailureReasons}
        knownSources={common.knownSources}
        text={common.runLogText} />
    </SourcesUiProvider>
  }

  const renderModulePane = (module: SettingsHubModule | undefined): ReactElement => {
    if (module === undefined) return <StateView state="empty" reasonCode="target-missing" />
    if (module.settings.length === 0) return <StateView state="empty" reasonCode="not-yet" />
    const focusTarget = pendingFocusTarget !== undefined
      && entry === normalizedInitial
      && activeSetting?.id === initialModule?.settings[0]?.id
      ? pendingFocusTarget
      : undefined
    const subnav = module.settings.length > 1
      ? <div
          aria-label={settingsHubLabelOf(module.name, language, module.capabilityId)}
          className="settings-hub__subnav"
          role="group">
          {module.settings.map((setting) => {
            const selected = setting.id === activeSetting?.id
            return <button
              aria-current={selected ? 'page' : undefined}
              className={`settings-hub__subnav-item${selected ? ' active' : ''}`}
              key={setting.id}
              onClick={() => requestNavigation(entry, setting.id)}
              type="button">
              {settingsHubLabelOf(setting.title, language, setting.id)}
            </button>
          })}
        </div>
      : null
    return <>
      {subnav}
      <div className="settings-hub__setting" data-settings-setting={activeSetting?.id}>
        {phase === 'loading' ? <LoadingState fill label={t('settingsHub.loading')} /> : null}
        {phase === 'error' ? <StateView
          action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: () => setReloadToken((value) => value + 1) }}
          reasonCode="unreadable"
          state="error" /> : null}
        {phase === 'ready' && Setting !== null
          ? <Setting
              {...(focusTarget === undefined ? {} : { focusTarget })}
              onOpenSourceConfig={openSourceConfig}
              onState={handlePaneState} />
          : null}
      </div>
    </>
  }

  let pane: ReactNode
  if (entry === ENTRY_SOURCES || entry === ENTRY_RUN_LOG || entry === ENTRY_AI_ANALYSIS) pane = renderCommonPane()
  else pane = renderModulePane(activeModule)

  const saveBar = paneState.dirty && paneState.save !== undefined
    ? <div className="settings-hub__savebar" data-settings-savebar="true">
        {paneState.failure === undefined
          ? null
          : <InlineNotice tone="danger">{paneState.failure}</InlineNotice>}
        <Button
          className="settings-hub__save"
          disabled={paneState.saving === true}
          onClick={paneState.save}
          type="primary">
          {paneState.saving === true ? t('settingsHub.saving') : t('settingsHub.save')}
        </Button>
      </div>
    : undefined

  return <Drawer
    footer={saveBar}
    mode="modal"
    onClose={requestClose}
    open={props.open}
    resolveText={(key) => resolveSettingsHubText(language, key as SettingsHubTextKey)}
    size="full"
    titleKey="settingsHub.title">
    <div className="settings-hub" data-settings-hub="true">
      <nav aria-label={t('settingsHub.title')} className="settings-hub__nav">
        <section className="settings-hub__nav-group" data-settings-group="general">
          <div className="settings-hub__nav-group-title">{t('settingsHub.generalGroup')}</div>
          <button
            aria-current={entry === ENTRY_SOURCES ? 'page' : undefined}
            className={`settings-hub__nav-item${entry === ENTRY_SOURCES ? ' active' : ''}`}
            onClick={() => requestNavigation(ENTRY_SOURCES, undefined)}
            type="button">
            {t('settingsHub.sources')}
          </button>
          <button
            aria-current={entry === ENTRY_RUN_LOG ? 'page' : undefined}
            className={`settings-hub__nav-item${entry === ENTRY_RUN_LOG ? ' active' : ''}`}
            onClick={() => requestNavigation(ENTRY_RUN_LOG, undefined)}
            type="button">
            {t('settingsHub.runLog')}
          </button>
          <button
            aria-current={entry === ENTRY_AI_ANALYSIS ? 'page' : undefined}
            className={`settings-hub__nav-item${entry === ENTRY_AI_ANALYSIS ? ' active' : ''}`}
            onClick={() => requestNavigation(ENTRY_AI_ANALYSIS, undefined)}
            type="button">
            {t('settingsHub.aiAnalysis')}
          </button>
        </section>
        {modules.length === 0 ? null : <section className="settings-hub__nav-group" data-settings-group="modules">
          <div className="settings-hub__nav-group-title">{t('settingsHub.modulesGroup')}</div>
          {modules.map((module) => {
            const moduleEntry = settingsHubModuleEntryId(module.capabilityId)
            const selected = entry === moduleEntry
            return <button
              aria-current={selected ? 'page' : undefined}
              className={`settings-hub__nav-item${selected ? ' active' : ''}`}
              data-settings-module={module.capabilityId}
              key={module.capabilityId}
              onClick={() => requestNavigation(moduleEntry, module.settings[0]?.id)}
              type="button">
              {settingsHubLabelOf(module.name, language, module.capabilityId)}
            </button>
          })}
        </section>}
      </nav>
      <section
        aria-label={t('settingsHub.title')}
        className="settings-hub__pane"
        data-settings-hub-pane="true">
        {pane}
      </section>
    </div>
  </Drawer>
}
