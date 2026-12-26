import { useEffect, useRef, useState } from 'react'
import { HistogramSeries, LineSeries, createChart, type IChartApi, type ISeriesApi, type MouseEventParams } from 'lightweight-charts'

import { readKlineChartPalette, type KlineChartPalette } from './klineChartTheme'
import {
  IndicatorLegend,
  chartOptions,
  histogramDataOf,
  indicatorLineColor,
  lineDataOf,
  type RegisterChart,
  type RegisterCrosshairTarget,
  type ResolveText,
  type UnregisterChart
} from './klinePaneSupport'
import type { KlineIndicatorComputation } from './klineIndicators'
import type { KlineChartBar, KlineIndicatorId, KlineLanguage } from './klineModel'

type IndicatorPaneProps = Readonly<{
  indicatorId: KlineIndicatorId
  titleKey: string
  computation: KlineIndicatorComputation
  chartBars: readonly KlineChartBar[]
  language: KlineLanguage
  timeZone: string
  showTimeAxis: boolean
  registerChart: RegisterChart
  registerCrosshairTarget?: RegisterCrosshairTarget
  unregisterChart: UnregisterChart
  resolveText: ResolveText
}>

export function IndicatorPane(props: IndicatorPaneProps): React.ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const chartRef = useRef<IChartApi | undefined>(undefined)
  const seriesRef = useRef(new Map<string, ISeriesApi<'Line'> | ISeriesApi<'Histogram'>>())
  const paletteRef = useRef<KlineChartPalette | undefined>(undefined)
  const [hoverTime, setHoverTime] = useState<number | undefined>(undefined)
  const paneKey = `ind-${props.indicatorId}`
  const formingBar = props.chartBars[props.chartBars.length - 1]
  const formingTime = formingBar?.forming === true ? Math.floor(formingBar.openMs / 1000) : undefined

  useEffect(() => {
    const container = containerRef.current
    if (container === null) return
    const palette = readKlineChartPalette(container)
    if (palette.surface === '' && palette.text === '') return
    const chart = createChart(container, chartOptions(palette, props.showTimeAxis))
    chartRef.current = chart
    paletteRef.current = palette
    seriesRef.current = new Map()
    props.registerChart(paneKey, chart)
    const crosshairHandler = (param: MouseEventParams): void => {
      setHoverTime(typeof param.time === 'number' ? param.time : undefined)
    }
    chart.subscribeCrosshairMove(crosshairHandler)
    return () => {
      chart.unsubscribeCrosshairMove(crosshairHandler)
      props.registerCrosshairTarget?.(paneKey, undefined)
      props.unregisterChart(paneKey)
      chart.remove()
      chartRef.current = undefined
      seriesRef.current = new Map()
    }
  }, [props.indicatorId, props.language, props.timeZone, props.registerChart, props.unregisterChart, paneKey])

  useEffect(() => {
    const chart = chartRef.current
    const palette = paletteRef.current
    if (chart === undefined || palette === undefined) return
    for (const line of props.computation.lines) {
      if (seriesRef.current.has(line.key)) continue
      const series = line.kind === 'histogram'
        ? chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false })
        : chart.addSeries(LineSeries, {
          color: indicatorLineColor(line, palette),
          lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false
        })
      seriesRef.current.set(line.key, series)
    }
    const wanted = new Set(props.computation.lines.map(line => line.key))
    for (const [key, series] of seriesRef.current) {
      if (wanted.has(key)) continue
      try { chart.removeSeries(series) } catch { /* chart may be gone */ }
      seriesRef.current.delete(key)
    }
    for (const line of props.computation.lines) {
      const series = seriesRef.current.get(line.key)
      if (series === undefined) continue
      if (line.kind === 'histogram') {
        (series as ISeriesApi<'Histogram'>).setData(histogramDataOf(line.points, formingTime, palette, line.color))
      } else {
        const lineSeries = series as ISeriesApi<'Line'>
        if (typeof lineSeries.applyOptions === 'function') {
          lineSeries.applyOptions({ color: indicatorLineColor(line, palette) })
        }
        lineSeries.setData(lineDataOf(line.points, formingTime))
      }
    }
  }, [props.computation, formingTime, props.indicatorId, props.language, props.timeZone])

  useEffect(() => {
    const series = seriesRef.current.values().next().value
    const line = props.computation.lines[0]
    if (series === undefined || line === undefined) return
    props.registerCrosshairTarget?.(paneKey, {
      series,
      valueAt: time => {
        const point = line.points.find(item => item.time === time)
        return point?.value ?? undefined
      }
    })
  }, [props.computation, paneKey, props.registerCrosshairTarget])

  useEffect(() => {
    chartRef.current?.timeScale().applyOptions({ visible: props.showTimeAxis })
  }, [props.showTimeAxis])

  return (
    <section className="mi-kline__card mi-kline__card--indicator">
      <header className="mi-kline__card-head">
        <div className="mi-kline__card-title">{props.resolveText(props.titleKey)}</div>
        <IndicatorLegend
          lines={props.computation.lines}
          time={hoverTime}
          resolveText={props.resolveText}
          language={props.language}
        />
      </header>
      <div className="mi-kline__canvas-wrap mi-kline__canvas-wrap--indicator">
        <div ref={containerRef} className="mi-kline__canvas" data-test={`kline-indicator-canvas-${props.indicatorId}`} />
      </div>
    </section>
  )
}
