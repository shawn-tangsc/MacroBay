import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type {
  IntelligenceCollectionPreset,
  IntelligenceSourceProfile,
  SettingsView,
  SourceView
} from '@capabilities/data-sources'
import {
  createSettingsOrigin,
  notifySettingsRevision,
  subscribeSettingsRevision,
  toSaveProfileInput,
  upsertProfile
} from '@capabilities/data-sources/ui'

import {
  FUNDS_LEDGER_CAPITAL_MODULE,
  FUNDS_LEDGER_CAPITAL_SOURCE_IDS,
  fundsLedgerCapitalCellById,
  fundsLedgerCapitalCellId
} from './capitalSourceSettingsModel'
import { fundsLedgerSettingsClient } from './fundsLedgerSettingsClient'
import { useCapitalSourceCadence, type CapitalSourceCadenceState } from './useCapitalSourceCadence'

export type CapitalSourceSettingsPhase = 'loading' | 'error' | 'ready'

export type CapitalSourceSettingsData = Readonly<{
  phase: CapitalSourceSettingsPhase
  reload: () => void
  view: SettingsView | undefined
  profiles: readonly IntelligenceSourceProfile[]
  cellEnabled: Readonly<Record<string, boolean>>
  isSourceEnabled: (sourceId: string) => boolean | undefined
  presets: Readonly<Record<string, string>>
  builtinCadence: ReadonlySet<string>
  onCellToggle: (cellId: string, enabled: boolean) => void
  onPresetChange: (sourceId: string, preset: string) => void
  saveFailure: boolean
  retrySave: () => void
  cadence: CapitalSourceCadenceState
}>

function sourceMapOf(view: SettingsView | undefined): ReadonlyMap<string, SourceView> {
  const sources = new Map<string, SourceView>()
  for (const group of view?.groups ?? []) {
    for (const provider of group.providers) {
      for (const source of provider.sources) sources.set(source.sourceId, source)
    }
  }
  return sources
}

/**
 * capital 三格的数据面：读设置视图 + 源档案 + 格级开关，按旧屏同一条算法派生
 * 每格的默认值 / 频率预设 / 内置频率，并以**同方法、同 payload**写回。
 *
 * 一切写都是立即生效（旧屏同形：开关与频率没有保存栏），失败时把值回滚并给一次重试。
 */
export function useCapitalSourceSettingsData(): CapitalSourceSettingsData {
  const originRef = useRef(createSettingsOrigin('funds-ledger-settings'))
  const [reloadToken, setReloadToken] = useState(0)
  const [phase, setPhase] = useState<CapitalSourceSettingsPhase>('loading')
  const [view, setView] = useState<SettingsView>()
  const [profiles, setProfiles] = useState<readonly IntelligenceSourceProfile[]>([])
  const [cellEnabled, setCellEnabled] = useState<Readonly<Record<string, boolean>>>({})
  const [saveFailure, setSaveFailure] = useState(false)
  const failedSaveRef = useRef<(() => void) | null>(null)
  const cadence = useCapitalSourceCadence()

  const reload = useCallback(() => {
    setPhase('loading')
    setReloadToken((value) => value + 1)
  }, [])

  useEffect(() => {
    let alive = true
    const load = (showLoading: boolean): void => {
      if (showLoading) setPhase('loading')
      void Promise.all([
        fundsLedgerSettingsClient.getSettingsView(),
        fundsLedgerSettingsClient.listProfiles()
      ]).then(([nextView, nextProfiles]) => {
        if (!alive) return
        setView(nextView)
        setProfiles(nextProfiles)
        setPhase('ready')
        setSaveFailure(false)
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

  useEffect(() => {
    let alive = true
    const read = (): void => {
      void fundsLedgerSettingsClient.readCellEnabled()
        .then((saved) => { if (alive) setCellEnabled(saved) })
        // 读失败不是「全关」：保持空表 → 所有格按默认（主格开、备用行关）显示。
        .catch(() => { if (alive) setCellEnabled({}) })
    }
    read()
    const unsubscribe = subscribeSettingsRevision('sources', (detail) => {
      if (detail.origin === originRef.current) return
      read()
    })
    return () => { alive = false; unsubscribe() }
  }, [])

  const sources = useMemo(() => sourceMapOf(view), [view])

  const { presets, builtinCadence } = useMemo(() => {
    const nextPresets: Record<string, string> = {}
    const nextBuiltin = new Set<string>()
    for (const sourceId of FUNDS_LEDGER_CAPITAL_SOURCE_IDS) {
      const source = sources.get(sourceId)
      if (source === undefined) continue
      if (!source.enabled || source.visibility === 'pending' || source.unavailable !== undefined) continue
      /* 已启用的源项一律占住频率那一行：不可调的写「内置频率」，其余按档案的预设档。 */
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
    void fundsLedgerSettingsClient.saveProfile(toSaveProfileInput(next)).then((detail) => {
      setProfiles((list) => upsertProfile([...list], detail.profile))
      setSaveFailure(false)
      notifySettingsRevision('sources', originRef.current)
    }).catch(() => {
      failedSaveRef.current = () => { onPresetChangeRef.current(sourceId, preset) }
      setProfiles((list) => upsertProfile([...list], current))
      setSaveFailure(true)
    })
  }, [profiles])
  const onPresetChangeRef = useRef(onPresetChange)
  onPresetChangeRef.current = onPresetChange

  const retrySave = useCallback(() => {
    const retry = failedSaveRef.current
    failedSaveRef.current = null
    retry?.()
  }, [])

  const onCellToggle = useCallback((cellId: string, enabled: boolean) => {
    setCellEnabled((current) => ({ ...current, [cellId]: enabled }))
    const sourceId = fundsLedgerCapitalCellById(cellId)?.sourceId
    const writes: Array<Promise<void>> = [fundsLedgerSettingsClient.setCellEnabled(cellId, enabled)]
    if (enabled && sourceId !== undefined) {
      writes.push(fundsLedgerSettingsClient.setCellSelection(cellId, sourceId))
    }
    void Promise.all(writes)
      .then(() => { notifySettingsRevision('sources', originRef.current) })
      .catch(() => undefined)
  }, [])

  const isSourceEnabled = useCallback(
    (sourceId: string): boolean | undefined => sources.get(sourceId)?.enabled,
    [sources]
  )

  return {
    phase,
    reload,
    view,
    profiles,
    cellEnabled,
    isSourceEnabled,
    presets,
    builtinCadence,
    onCellToggle,
    onPresetChange,
    saveFailure,
    retrySave,
    cadence
  }
}

/** 给测试与守卫用：三格当前的格 id 清单（顺序与模型一致）。 */
export function fundsLedgerCapitalCellIds(): readonly string[] {
  return FUNDS_LEDGER_CAPITAL_MODULE.cells.map((cell) => fundsLedgerCapitalCellId(cell))
}
