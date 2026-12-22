import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type {
  IntelligenceCollectionPreset,
  IntelligenceSourceProfile,
  SettingsView,
  SourceCadenceReadout
} from '@capabilities/data-sources'
import {
  createSettingsOrigin,
  notifySettingsRevision,
  readSourceCadence,
  subscribeSettingsRevision,
  toSaveProfileInput,
  upsertProfile
} from '@capabilities/data-sources/ui'

import { macroResearchSettingsClient, listJobSchedules, macroResearchCollectPrefix } from './macroResearchSettingsClient'

export type MacroResearchSettingsPhase = 'loading' | 'ready' | 'error'

export type MacroResearchCadenceState = Readonly<{
  available: boolean
  bySource: Readonly<Record<string, SourceCadenceReadout>>
}>

export type MacroResearchSettingsData = Readonly<{
  phase: MacroResearchSettingsPhase
  reload: () => void
  view: SettingsView | undefined
  profiles: readonly IntelligenceSourceProfile[]
  sourceEnabledById: ReadonlyMap<string, boolean>
  providerNamesBySource: Readonly<Record<string, string>>
  cellEnabled: Readonly<Record<string, boolean>>
  coreDisabled: Readonly<Record<string, boolean>>
  presets: Readonly<Record<string, string>>
  builtinCadence: ReadonlySet<string>
  cadence: MacroResearchCadenceState
  onCellToggle: (cellId: string, sourceId: string, enabled: boolean) => void
  onPresetChange: (sourceId: string, preset: string) => void
  toggleCoreSource: (preferenceKey: string, enabled: boolean) => void
  saveFailure: boolean
  retrySave: () => void
}>

/**
 * 核心指标屏与利率/美债格的共用数据面：读设置视图 + 源档案 + 核心指标偏好 + 格级开关 + 排期，
 * 按旧屏同一条算法派生默认值/频率/名字，并以**同方法、同 payload**写回。
 * 所有写都是立即生效（旧屏同形：没有保存栏），失败时回滚并给一次重试。
 */
export function useMacroResearchSettingsData(): MacroResearchSettingsData {
  const originRef = useRef(createSettingsOrigin('macro-research-settings'))
  const [reloadToken, setReloadToken] = useState(0)
  const [phase, setPhase] = useState<MacroResearchSettingsPhase>('loading')
  const [view, setView] = useState<SettingsView>()
  const [profiles, setProfiles] = useState<readonly IntelligenceSourceProfile[]>([])
  const [cellEnabled, setCellEnabled] = useState<Readonly<Record<string, boolean>>>({})
  const [coreDisabled, setCoreDisabled] = useState<Readonly<Record<string, boolean>>>({})
  const [cadence, setCadence] = useState<MacroResearchCadenceState>({ available: true, bySource: {} })
  const [saveFailure, setSaveFailure] = useState(false)
  const failedSaveRef = useRef<(() => void) | null>(null)
  const onPresetChangeRef = useRef<(sourceId: string, preset: string) => void>(() => undefined)

  const reload = useCallback(() => {
    setPhase('loading')
    setReloadToken((value) => value + 1)
  }, [])

  useEffect(() => {
    let alive = true
    const load = (showLoading: boolean): void => {
      if (showLoading) setPhase('loading')
      void Promise.all([
        macroResearchSettingsClient.getSettingsView(),
        macroResearchSettingsClient.listProfiles(),
        /* 偏好与格级启停读失败按「开」显示（旧屏同一判据），不把整屏画成关。 */
        macroResearchSettingsClient.readCoreIndicatorPrefs().catch(() => ({}) as Record<string, boolean>),
        macroResearchSettingsClient.readCellEnabled().catch(() => ({}) as Record<string, boolean>)
      ]).then(([nextView, nextProfiles, nextPrefs, nextCells]) => {
        if (!alive) return
        setView(nextView)
        setProfiles(nextProfiles)
        setCoreDisabled(nextPrefs)
        setCellEnabled(nextCells)
        setPhase('ready')
        setSaveFailure(false)
        const sourceIds = (nextView.groups ?? []).flatMap((group) =>
          group.providers.flatMap((provider) => provider.sources.map((source) => source.sourceId)))
        void listJobSchedules().then((schedules) => {
          if (!alive) return
          const prefix = macroResearchCollectPrefix(schedules, sourceIds)
          setCadence({
            available: true,
            bySource: prefix === '' ? {} : readSourceCadence(schedules, prefix)
          })
        }).catch(() => {
          if (alive) setCadence({ available: false, bySource: {} })
        })
      }).catch(() => {
        if (alive) setPhase('error')
      })
    }
    load(true)
    const unsubscribe = subscribeSettingsRevision('sources', (detail) => {
      if (detail.origin === originRef.current) return
      load(true)
    })
    return () => { alive = false; unsubscribe() }
  }, [reloadToken])

  const sources = useMemo(() => {
    const map = new Map<string, { enabled: boolean; visibility?: string; collection?: string; collectionOwner?: string; unavailable?: unknown; providerName?: string }>()
    for (const group of view?.groups ?? []) {
      for (const provider of group.providers) {
        for (const source of provider.sources) {
          map.set(source.sourceId, {
            enabled: source.enabled,
            ...(source.visibility === undefined ? {} : { visibility: source.visibility }),
            ...(source.collection === undefined ? {} : { collection: String(source.collection) }),
            ...(source.collectionOwner === undefined ? {} : { collectionOwner: source.collectionOwner }),
            ...(source.unavailable === undefined ? {} : { unavailable: source.unavailable }),
            providerName: provider.displayName
          })
        }
      }
    }
    return map
  }, [view])

  const sourceEnabledById = useMemo(() => {
    const map = new Map<string, boolean>()
    for (const [sourceId, source] of sources) map.set(sourceId, source.enabled)
    return map
  }, [sources])

  const providerNamesBySource = useMemo(() => {
    const names: Record<string, string> = {}
    for (const [sourceId, source] of sources) {
      if (source.providerName !== undefined && source.providerName !== '') names[sourceId] = source.providerName
    }
    return names
  }, [sources])

  const { presets, builtinCadence } = useMemo(() => {
    const nextPresets: Record<string, string> = {}
    const nextBuiltin = new Set<string>()
    for (const [sourceId, source] of sources) {
      if (!source.enabled || source.visibility === 'pending' || source.unavailable !== undefined) continue
      if (source.collectionOwner === 'product' || source.collection === 'none') {
        nextBuiltin.add(sourceId)
        continue
      }
      const profile = profiles.find((entry) => entry.sourceId === sourceId)
      if (profile !== undefined) nextPresets[sourceId] = profile.collectionPreset
    }
    return { presets: nextPresets, builtinCadence: nextBuiltin }
  }, [sources, profiles])

  const onPresetChange = useCallback((sourceId: string, preset: string) => {
    const current = profiles.find((entry) => entry.sourceId === sourceId)
    if (current === undefined) return
    const next: IntelligenceSourceProfile = {
      ...current,
      collectionPreset: preset as IntelligenceCollectionPreset
    }
    setProfiles((list) => upsertProfile([...list], next))
    failedSaveRef.current = null
    void macroResearchSettingsClient.saveProfile(toSaveProfileInput(next)).then((detail) => {
      setProfiles((list) => upsertProfile([...list], detail.profile))
      setSaveFailure(false)
      notifySettingsRevision('sources', originRef.current)
    }).catch(() => {
      failedSaveRef.current = () => { onPresetChangeRef.current(sourceId, preset) }
      setProfiles((list) => upsertProfile([...list], current))
      setSaveFailure(true)
    })
  }, [profiles])
  onPresetChangeRef.current = onPresetChange

  const retrySave = useCallback(() => {
    const retry = failedSaveRef.current
    failedSaveRef.current = null
    retry?.()
  }, [])

  const onCellToggle = useCallback((cellId: string, sourceId: string, enabled: boolean) => {
    setCellEnabled((current) => ({ ...current, [cellId]: enabled }))
    const writes: Array<Promise<void>> = [macroResearchSettingsClient.setCellEnabled(cellId, enabled)]
    if (enabled) writes.push(macroResearchSettingsClient.setCellSelection(cellId, sourceId))
    void Promise.all(writes)
      .then(() => { notifySettingsRevision('sources', originRef.current) })
      .catch(() => undefined)
  }, [])

  const toggleCoreSource = useCallback((preferenceKey: string, enabled: boolean) => {
    setCoreDisabled((current) => {
      const next = { ...current }
      if (enabled) delete next[preferenceKey]
      else next[preferenceKey] = true
      return next
    })
    void macroResearchSettingsClient.setCoreIndicatorPref(preferenceKey, enabled).catch(() => {
      setCoreDisabled((current) => {
        const next = { ...current }
        if (enabled) next[preferenceKey] = true
        else delete next[preferenceKey]
        return next
      })
    })
  }, [])

  return {
    phase,
    reload,
    view,
    profiles,
    sourceEnabledById,
    providerNamesBySource,
    cellEnabled,
    coreDisabled,
    presets,
    builtinCadence,
    cadence,
    onCellToggle,
    onPresetChange,
    toggleCoreSource,
    saveFailure,
    retrySave
  }
}
