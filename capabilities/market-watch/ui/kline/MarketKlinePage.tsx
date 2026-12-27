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
import { KlineIndicatorPicker } from './KlineIndicatorPicker'
import { KlineToolbar } from './KlineToolbar'
import { marketKlineClient } from './klineClient'
import { useKlineDrawings, useKlineSettings } from './useKlineSettings'
import type { MarketKlineChartHandle } from './MarketKlineChart'
import {
  klineQueryInput,
  missingBarsTotal,
  type KlineLanguage,
  type KlineQueryResult,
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
  const settings = useKlineSettings()
  const {
    indicators, standardIndicators, favoriteConfigs, standardInputs, standardColors, drawingStyles
  } = settings
  const [symbol, setSymbol] = useState<MarketKlineSymbol>('BTCUSDT')
  const [interval, setInterval] = useState<MarketKlineInterval>('5m')
  const [indicatorPickerOpen, setIndicatorPickerOpen] = useState(false)
  const [drawingPickerOpen, setDrawingPickerOpen] = useState(false)
  const [tick, setTick] = useState(0)
  const [view, setView] = useState<View>({ kind: 'loading' })
  const {
    drawings, failure: drawingsFailure, saveFailed, onDrawingsChange
  } = useKlineDrawings(symbol)
  const [tool, setTool] = useState<string | null>(null)
  const [selectionCount, setSelectionCount] = useState(0)
  const chartRef = useRef<MarketKlineChartHandle | null>(null)
  const queryKeyRef = useRef('')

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
    setTool(null)
    setSelectionCount(0)
  }, [symbol])

  const retry = useCallback(() => {
    setView(prev => prev.kind === 'ready' && prev.result.state === 'unavailable' ? { kind: 'loading' } : prev)
    setTick(value => value + 1)
  }, [])
  const refresh = useCallback(() => setTick(value => value + 1), [])
  const deleteSelected = useCallback(() => chartRef.current?.deleteSelected(), [])
  const changeDrawingStyle = useCallback((kind: string, patch: Partial<DrawingStyle>) => {
    settings.setDrawingStyle(kind, patch)
    chartRef.current?.updateSelectedStyle?.(kind, patch)
  }, [settings.setDrawingStyle])
  const resetDrawingStyle = useCallback((kind: string) => {
    settings.resetDrawingStyle(kind)
    chartRef.current?.resetSelectedStyle?.(kind)
  }, [settings.resetDrawingStyle])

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
        onToggleIndicator={settings.toggleIndicator}
        onToggleStandard={settings.toggleStandardIndicator}
        onFavoriteConfigChange={settings.setFavoriteConfig}
        onStandardInputChange={settings.setStandardInput}
        onStandardColorChange={settings.setStandardColor}
        onResetFavoriteInputs={settings.resetFavoriteInputs}
        onResetStandardInputs={settings.resetStandardInputs}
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
