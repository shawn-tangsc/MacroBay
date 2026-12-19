import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'

import { InlineNotice } from '@platform/ui/components/inline-notice'
import { LoadingState } from '@platform/ui/components/loading'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'

import type {
  DashboardCellShape,
  IntelligenceSourceProfile,
  SourceCadenceReadout,
  SourcesSourceRowsPort
} from '@capabilities/data-sources'
import {
  cellGroupsOf,
  cellRow,
  createSettingsOrigin,
  notifySettingsRevision,
  readSourceCadence,
  subscribeSettingsRevision,
  toSaveProfileInput,
  upsertProfile
} from '@capabilities/data-sources/ui'

import { useDerivativesText } from '../i18n'
import {
  DERIVATIVES_SETTINGS_CELL_SOURCE,
  DERIVATIVES_SETTINGS_GROUPS,
  DERIVATIVES_SETTINGS_SOURCE_IDS,
  derivativesSettingsCellIdOf
} from './derivativesSettingsModel'
import {
  derivativesCollectPrefix,
  derivativesSettingsClient,
  listJobSchedules,
  type DerivativesSettingsView
} from './derivativesSettingsClient'
import { resolveDerivativesSourcesUiText } from './derivativesSettingsText'

export type DerivativesSourcesSettingsProps = Readonly<{
  /** 设置抽屉壳的统一回调；本屏是即时保存（无草稿），不上报脏态。 */
  onState?: (state: Readonly<{ dirty: boolean }>) => void
  /** 源没开启的那一行可点：宿主接到源配置页；未提供时保持原样（不可点）。 */
  onOpenSourceConfig?: (sourceId: string) => void
}>

/**
 * 设置抽屉里「行控件」的端口实现：属性名与旧产品设置页逐值相同，
 * 只为同一份旧 DOM 契约（`data-setting-key` 等）在包里不断掉。
 */
const SOURCE_ROWS_PORT: SourcesSourceRowsPort = {
  templates: {
    enabled: 'setting:sources.enabled@<sourceId>',
    collectionPreset: 'setting:sources.collection-preset@<sourceId>'
  },
  view: () => ({ descriptor: { labelText: () => '' }, value: undefined, visible: true }),
  attributes: (template: string, sourceId: string) => ({
    'data-setting-key': template.replace('<sourceId>', sourceId),
    'data-setting-template': template,
    'data-source-row': sourceId
  })
}

type CadenceState = Readonly<{
  available: boolean
  bySource: Readonly<Record<string, SourceCadenceReadout>>
}>

/**
 * derivatives 的源项设置（S4）：positioning 四格 + quotes 的 BTC / ETH / 纳指三格。
 *
 * 读写自持：方法与产品设置页同一套（`derivativesSettingsClient` → 平台 `invokeRegisteredMethod`
 * → 生成路由表），不 import 产品、不写产品 id。渲染复用 data-sources 的通用行控件，
 * 文案来自包内 `settings.*` 表（与旧屏逐字一致）。旧设置入口本轮不切换，等 S10。
 */
export function DerivativesSourcesSettings(props: DerivativesSourcesSettingsProps): ReactElement {
  const { resolve } = useDerivativesText()
  const timeZone = useShellTimeZone()
  const resolveText = useMemo(() => resolveDerivativesSourcesUiText(resolve), [resolve])
  const origin = useMemo(() => createSettingsOrigin('derivatives-settings'), [])

  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading')
  const [reloadToken, setReloadToken] = useState(0)
  const [settingsView, setSettingsView] = useState<DerivativesSettingsView | undefined>()
  const [profiles, setProfiles] = useState<readonly IntelligenceSourceProfile[]>([])
  const [cellEnabled, setCellEnabled] = useState<Readonly<Record<string, boolean>>>({})
  const [cadence, setCadence] = useState<CadenceState>({ available: true, bySource: {} })
  const [saveFailure, setSaveFailure] = useState<string | null>(null)
  const failedRetryRef = useRef<(() => void) | null>(null)

  const load = useCallback(async (): Promise<void> => {
    const [nextView, nextProfiles, nextCells] = await Promise.all([
      derivativesSettingsClient.getSettingsView(),
      derivativesSettingsClient.listProfiles(),
      /* 格级启停读失败按「启用」显示（与旧设置页同一条），不把整屏画成关闭。 */
      derivativesSettingsClient.readCellEnabled().catch(() => ({}) as Record<string, boolean>)
    ])
    setSettingsView(nextView)
    setProfiles(nextProfiles)
    setCellEnabled(nextCells)
    const schedules = await listJobSchedules().catch(() => undefined)
    if (schedules === undefined) {
      setCadence({ available: false, bySource: {} })
      return
    }
    const prefix = derivativesCollectPrefix(schedules)
    setCadence({
      available: true,
      bySource: prefix === '' ? {} : readSourceCadence(schedules, prefix)
    })
  }, [])

  useEffect(() => {
    let alive = true
    setPhase('loading')
    void load()
      .then(() => { if (alive) setPhase('ready') })
      .catch(() => { if (alive) setPhase('error') })
    return () => { alive = false }
  }, [load, reloadToken])

  useEffect(() => subscribeSettingsRevision('sources', (detail) => {
    if (detail.origin === origin) return
    void load().catch(() => undefined)
  }), [load, origin])

  const sources = useMemo(
    () => settingsView?.groups.flatMap((group) => group.providers.flatMap((provider) => provider.sources)) ?? [],
    [settingsView]
  )
  const sourceEnabledById = useMemo(() => new Map(sources.map((source) => [source.sourceId, source.enabled])), [sources])
  const providerNamesBySource = useMemo(() => {
    const names = new Map<string, string>()
    for (const group of settingsView?.groups ?? []) {
      for (const provider of group.providers) {
        if (provider.displayName === undefined || provider.displayName === '') continue
        for (const source of provider.sources) names.set(source.sourceId, provider.displayName)
      }
    }
    return names
  }, [settingsView])
  const profilesBySource = useMemo(
    () => new Map(profiles.map((profile) => [profile.sourceId, profile])),
    [profiles]
  )
  const sourceNames = useMemo(() => {
    const names: Record<string, string> = {}
    for (const sourceId of DERIVATIVES_SETTINGS_SOURCE_IDS) {
      const name = resolve(`settings.sourceNames.${sourceId}`)
      if (name !== '') names[sourceId] = name
    }
    return names
  }, [resolve])

  const { presetValues, builtinCadence } = useMemo(() => {
    const presets: Record<string, string> = {}
    const builtin = new Set<string>()
    for (const source of sources) {
      if (!source.enabled || source.visibility === 'pending' || source.unavailable !== undefined) continue
      if (source.collectionOwner === 'product' || source.collection === 'none') {
        builtin.add(source.sourceId)
        continue
      }
      const profile = profilesBySource.get(source.sourceId)
      if (profile !== undefined) presets[source.sourceId] = profile.collectionPreset
    }
    return { presetValues: presets, builtinCadence: builtin }
  }, [profilesBySource, sources])

  const onCellToggle = useCallback((cellId: string, enabled: boolean): void => {
    setCellEnabled((current) => ({ ...current, [cellId]: enabled }))
    const sourceId = DERIVATIVES_SETTINGS_CELL_SOURCE[cellId]
    const writes: Array<Promise<void>> = [derivativesSettingsClient.setCellEnabled(cellId, enabled)]
    if (enabled && sourceId !== undefined) {
      writes.push(derivativesSettingsClient.setCellSelection(cellId, sourceId))
    }
    /* 与旧设置页同一条：两次写合并成一次域信号；写失败不发信号、不把失败画成已生效。 */
    void Promise.all(writes)
      .then(() => { notifySettingsRevision('sources', origin) })
      .catch(() => undefined)
  }, [origin])

  const onPresetChange = useCallback((sourceId: string, preset: string): void => {
    const base = profiles.find((profile) => profile.sourceId === sourceId)
    if (base === undefined) return
    const previous = base
    const next: IntelligenceSourceProfile = {
      ...base,
      collectionPreset: preset as IntelligenceSourceProfile['collectionPreset']
    }
    setProfiles((current) => upsertProfile([...current], next))
    setSaveFailure(null)
    failedRetryRef.current = null
    void derivativesSettingsClient.saveProfile(toSaveProfileInput(next))
      .then((detail) => {
        setProfiles((current) => upsertProfile([...current], detail.profile))
        notifySettingsRevision('sources', origin)
      })
      .catch(() => {
        failedRetryRef.current = () => onPresetChange(sourceId, preset)
        setProfiles((current) => upsertProfile([...current], previous))
        setSaveFailure(resolve('settings.saveFailed'))
      })
  }, [origin, profiles, resolve])

  const renderCell = (
    moduleId: string,
    cell: DashboardCellShape,
    siblings: readonly string[]
  ): ReactElement | null => {
    const cellId = derivativesSettingsCellIdOf(moduleId, cell)
    const label = sourceNames[cell.sourceId] ?? providerNamesBySource.get(cell.sourceId)
    if (label === undefined) return null
    const profile = profilesBySource.get(cell.sourceId)
    const preset = profile === undefined ? undefined : presetValues[cell.sourceId]
    return cellRow({
      cellId,
      enabled: cellEnabled[cellId] ?? true,
      label,
      resolveText,
      siblings,
      sourceId: cell.sourceId,
      sourceEnabled: sourceEnabledById.get(cell.sourceId),
      ...(props.onOpenSourceConfig === undefined ? {} : { onOpenSourceConfig: props.onOpenSourceConfig }),
      onCellToggle,
      ...(preset === undefined ? {} : { preset, onPresetChange: (value: string) => onPresetChange(cell.sourceId, value) }),
      ...(builtinCadence.has(cell.sourceId) ? { builtinCadence: true } : {}),
      ...(cell.onDemand === true ? { onDemand: true } : {}),
      ...(cadence.bySource[cell.sourceId] === undefined ? {} : { cadence: cadence.bySource[cell.sourceId] }),
      ...(cadence.available === false ? { cadenceUnavailable: true } : {}),
      timeZone,
      sourceRows: SOURCE_ROWS_PORT
    })
  }

  if (phase === 'loading') {
    return <LoadingState label={resolve('settings.loading')} fill />
  }
  if (phase === 'error') {
    return <StateView
      action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: () => setReloadToken((value) => value + 1) }}
      reasonCode="unreadable"
      state="error" />
  }

  return <>
    {saveFailure === null
      ? null
      : <InlineNotice
        action={{
          labelKey: 'settings.saveFailureRetry',
          onSelect: () => { failedRetryRef.current?.() }
        }}
        resolveText={resolveText}
        tone="danger">{saveFailure}</InlineNotice>}
    <div className="intelligence-detail-scroll">
      <div className="business-settings__content" data-business-content="dashboard">
        {/* 与旧 BusinessSettingsContent 同一位置/层级：内容区页头只写当前业务名。 */}
        <h3 className="intelligence-section-title">{resolve('settings.businessTabs.dashboard')}</h3>
        <div className="business-module-grid">
          {DERIVATIVES_SETTINGS_GROUPS.map((group) => {
            const cells: DashboardCellShape[] = group.cells.map((cell) => ({
              label: resolve(cell.labelKey),
              cellKey: cell.cellKey,
              sourceId: cell.sourceId,
              ...(cell.onDemand === true ? { onDemand: true as const } : {})
            }))
            const cellGroups = cellGroupsOf(cells)
            const span = Math.min(
              cellGroups.reduce((sum, cellGroup) => sum + Math.min(cellGroup.cells.length, 3), 0),
              3
            )
            return <section
              className="business-card"
              data-business-card={group.id}
              key={group.id}
              style={{ ['--module-span' as string]: span }}>
              <div className="business-card__title">{resolve(group.titleKey)}</div>
              <div className="business-cell-grid">
                {cellGroups.map((cellGroup) => <div
                  className="business-cell"
                  data-business-cell-card={cellGroup.key}
                  data-cell-thin={cellGroup.cells.every((cell) =>
                    (cellEnabled[derivativesSettingsCellIdOf(group.id, cell)] ?? true) === false
                  ) ? 'true' : 'false'}
                  key={cellGroup.key}
                  style={{ ['--cell-span' as string]: Math.min(cellGroup.cells.length, span) }}>
                  <div className="business-cell__title">{cellGroup.label}</div>
                  <div
                    className="business-cell__items"
                    style={{ ['--cell-items' as string]: Math.min(cellGroup.cells.length, span) }}>
                    {cellGroup.cells.map((cell) => renderCell(
                      group.id,
                      cell,
                      cellGroup.cells.filter((other) => other !== cell)
                        .map((other) => derivativesSettingsCellIdOf(group.id, other))
                    ))}
                  </div>
                </div>)}
              </div>
            </section>
          })}
        </div>
      </div>
    </div>
  </>
}
