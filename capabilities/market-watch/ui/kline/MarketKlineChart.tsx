import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import type { IChartApi, Logical, LogicalRange } from 'lightweight-charts'
import type { DrawingManager } from 'lightweight-charts-drawing'

import type { MarketKlineInterval, MarketKlineSymbol } from '../../kline/klineContracts'
import { useMarketKlineTextKey } from '../../i18n/klineText'
import { IndicatorPane } from './KlineIndicatorPane'
import { PricePane } from './KlinePricePane'
import { VolumePane } from './KlineVolumePane'
import { computeKlineIndicators } from './klineIndicators'
import {
  KLINE_INDICATORS,
  chartBarsOf,
  visibleBarsForWidth,
  type KlineBarValues,
  type KlineFormingBar,
  type KlineIndicatorState,
  type KlineLanguage,
  type KlineUserDrawing
} from './klineModel'

export type MarketKlineChartHandle = Readonly<{ deleteSelected: () => void }>

type Props = Readonly<{
  bars: readonly KlineBarValues[]
  forming?: KlineFormingBar
  symbol: MarketKlineSymbol
  interval: MarketKlineInterval
  language: KlineLanguage
  timeZone: string
  indicators: KlineIndicatorState
  drawings: readonly KlineUserDrawing[]
  tool: string | null
  onToolChange: (tool: string | null) => void
  onDrawingsChange: (next: readonly KlineUserDrawing[]) => void
  onSelectionChange?: (count: number) => void
}>

const MainCharts = forwardRef<MarketKlineChartHandle, Props>(function MarketKlineChart(props, ref) {
  const resolveText = useMarketKlineTextKey()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const managerRef = useRef<DrawingManager | undefined>(undefined)
  const entriesRef = useRef(new Map<string, { chart: IChartApi; off: () => void }>())
  const rangeRef = useRef<LogicalRange | null>(null)
  const applyingRef = useRef(false)
  const followRef = useRef(true)
  const barCountRef = useRef(0)
  const [width, setWidth] = useState(0)
  const [chartVersion, setChartVersion] = useState(0)

  const chartBars = useMemo(() => chartBarsOf(props.bars, props.forming), [props.bars, props.forming])
  const computations = useMemo(
    () => computeKlineIndicators(props.bars, props.indicators),
    [props.bars, props.indicators]
  )
  const mainLines = useMemo(
    () => KLINE_INDICATORS
      .filter(indicator => indicator.pane === 'main' && props.indicators[indicator.id])
      .flatMap(indicator => computations[indicator.id]?.lines ?? []),
    [computations, props.indicators]
  )
  const subIndicators = useMemo(
    () => KLINE_INDICATORS.filter(indicator => indicator.pane === 'sub' && props.indicators[indicator.id]),
    [props.indicators]
  )
  const visibleBars = visibleBarsForWidth(width)
  barCountRef.current = chartBars.length

  useImperativeHandle(ref, () => ({
    deleteSelected: () => {
      const manager = managerRef.current
      if (manager === undefined) return
      for (const id of manager.selection()) manager.remove(id)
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
      if (applyingRef.current || range === null) return
      rangeRef.current = range
      followRef.current = range.to >= barCountRef.current - 1.5
      applyingRef.current = true
      for (const [otherKey, entry] of entriesRef.current) {
        if (otherKey === key) continue
        try { entry.chart.timeScale().setVisibleLogicalRange(range) } catch { /* chart may be gone */ }
      }
      applyingRef.current = false
    }
    chart.timeScale().subscribeVisibleLogicalRangeChange(handler)
    const off = (): void => {
      try { chart.timeScale().unsubscribeVisibleLogicalRangeChange(handler) } catch { /* chart may be gone */ }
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

  // 数据长度/可视根数（窗口大小）变化时：仍在跟随最新就重算显示根数；用户手动平移走了就不打扰他。
  useEffect(() => {
    if (entriesRef.current.size === 0 || chartBars.length === 0) return
    if (followRef.current) {
      rangeRef.current = {
        from: Math.max(0, chartBars.length - visibleBars) as Logical,
        to: chartBars.length as Logical
      }
    }
    if (rangeRef.current !== null) applyRangeToAll(rangeRef.current)
  }, [chartBars.length, visibleBars, chartVersion, applyRangeToAll])

  return (
    <div ref={rootRef} className="mi-kline__charts">
      <PricePane
        chartBars={chartBars}
        mainLines={mainLines}
        symbol={props.symbol}
        interval={props.interval}
        language={props.language}
        timeZone={props.timeZone}
        drawings={props.drawings}
        tool={props.tool}
        onToolChange={props.onToolChange}
        onDrawingsChange={props.onDrawingsChange}
        onSelectionChange={props.onSelectionChange}
        showTimeAxis={false}
        managerRef={managerRef}
        registerChart={registerChart}
        unregisterChart={unregisterChart}
        resolveText={resolveText}
      />
      <VolumePane
        chartBars={chartBars}
        language={props.language}
        timeZone={props.timeZone}
        showTimeAxis={subIndicators.length === 0}
        registerChart={registerChart}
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
            showTimeAxis={index === subIndicators.length - 1}
            registerChart={registerChart}
            unregisterChart={unregisterChart}
            resolveText={resolveText}
          />
        )
      })}
    </div>
  )
})

export const MarketKlineChart = MainCharts
