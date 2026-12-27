import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import type { IChartApi, Logical, LogicalRange, MouseEventParams, Time } from 'lightweight-charts'
import {
  defaultStyleFor,
  type DrawingKind,
  type DrawingManager,
  type DrawingStyle
} from 'lightweight-charts-drawing'

import { InlineNotice } from '@platform/ui/components/inline-notice'

import type { MarketKlineInterval, MarketKlineSymbol } from '../../kline/klineContracts'
import { useMarketKlineTextKey } from '../../i18n/klineText'
import { IndicatorPane } from './KlineIndicatorPane'
import { PricePane } from './KlinePricePane'
import { VolumePane } from './KlineVolumePane'
import { LibraryIndicatorPane } from './LibraryIndicatorPane'
import type { CrosshairTarget } from './klinePaneSupport'
import { computeKlineIndicators } from './klineIndicators'
import {
  KLINE_FAVORITE_CONFIG_DEFAULTS,
  type KlineFavoriteConfigs
} from './klineIndicatorSettings'
import { computeLibraryIndicators } from './klineLibraryIndicators'
import type { KlineOverlayMarker, KlineOverlays } from './klineOverlays'
import {
  KLINE_INDICATORS,
  chartBarsOf,
  followVisibleRange,
  visibleBarsForWidth,
  type KlineBarValues,
  type KlineFormingBar,
  type KlineIndicatorState,
  type KlineLanguage,
  type KlineUserDrawing
} from './klineModel'

export type MarketKlineChartHandle = Readonly<{
  deleteSelected: () => void
  updateSelectedStyle?: (kind: string, patch: Partial<DrawingStyle>) => void
  resetSelectedStyle?: (kind: string) => void
}>

const NO_STANDARD_INDICATORS: readonly string[] = Object.freeze([])
const NO_STANDARD_INPUTS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = Object.freeze({})
const NO_STANDARD_COLORS: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.freeze({})

export type MarketKlineChartProps = Readonly<{
  bars: readonly KlineBarValues[]
  forming?: KlineFormingBar
  symbol: MarketKlineSymbol
  interval: MarketKlineInterval
  language: KlineLanguage
  timeZone: string
  indicators: KlineIndicatorState
  standardIndicators?: readonly string[]
  favoriteConfigs?: KlineFavoriteConfigs
  standardInputs?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  standardColors?: Readonly<Record<string, Readonly<Record<string, string>>>>
  drawingStyles?: Readonly<Record<string, Partial<DrawingStyle>>>
  overlays?: KlineOverlays
  onOverlayMarkerClick?: (marker: KlineOverlayMarker) => void
  onOverlayBandClick?: () => void
  drawings: readonly KlineUserDrawing[]
  tool: string | null
  onToolChange: (tool: string | null) => void
  onDrawingsChange: (next: readonly KlineUserDrawing[]) => void
  onSelectionChange?: (count: number) => void
}>

const MainCharts = forwardRef<MarketKlineChartHandle, MarketKlineChartProps>(function MarketKlineChart(props, ref) {
  const resolveText = useMarketKlineTextKey()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const managerRef = useRef<DrawingManager | undefined>(undefined)
  const entriesRef = useRef(new Map<string, { chart: IChartApi; off: () => void }>())
  const rangeRef = useRef<LogicalRange | null>(null)
  const applyingRef = useRef(false)
  const applyingCrosshairRef = useRef(false)
  const crosshairTargetsRef = useRef(new Map<string, CrosshairTarget>())
  const followRef = useRef(true)
  const rightMarginRef = useRef(30)
  const barCountRef = useRef(0)
  const [width, setWidth] = useState(0)
  const [chartVersion, setChartVersion] = useState(0)

  const chartBars = useMemo(() => chartBarsOf(props.bars, props.forming), [props.bars, props.forming])
  const computations = useMemo(
    () => computeKlineIndicators(
      props.bars,
      props.indicators,
      props.favoriteConfigs ?? KLINE_FAVORITE_CONFIG_DEFAULTS
    ),
    [props.bars, props.indicators, props.favoriteConfigs]
  )
  const standardIndicators = props.standardIndicators ?? NO_STANDARD_INDICATORS
  const standardInputs = props.standardInputs ?? NO_STANDARD_INPUTS
  const standardColors = props.standardColors ?? NO_STANDARD_COLORS
  const libraryComputations = useMemo(
    () => computeLibraryIndicators(
      props.bars,
      standardIndicators,
      props.symbol,
      props.interval,
      standardInputs,
      standardColors
    ),
    [props.bars, standardIndicators, props.symbol, props.interval, standardInputs, standardColors]
  )
  const mainLines = useMemo(
    () => KLINE_INDICATORS
      .filter(indicator => indicator.pane === 'main' && props.indicators[indicator.id])
      .flatMap(indicator => computations[indicator.id]?.lines ?? []),
    [computations, props.indicators]
  )
  const volumeLines = useMemo(
    () => computations.MAVOL?.lines ?? [],
    [computations]
  )
  const subIndicators = useMemo(
    () => KLINE_INDICATORS.filter(indicator => indicator.pane === 'sub' && props.indicators[indicator.id]),
    [props.indicators]
  )
  const libraryOverlays = useMemo(
    () => libraryComputations.filter(item => item.entry.overlay),
    [libraryComputations]
  )
  const librarySubIndicators = useMemo(
    () => libraryComputations.filter(item => !item.entry.overlay),
    [libraryComputations]
  )
  const renderableLibrarySubs = librarySubIndicators.filter(item => item.failure === undefined)
  const failedOverlays = libraryOverlays.filter(item => item.failure !== undefined)
  const visibleBars = visibleBarsForWidth(width)
  barCountRef.current = chartBars.length

  useImperativeHandle(ref, () => ({
    deleteSelected: () => {
      const manager = managerRef.current
      if (manager === undefined) return
      for (const id of manager.selection()) manager.remove(id)
    },
    updateSelectedStyle: (kind, patch) => {
      const manager = managerRef.current
      if (manager === undefined) return
      for (const id of manager.selection()) {
        const drawing = manager.get(id)
        if (drawing === undefined || drawing.kind !== kind) continue
        manager.update({ ...drawing, style: { ...drawing.style, ...patch } })
      }
    },
    resetSelectedStyle: kind => {
      const manager = managerRef.current
      if (manager === undefined) return
      for (const id of manager.selection()) {
        const drawing = manager.get(id)
        if (drawing === undefined || drawing.kind !== kind) continue
        manager.update({ ...drawing, style: { ...defaultStyleFor(drawing.kind as DrawingKind) } })
      }
    }
  }), [])

  useEffect(() => {
    const element = rootRef.current
    if (element === null) return
    const measure = (): void => setWidth(element.clientWidth)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const applyRangeToAll = useCallback((range: LogicalRange): void => {
    applyingRef.current = true
    for (const entry of entriesRef.current.values()) {
      try { entry.chart.timeScale().setVisibleLogicalRange(range) } catch { /* chart may be gone */ }
    }
    applyingRef.current = false
  }, [])

  const registerChart = useCallback((key: string, chart: IChartApi): void => {
    const handler = (range: LogicalRange | null): void => {
      // 首次跟随区间还没应用前，图表自动报上来的初始区间不算“用户移走了”，否则留白会被误判成手动平移。
      if (applyingRef.current || range === null || rangeRef.current === null) return
      rangeRef.current = range
      followRef.current = range.to >= barCountRef.current - 1 + rightMarginRef.current - 1.5
      applyingRef.current = true
      for (const [otherKey, entry] of entriesRef.current) {
        if (otherKey === key) continue
        try { entry.chart.timeScale().setVisibleLogicalRange(range) } catch { /* chart may be gone */ }
      }
      applyingRef.current = false
    }
    const crosshairHandler = (param: MouseEventParams): void => {
      if (applyingCrosshairRef.current) return
      const time = param.time
      applyingCrosshairRef.current = true
      try {
        if (typeof time !== 'number') {
          for (const [otherKey, entry] of entriesRef.current) {
            if (otherKey === key) continue
            try { entry.chart.clearCrosshairPosition() } catch { /* chart may be gone */ }
          }
          return
        }
        for (const [otherKey, entry] of entriesRef.current) {
          if (otherKey === key) continue
          const target = crosshairTargetsRef.current.get(otherKey)
          if (target === undefined) continue
          try {
            entry.chart.setCrosshairPosition(target.valueAt(time) ?? 0, time as Time, target.series)
          } catch { /* chart may be gone */ }
        }
      } finally {
        applyingCrosshairRef.current = false
      }
    }
    chart.timeScale().subscribeVisibleLogicalRangeChange(handler)
    chart.subscribeCrosshairMove(crosshairHandler)
    const off = (): void => {
      try { chart.timeScale().unsubscribeVisibleLogicalRangeChange(handler) } catch { /* chart may be gone */ }
      try { chart.unsubscribeCrosshairMove(crosshairHandler) } catch { /* chart may be gone */ }
    }
    entriesRef.current.set(key, { chart, off })
    setChartVersion(value => value + 1)
  }, [])

  const unregisterChart = useCallback((key: string): void => {
    const entry = entriesRef.current.get(key)
    if (entry === undefined) return
    entriesRef.current.delete(key)
    try { entry.off() } catch { /* chart may be gone */ }
    setChartVersion(value => value + 1)
  }, [])

  const registerCrosshairTarget = useCallback((key: string, target: CrosshairTarget | undefined): void => {
    if (target === undefined) crosshairTargetsRef.current.delete(key)
    else crosshairTargetsRef.current.set(key, target)
  }, [])

  // 数据长度/可视根数（窗口大小）变化时：仍在跟随最新就重算显示根数；用户手动平移走了就不打扰他。
  useEffect(() => {
    if (entriesRef.current.size === 0 || chartBars.length === 0) return
    if (followRef.current) {
      const next = followVisibleRange(chartBars.length, visibleBars)
      rightMarginRef.current = next.rightMarginBars
      rangeRef.current = {
        from: next.from as Logical,
        to: next.to as Logical
      }
    }
    if (rangeRef.current !== null) applyRangeToAll(rangeRef.current)
  }, [chartBars.length, visibleBars, chartVersion, applyRangeToAll])

  return (
    <div ref={rootRef} className="mi-kline__charts">
      <PricePane
        chartBars={chartBars}
        mainLines={mainLines}
        libraryIndicators={libraryOverlays}
        symbol={props.symbol}
        interval={props.interval}
        language={props.language}
        timeZone={props.timeZone}
        drawings={props.drawings}
        drawingStyles={props.drawingStyles}
        overlays={props.overlays}
        onOverlayMarkerClick={props.onOverlayMarkerClick}
        onOverlayBandClick={props.onOverlayBandClick}
        tool={props.tool}
        onToolChange={props.onToolChange}
        onDrawingsChange={props.onDrawingsChange}
        onSelectionChange={props.onSelectionChange}
        showTimeAxis={false}
        managerRef={managerRef}
        registerChart={registerChart}
        registerCrosshairTarget={registerCrosshairTarget}
        unregisterChart={unregisterChart}
        resolveText={resolveText}
      />
      <VolumePane
        chartBars={chartBars}
        overlayLines={volumeLines}
        language={props.language}
        timeZone={props.timeZone}
        showTimeAxis={subIndicators.length === 0 && renderableLibrarySubs.length === 0}
        registerChart={registerChart}
        registerCrosshairTarget={registerCrosshairTarget}
        unregisterChart={unregisterChart}
        resolveText={resolveText}
      />
      {subIndicators.map((indicator, index) => {
        const computation = computations[indicator.id]
        if (computation === undefined) return null
        return (
          <IndicatorPane
            key={indicator.id}
            indicatorId={indicator.id}
            titleKey={indicator.labelKey}
            computation={computation}
            chartBars={chartBars}
            language={props.language}
            timeZone={props.timeZone}
            showTimeAxis={index === subIndicators.length - 1 && renderableLibrarySubs.length === 0}
            registerChart={registerChart}
            registerCrosshairTarget={registerCrosshairTarget}
            unregisterChart={unregisterChart}
            resolveText={resolveText}
          />
        )
      })}
      {librarySubIndicators.map(computation => (
        <LibraryIndicatorPane
          key={computation.id}
          computation={computation}
          showTimeAxis={computation.failure === undefined
            && renderableLibrarySubs.indexOf(computation) === renderableLibrarySubs.length - 1}
          registerChart={registerChart}
          unregisterChart={unregisterChart}
          resolveText={resolveText}
        />
      ))}
      {failedOverlays.map(computation => (
        <section key={computation.id} className="mi-kline__card mi-kline__card--indicator">
          <header className="mi-kline__card-head">
            <div className="mi-kline__card-title">{computation.entry.shortName || computation.entry.name}</div>
            <span className="mi-kline__card-sub">{computation.entry.name}</span>
          </header>
          <div className="mi-kline__library-error">
            <InlineNotice tone="danger" wrap>
              {resolveText('libraryIndicatorFailed', { reason: computation.failure ?? '' })}
            </InlineNotice>
          </div>
        </section>
      ))}
    </div>
  )
})

export const MarketKlineChart = MainCharts
