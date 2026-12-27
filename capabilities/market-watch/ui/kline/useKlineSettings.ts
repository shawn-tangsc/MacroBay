import { useCallback, useEffect, useRef, useState } from 'react'
import type { DrawingStyle } from 'lightweight-charts-drawing'

import type { MarketKlineSymbol } from '../../kline/klineContracts'
import { marketKlineClient } from './klineClient'
import {
  KLINE_FAVORITE_CONFIG_DEFAULTS,
  type KlineFavoriteConfig,
  type KlineFavoriteConfigs
} from './klineIndicatorSettings'
import { KLINE_LIBRARY_INDICATORS } from './klineLibraryIndicatorCatalog'
import {
  diffUserDrawings,
  type KlineIndicatorId,
  type KlineIndicatorState,
  type KlineUserDrawing
} from './klineModel'
import {
  klineSettingsStorage,
  loadKlineStoredSettings,
  saveKlineStoredSettings,
  type KlineStoredSettings
} from './klinePersistentState'

const CATALOG_IDS = new Set(KLINE_LIBRARY_INDICATORS.map(entry => entry.id))

const uniqueStandard = (ids: readonly string[]): readonly string[] =>
  [...new Set(ids.filter(id => CATALOG_IDS.has(id)))]

export type KlineSettingsController = Readonly<{
  indicators: KlineIndicatorState
  standardIndicators: readonly string[]
  favoriteConfigs: KlineFavoriteConfigs
  standardInputs: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  standardColors: Readonly<Record<string, Readonly<Record<string, string>>>>
  drawingStyles: Readonly<Record<string, Partial<DrawingStyle>>>
  toggleIndicator: (id: KlineIndicatorId) => void
  toggleStandardIndicator: (id: string) => void
  setFavoriteConfig: (id: KlineIndicatorId, config: KlineFavoriteConfig) => void
  setStandardInput: (id: string, key: string, value: unknown) => void
  setStandardColor: (id: string, plotId: string, color: string) => void
  resetFavoriteInputs: (id: KlineIndicatorId) => void
  resetStandardInputs: (id: string) => void
  setDrawingStyle: (kind: string, patch: Partial<DrawingStyle>) => void
  resetDrawingStyle: (kind: string) => void
}>

/**
 * 指标选择/参数/颜色与画线工具样式的持久化状态（本地存储，下次打开恢复）。
 * 页面和嵌入面板共用这一份；不含产品代码。
 */
export function useKlineSettings(): KlineSettingsController {
  const initialRef = useRef<KlineStoredSettings | undefined>(undefined)
  if (initialRef.current === undefined) {
    initialRef.current = loadKlineStoredSettings(klineSettingsStorage())
  }
  const initial = initialRef.current
  const [indicators, setIndicators] = useState<KlineIndicatorState>(initial.indicators)
  const [standardIndicators, setStandardIndicators] = useState<readonly string[]>(initial.standardIndicators)
  const [favoriteConfigs, setFavoriteConfigs] = useState<KlineFavoriteConfigs>(initial.favoriteConfigs)
  const [standardInputs, setStandardInputs] = useState<Readonly<Record<string, Readonly<Record<string, unknown>>>>>(initial.standardInputs)
  const [standardColors, setStandardColors] = useState<Readonly<Record<string, Readonly<Record<string, string>>>>>(initial.standardColors)
  const [drawingStyles, setDrawingStyles] = useState<Readonly<Record<string, Partial<DrawingStyle>>>>(initial.drawingStyles)

  useEffect(() => {
    saveKlineStoredSettings(klineSettingsStorage(), {
      indicators, standardIndicators, favoriteConfigs, standardInputs, standardColors, drawingStyles
    })
  }, [indicators, standardIndicators, favoriteConfigs, standardInputs, standardColors, drawingStyles])

  const toggleIndicator = useCallback((id: KlineIndicatorId) => {
    setIndicators(prev => ({ ...prev, [id]: !prev[id] }))
  }, [])
  const toggleStandardIndicator = useCallback((id: string) => {
    setStandardIndicators(prev => {
      const parsed = uniqueStandard(prev)
      return parsed.includes(id) ? parsed.filter(item => item !== id) : [...parsed, id]
    })
  }, [])
  const setFavoriteConfig = useCallback((id: KlineIndicatorId, config: KlineFavoriteConfig) => {
    setFavoriteConfigs(prev => ({ ...prev, [id]: config }))
  }, [])
  const setStandardInput = useCallback((id: string, key: string, value: unknown) => {
    setStandardInputs(prev => ({ ...prev, [id]: { ...(prev[id] ?? {}), [key]: value } }))
  }, [])
  const setStandardColor = useCallback((id: string, plotId: string, color: string) => {
    setStandardColors(prev => ({ ...prev, [id]: { ...(prev[id] ?? {}), [plotId]: color } }))
  }, [])
  const resetFavoriteInputs = useCallback((id: KlineIndicatorId) => {
    setFavoriteConfigs(prev => ({ ...prev, [id]: KLINE_FAVORITE_CONFIG_DEFAULTS[id] }))
  }, [])
  const resetStandardInputs = useCallback((id: string) => {
    setStandardInputs(prev => {
      const next = { ...prev }
      delete next[id]
      return next
    })
    setStandardColors(prev => {
      const next = { ...prev }
      delete next[id]
      return next
    })
  }, [])
  const setDrawingStyle = useCallback((kind: string, patch: Partial<DrawingStyle>) => {
    setDrawingStyles(prev => ({ ...prev, [kind]: { ...(prev[kind] ?? {}), ...patch } }))
  }, [])
  const resetDrawingStyle = useCallback((kind: string) => {
    setDrawingStyles(prev => {
      const next = { ...prev }
      delete next[kind]
      return next
    })
  }, [])

  return {
    indicators, standardIndicators, favoriteConfigs, standardInputs, standardColors, drawingStyles,
    toggleIndicator, toggleStandardIndicator, setFavoriteConfig, setStandardInput, setStandardColor,
    resetFavoriteInputs, resetStandardInputs, setDrawingStyle, resetDrawingStyle
  }
}

export type KlineDrawingsController = Readonly<{
  drawings: readonly KlineUserDrawing[]
  failure: string | undefined
  saveFailed: boolean
  onDrawingsChange: (next: readonly KlineUserDrawing[]) => void
}>

/** 用户画线的读口/保存/删除（经 market-watch 客户端；符号切换时重新拉取）。 */
export function useKlineDrawings(symbol: MarketKlineSymbol): KlineDrawingsController {
  const [drawings, setDrawings] = useState<readonly KlineUserDrawing[]>([])
  const [failure, setFailure] = useState<string | undefined>(undefined)
  const [saveFailed, setSaveFailed] = useState(false)
  const savedRef = useRef<Map<string, KlineUserDrawing>>(new Map())

  useEffect(() => {
    savedRef.current = new Map(drawings.map(drawing => [drawing.id, drawing]))
  }, [drawings])

  useEffect(() => {
    let alive = true
    setSaveFailed(false)
    void marketKlineClient.listDrawings(symbol).then(result => {
      if (!alive) return
      setDrawings(result.drawings)
      setFailure(result.state === 'available' ? undefined : (result.failureCode ?? 'unavailable'))
    })
    return () => { alive = false }
  }, [symbol])

  const onDrawingsChange = useCallback((next: readonly KlineUserDrawing[]) => {
    const previous = [...savedRef.current.values()]
    const changes = diffUserDrawings(previous, next)
    savedRef.current = new Map(next.map(drawing => [drawing.id, drawing]))
    // 只有几何/种类/归属真的变了才回写 state；否则反复的 change 通知（时间戳变化）会触发渲染循环。
    if (changes.deletes.length === 0 && changes.saves.length === 0) return
    setDrawings(next)
    void (async () => {
      let failed = false
      for (const id of changes.deletes) {
        if (!(await marketKlineClient.deleteDrawing(id))) failed = true
      }
      for (const drawing of changes.saves) {
        if (!(await marketKlineClient.saveDrawing(drawing))) failed = true
      }
      setSaveFailed(failed)
    })()
  }, [])

  return { drawings, failure, saveFailed, onDrawingsChange }
}
