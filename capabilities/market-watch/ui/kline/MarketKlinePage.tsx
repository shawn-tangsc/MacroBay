import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import type { DrawingStyle } from 'lightweight-charts-drawing'

import { InlineNotice } from '@platform/ui/components/inline-notice'
import { LoadingState } from '@platform/ui/components/loading'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'

import {
  type MarketKlineInterval,
  type MarketKlineSymbol
} from '../../kline/klineContracts'
import { useMarketKlineTextKey } from '../../i18n/klineText'
import { KlineDrawingPicker } from './KlineDrawingPicker'
import { KlineIndicatorPicker, uniqueStandardIndicators } from './KlineIndicatorPicker'
import { KlineToolbar } from './KlineToolbar'
import { marketKlineClient } from './klineClient'
import {
  klineSettingsStorage,
  loadKlineStoredSettings,
  saveKlineStoredSettings,
  type KlineStoredSettings
} from './klinePersistentState'
import {
  KLINE_FAVORITE_CONFIG_DEFAULTS,
  type KlineFavoriteConfig,
  type KlineFavoriteConfigs
} from './klineIndicatorSettings'
import type { MarketKlineChartHandle } from './MarketKlineChart'
import {
  KLINE_DEFAULT_INDICATORS,
  diffUserDrawings,
  klineQueryInput,
  missingBarsTotal,
  type KlineIndicatorId,
  type KlineIndicatorState,
  type KlineLanguage,
  type KlineQueryResult,
  type KlineUserDrawing
} from './klineModel'
import './kline.css'

type View =
  | Readonly<{ kind: 'loading' }>
  | Readonly<{ kind: 'ready'; result: KlineQueryResult }>

const MarketKlineChart = lazy(() => import('./MarketKlineChart').then(module => ({ default: module.MarketKlineChart })))

/** 行情 K 线页面：测试菜单 `market-kline-test` 的承载组件。 */
export function MarketKlinePage(): ReactElement {
  const resolve = useMarketKlineTextKey()
  const language = useShellLanguage() as KlineLanguage
  const timeZone = useShellTimeZone()
  const initialSettingsRef = useRef<KlineStoredSettings | undefined>(undefined)
  if (initialSettingsRef.current === undefined) {
    initialSettingsRef.current = loadKlineStoredSettings(klineSettingsStorage())
  }
  const initialSettings = initialSettingsRef.current
  const [symbol, setSymbol] = useState<MarketKlineSymbol>('BTCUSDT')
  const [interval, setInterval] = useState<MarketKlineInterval>('5m')
  const [indicators, setIndicators] = useState<KlineIndicatorState>(initialSettings.indicators)
  const [standardIndicators, setStandardIndicators] = useState<readonly string[]>(initialSettings.standardIndicators)
  const [favoriteConfigs, setFavoriteConfigs] = useState<KlineFavoriteConfigs>(initialSettings.favoriteConfigs)
  const [standardInputs, setStandardInputs] = useState<Readonly<Record<string, Readonly<Record<string, unknown>>>>>(initialSettings.standardInputs)
  const [standardColors, setStandardColors] = useState<Readonly<Record<string, Readonly<Record<string, string>>>>>(initialSettings.standardColors)
  const [drawingStyles, setDrawingStyles] = useState<Readonly<Record<string, Partial<DrawingStyle>>>>(initialSettings.drawingStyles)
  const [indicatorPickerOpen, setIndicatorPickerOpen] = useState(false)
  const [drawingPickerOpen, setDrawingPickerOpen] = useState(false)
  const [tick, setTick] = useState(0)
  const [view, setView] = useState<View>({ kind: 'loading' })
  const [drawings, setDrawings] = useState<readonly KlineUserDrawing[]>([])
  const [drawingsFailure, setDrawingsFailure] = useState<string | undefined>(undefined)
  const [saveFailed, setSaveFailed] = useState(false)
  const [tool, setTool] = useState<string | null>(null)
  const [selectionCount, setSelectionCount] = useState(0)
  const chartRef = useRef<MarketKlineChartHandle | null>(null)
  const savedDrawingsRef = useRef<Map<string, KlineUserDrawing>>(new Map())
  const queryKeyRef = useRef('')

  useEffect(() => {
    savedDrawingsRef.current = new Map(drawings.map(drawing => [drawing.id, drawing]))
  }, [drawings])

  // 指标开关/参数/颜色/画线工具样式落到本地存储，下次打开页面还在。
  useEffect(() => {
    saveKlineStoredSettings(klineSettingsStorage(), {
      indicators, standardIndicators, favoriteConfigs, standardInputs, standardColors, drawingStyles
    })
  }, [indicators, standardIndicators, favoriteConfigs, standardInputs, standardColors, drawingStyles])

  // 约每 5 秒拉一次同一窗口：拿到实时未收盘最后一根和最新报价；整页只在这一格刷新，不闪 loading。
  useEffect(() => {
    let alive = true
    const key = `${symbol}|${interval}`
    const initial = queryKeyRef.current !== key
    if (initial) {
      queryKeyRef.current = key
      setView({ kind: 'loading' })
    }
    const input = klineQueryInput(symbol, interval, Date.now())
    void marketKlineClient.query(input).then(result => {
      if (alive) setView({ kind: 'ready', result })
    })
    return () => { alive = false }
  }, [symbol, interval, tick])

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') setTick(value => value + 1)
    }, 5_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    let alive = true
    setTool(null)
    setSelectionCount(0)
    void marketKlineClient.listDrawings(symbol).then(result => {
      if (!alive) return
      setDrawings(result.drawings)
      setDrawingsFailure(result.state === 'available' ? undefined : (result.failureCode ?? 'unavailable'))
    })
    return () => { alive = false }
  }, [symbol])

  const onDrawingsChange = useCallback((next: readonly KlineUserDrawing[]) => {
    const previous = [...savedDrawingsRef.current.values()]
    const changes = diffUserDrawings(previous, next)
    savedDrawingsRef.current = new Map(next.map(drawing => [drawing.id, drawing]))
    setDrawings(next)
    if (changes.deletes.length === 0 && changes.saves.length === 0) return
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

  const retry = useCallback(() => {
    setView(prev => prev.kind === 'ready' && prev.result.state === 'unavailable' ? { kind: 'loading' } : prev)
    setTick(value => value + 1)
  }, [])
  const refresh = useCallback(() => setTick(value => value + 1), [])
  const toggleIndicator = useCallback((id: KlineIndicatorId) => {
    setIndicators(prev => ({ ...prev, [id]: !prev[id] }))
  }, [])
  const toggleStandardIndicator = useCallback((id: string) => {
    setStandardIndicators(prev => {
      const parsed = uniqueStandardIndicators(prev)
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
  const deleteSelected = useCallback(() => chartRef.current?.deleteSelected(), [])
  const changeDrawingStyle = useCallback((kind: string, patch: Partial<DrawingStyle>) => {
    setDrawingStyles(prev => ({ ...prev, [kind]: { ...(prev[kind] ?? {}), ...patch } }))
    chartRef.current?.updateSelectedStyle?.(kind, patch)
  }, [])
  const resetDrawingStyle = useCallback((kind: string) => {
    setDrawingStyles(prev => {
      const next = { ...prev }
      delete next[kind]
      return next
    })
    chartRef.current?.resetSelectedStyle?.(kind)
  }, [])

  const result = view.kind === 'ready' ? view.result : undefined
  const bars = result?.bars ?? []
  const chartReady = result !== undefined && result.state === 'available' && bars.length > 0
  const loading = view.kind === 'loading'
  const gaps = result?.gaps ?? []

  return (
    <div className="mi-kline">
      <KlineToolbar
        symbol={symbol}
        interval={interval}
        indicators={indicators}
        standardIndicatorCount={standardIndicators.length}
        tool={tool}
        chartReady={chartReady}
        loading={loading}
        onSymbol={setSymbol}
        onInterval={setInterval}
        onOpenIndicators={() => setIndicatorPickerOpen(true)}
        onOpenDrawings={() => setDrawingPickerOpen(true)}
        onRefresh={refresh}
      />

      <KlineIndicatorPicker
        open={indicatorPickerOpen}
        indicators={indicators}
        standardIndicators={standardIndicators}
        favoriteConfigs={favoriteConfigs}
        standardInputs={standardInputs}
        standardColors={standardColors}
        onToggleIndicator={toggleIndicator}
        onToggleStandard={toggleStandardIndicator}
        onFavoriteConfigChange={setFavoriteConfig}
        onStandardInputChange={setStandardInput}
        onStandardColorChange={setStandardColor}
        onResetFavoriteInputs={resetFavoriteInputs}
        onResetStandardInputs={resetStandardInputs}
        onClose={() => setIndicatorPickerOpen(false)}
      />
      <KlineDrawingPicker
        open={drawingPickerOpen}
        tool={tool}
        selectionCount={selectionCount}
        chartReady={chartReady}
        drawingStyles={drawingStyles}
        onTool={setTool}
        onDrawingStyleChange={changeDrawingStyle}
        onDrawingStyleReset={resetDrawingStyle}
        onDeleteSelected={deleteSelected}
        onClose={() => setDrawingPickerOpen(false)}
      />

      {saveFailed ? <InlineNotice tone="danger" wrap>{resolve('drawingsSaveFailed')}</InlineNotice> : null}
      {drawingsFailure === undefined ? null : (
        <InlineNotice tone="danger" wrap>{resolve('drawingsError')}</InlineNotice>
      )}

      {view.kind === 'loading' ? (
        <LoadingState label={resolve('loading')} fill />
      ) : result === undefined || result.state === 'unavailable' ? (
        <StateView
          state="error"
          reasonCode="unreadable"
          size="md"
          action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: retry }}
          productReason={{
            key: 'mi.kline.unavailable',
            resolve: (_key, params) => resolve('errorReason', { code: params?.code ?? result?.failureCode ?? 'unavailable' })
          }}
        />
      ) : result.state === 'empty' || bars.length === 0 ? (
        result.caveats.includes('source-disabled') ? (
          <StateView
            state="disabled"
            reasonCode="target-disabled"
            size="md"
            productReason={{ key: 'mi.kline.disabled', resolve: () => resolve('disabledReason') }}
          />
        ) : result.failureCode === 'before-retention' && result.retentionDays !== null ? (
          <StateView
            state="empty"
            reasonCode="older-than-window"
            size="md"
            productReason={{
              key: 'mi.kline.beforeRetention',
              resolve: () => resolve('emptyReasonRetention', { interval, days: result.retentionDays ?? 0 })
            }}
          />
        ) : (
          <StateView
            state="empty"
            reasonCode="nothing-in-window"
            size="md"
            productReason={{ key: 'mi.kline.empty', resolve: () => resolve('emptyReason') }}
          />
        )
      ) : (
        <>
          {gaps.length > 0 ? (
            <InlineNotice tone="caution" wrap>
              {resolve('gapMissing', { count: missingBarsTotal(gaps) })}
            </InlineNotice>
          ) : null}
          <Suspense fallback={<LoadingState label={resolve('loading')} fill />}>
            <MarketKlineChart
              ref={chartRef}
              bars={bars}
              {...(result.forming === undefined ? {} : { forming: result.forming })}
              symbol={symbol}
              interval={interval}
              language={language}
              timeZone={timeZone}
              indicators={indicators}
              standardIndicators={standardIndicators}
              favoriteConfigs={favoriteConfigs}
              standardInputs={standardInputs}
              standardColors={standardColors}
              drawingStyles={drawingStyles}
              drawings={drawings}
              tool={tool}
              onToolChange={setTool}
              onDrawingsChange={onDrawingsChange}
              onSelectionChange={setSelectionCount}
            />
          </Suspense>
        </>
      )}
    </div>
  )
}
