import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'

import type { JobScheduleView } from '@platform/jobs'

import { InlineNotice } from '@platform/ui/components/inline-notice'
import { LoadingState } from '@platform/ui/components/loading'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'

import type {
  IntelligenceCollectionPreset, IntelligenceSourceProfile, SettingsView, SourceCadenceReadout,
  SourcesSourceRowsPort
} from '@capabilities/data-sources'
import {
  cellRow, createSettingsOrigin, notifySettingsRevision, subscribeSettingsRevision,
  toSaveProfileInput, upsertProfile
} from '@capabilities/data-sources/ui'

import { resolveSentimentText, type SentimentTextLanguage } from '../i18n'
import { fearGreedSettingsClient, type FearGreedSettingsPort } from './fearGreedSettingsClient'
import {
  FEAR_GREED_CELLS, fearGreedCadenceBySource, fearGreedCellEnabledOrDefault,
  fearGreedPresetState, fearGreedSourceFacts, fearGreedSourceNameKey
} from './fearGreedSettingsModel'

/** 设置面可上报给抽屉壳的保存/脏状态（结构同设置壳契约；不 import settings-hub，避免造环）。 */
export type FearGreedSettingsPaneState = Readonly<{
  dirty: boolean
  saving?: boolean
  failure?: string
  save?: () => void
}>

export type FearGreedSourcesSettingsProps = Readonly<{
  onState?: (state: FearGreedSettingsPaneState) => void
  /** 测试或宿主注入的读写端口；缺省走平台已登记的产品服务路由。 */
  client?: FearGreedSettingsPort
  /** 源没开启时点那一行跳配置页；宿主不接就不给可点行为（S10 接线）。 */
  onOpenSourceConfig?: (sourceId: string) => void
}>

type LoadedState = Readonly<{
  loading: boolean
  failed: boolean
  cellEnabled: Readonly<Record<string, boolean>>
  profiles: IntelligenceSourceProfile[]
  settingsView?: SettingsView
}>

/** 通用行组件要求一个行声明端口；能力设置不重抄产品模板表（设计 §3.4.4），只满足形状。 */
const EMPTY_SOURCE_ROWS: SourcesSourceRowsPort = Object.freeze({
  templates: Object.freeze({ enabled: '', collectionPreset: '' }),
  view: () => ({ template: '', descriptor: {}, value: undefined, visible: true }),
  attributes: () => ({})
})

/**
 * fear-greed 两格（恐惧与贪婪 / 期权偏斜）的源项配置设置面（S5）。
 *
 * 与旧屏逐项等价：同一份格→源绑定（`fear-greed:index` / `fear-greed:skew`）、同一个格级开关
 * 写入（先写格、开启时再写 selection）、同一个采集预设写入 payload（`toSaveProfileInput`）。
 * 开关与预设即时写入，因此不向壳上报脏草稿。
 */
export function FearGreedSourcesSettings(props: FearGreedSourcesSettingsProps): ReactElement {
  const language = useShellLanguage() as SentimentTextLanguage
  const timeZone = useShellTimeZone()
  const resolveText = useMemo(
    () => (key: string, params?: Readonly<Record<string, string | number>>) => resolveSentimentText(language, key, params),
    [language]
  )
  const client = props.client ?? fearGreedSettingsClient
  const originRef = useRef(createSettingsOrigin('sentiment-fear-greed'))
  const activeRef = useRef(true)
  const [state, setState] = useState<LoadedState>({
    loading: true, failed: false, cellEnabled: {}, profiles: []
  })
  const [failedPreset, setFailedPreset] = useState<Readonly<{ sourceId: string; preset: string }> | undefined>()
  const [cadence, setCadence] = useState<Readonly<{
    available: boolean
    bySource: Readonly<Record<string, SourceCadenceReadout>>
  }>>({ available: true, bySource: {} })

  const load = useCallback(async (showLoading: boolean): Promise<void> => {
    if (showLoading) setState((current) => ({ ...current, loading: true, failed: false }))
    try {
      const [cellEnabled, profiles, settingsView] = await Promise.all([
        client.readCellEnabled(), client.listProfiles(), client.getSettingsView()
      ])
      if (!activeRef.current) return
      setState({ loading: false, failed: false, cellEnabled, profiles, settingsView })
    } catch {
      if (!activeRef.current) return
      setState((current) => ({ ...current, loading: false, failed: true }))
    }
  }, [client])

  const readCadence = useCallback((): void => {
    void client.listSchedules()
      .then((schedules: readonly JobScheduleView[]) => {
        if (!activeRef.current) return
        setCadence({ available: true, bySource: fearGreedCadenceBySource(schedules) })
      })
      // 读失败 ≠ 没有排期：整批按「读不到」表示，别把源画成「未安排」。
      .catch(() => { if (activeRef.current) setCadence({ available: false, bySource: {} }) })
  }, [client])

  useEffect(() => {
    activeRef.current = true
    void load(true)
    readCadence()
    const unsubscribe = subscribeSettingsRevision('sources', (detail) => {
      if (detail.origin === originRef.current) return
      void load(false)
      readCadence()
    })
    return () => {
      activeRef.current = false
      unsubscribe()
    }
  }, [load, readCadence])

  const toggleCell = (cellId: string, enabled: boolean): void => {
    setState((current) => ({ ...current, cellEnabled: { ...current.cellEnabled, [cellId]: enabled } }))
    const sourceId = FEAR_GREED_CELLS.find((cell) => cell.cellId === cellId)?.sourceId
    const writes: Array<Promise<void>> = [client.writeCellEnabled(cellId, enabled)]
    if (enabled && sourceId !== undefined) writes.push(client.writeCellSelection(cellId, sourceId))
    // 写失败：不发域信号（不能把失败画成已生效）；下一次读回来时按真值显示。
    void Promise.all(writes)
      .then(() => { notifySettingsRevision('sources', originRef.current) })
      .catch(() => undefined)
  }

  const changePreset = (sourceId: string, preset: string): void => {
    const base = state.profiles.find((profile) => profile.sourceId === sourceId)
    if (base === undefined) return
    const next: IntelligenceSourceProfile = { ...base, collectionPreset: preset as IntelligenceCollectionPreset }
    setFailedPreset(undefined)
    setState((current) => ({ ...current, profiles: upsertProfile(current.profiles, next) }))
    void client.saveProfile(toSaveProfileInput(next))
      .then((detail) => {
        if (!activeRef.current) return
        setState((current) => ({ ...current, profiles: upsertProfile(current.profiles, detail.profile) }))
        notifySettingsRevision('sources', originRef.current)
      })
      .catch(() => {
        if (!activeRef.current) return
        setState((current) => ({ ...current, profiles: upsertProfile(current.profiles, base) }))
        setFailedPreset({ sourceId, preset })
      })
  }

  if (state.loading) return <LoadingState fill label={resolveText('settings.fearGreed.loading')} />
  if (state.failed) {
    return <StateView
      action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: () => { void load(true) } }}
      reasonCode="unreadable"
      state="error" />
  }

  const facts = fearGreedSourceFacts(state.settingsView)
  const { presets, builtinCadence } = fearGreedPresetState(facts, state.profiles)
  return <div className="intelligence-detail-scroll">
    <div className="business-settings__content" data-business-content="fear-greed">
      {failedPreset === undefined
        ? null
        : <InlineNotice
          action={{
            labelKey: 'settings.fearGreed.saveFailureRetry',
            onSelect: () => changePreset(failedPreset.sourceId, failedPreset.preset)
          }}
          resolveText={resolveText}
          tone="danger">{resolveText('settings.fearGreed.saveFailed')}</InlineNotice>}
      <div className="business-module-grid">
        <section
          className="business-card"
          data-business-card="fear-greed"
          style={{ ['--module-span' as string]: FEAR_GREED_CELLS.length }}>
          <div className="business-card__title">{resolveText('settings.fearGreed.moduleTitle')}</div>
          <div className="business-cell-grid">
            {FEAR_GREED_CELLS.map((cell) => {
              const fact = facts[cell.sourceId]
              const label = resolveText(fearGreedSourceNameKey(cell.sourceId))
              if (label === '') return null
              const cellId = cell.cellId
              const enabled = fearGreedCellEnabledOrDefault(state.cellEnabled[cellId], cell.fallback)
              return <div
                className="business-cell"
                data-business-cell-card={cell.cellKey}
                data-cell-thin={enabled ? 'false' : 'true'}
                key={cell.cellKey}
                style={{ ['--cell-span' as string]: 1 }}>
                <div className="business-cell__title">{resolveText(cell.labelKey)}</div>
                <div className="business-cell__items" style={{ ['--cell-items' as string]: 1 }}>
                  {cellRow({
                    cellId,
                    enabled,
                    label,
                    resolveText,
                    siblings: [],
                    sourceId: cell.sourceId,
                    ...(fact === undefined ? {} : { sourceEnabled: fact.enabled }),
                    ...(props.onOpenSourceConfig === undefined ? {} : { onOpenSourceConfig: props.onOpenSourceConfig }),
                    onCellToggle: toggleCell,
                    ...(presets[cell.sourceId] === undefined ? {} : { preset: presets[cell.sourceId] }),
                    onPresetChange: (next: string) => changePreset(cell.sourceId, next),
                    ...(builtinCadence.has(cell.sourceId) ? { builtinCadence: true } : {}),
                    ...(cadence.bySource[cell.sourceId] === undefined ? {} : { cadence: cadence.bySource[cell.sourceId] }),
                    ...(cadence.available ? {} : { cadenceUnavailable: true }),
                    timeZone,
                    sourceRows: EMPTY_SOURCE_ROWS
                  })}
                </div>
              </div>
            })}
          </div>
        </section>
      </div>
    </div>
  </div>
}
