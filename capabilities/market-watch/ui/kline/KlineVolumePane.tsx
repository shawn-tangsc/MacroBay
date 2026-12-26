import { useEffect, useRef, useState } from 'react'
import { HistogramSeries, LineSeries, createChart, type IChartApi, type ISeriesApi, type MouseEventParams } from 'lightweight-charts'

import { readKlineChartPalette, type KlineChartPalette } from './klineChartTheme'
import {
  IndicatorLegend,
  chartOptions,
  indicatorLineColor,
  lineDataOf,
  timeOf,
  type RegisterChart,
  type RegisterCrosshairTarget,
  type ResolveText,
  type UnregisterChart
} from './klinePaneSupport'
import type { KlineIndicatorLine } from './klineIndicators'
import type { KlineChartBar, KlineLanguage } from './klineModel'

type VolumePaneProps = Readonly<{
  chartBars: readonly KlineChartBar[]
  overlayLines: readonly KlineIndicatorLine[]
  language: KlineLanguage
  timeZone: string
  showTimeAxis: boolean
  registerChart: RegisterChart
  registerCrosshairTarget?: RegisterCrosshairTarget
  unregisterChart: UnregisterChart
  resolveText: ResolveText
}>

export function VolumePane(props: VolumePaneProps): React.ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const chartRef = useRef<IChartApi | undefined>(undefined)
  const seriesRef = useRef<ISeriesApi<'Histogram'> | undefined>(undefined)
  const overlayRef = useRef(new Map<string, ISeriesApi<'Line'>>())
  const barsRef = useRef(props.chartBars)
  barsRef.current = props.chartBars
  const [hoverTime, setHoverTime] = useState<number | undefined>(undefined)
  const paletteRef = useRef<KlineChartPalette | undefined>(undefined)

  useEffect(() => {
    const container = containerRef.current
    if (container === null) return
    const palette = readKlineChartPalette(container)
    if (palette.surface === '' && palette.text === '') return
    const chart = createChart(container, chartOptions(palette, props.showTimeAxis))
    const series = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false
    })
    chartRef.current = chart
    seriesRef.current = series
    overlayRef.current = new Map()
    paletteRef.current = palette
    props.registerChart('volume', chart)
    props.registerCrosshairTarget?.('volume', {
      series,
      valueAt: time => barsRef.current.find(bar => timeOf(bar.openMs) === time)?.volume
    })
    const crosshairHandler = (param: MouseEventParams): void => {
      setHoverTime(typeof param.time === 'number' ? param.time : undefined)
    }
    chart.subscribeCrosshairMove(crosshairHandler)
    return () => {
      chart.unsubscribeCrosshairMove(crosshairHandler)
      props.registerCrosshairTarget?.('volume', undefined)
      props.unregisterChart('volume')
      chart.remove()
      chartRef.current = undefined
      seriesRef.current = undefined
      overlayRef.current = new Map()
    }
  }, [props.language, props.timeZone, props.registerChart, props.unregisterChart])

  useEffect(() => {
    const series = seriesRef.current
    const palette = paletteRef.current
    if (series === undefined || palette === undefined) return
    series.setData(props.chartBars.map(bar => ({
      time: timeOf(bar.openMs),
      value: bar.volume,
      color: bar.close >= bar.open ? palette.up : palette.down
    })))
  }, [props.chartBars, props.language, props.timeZone])

  // 量柱上的成交量均线（MAVOL 等）：同一 key 复用 series，只换数据/颜色。
  useEffect(() => {
    const chart = chartRef.current
    const palette = paletteRef.current
    if (chart === undefined || palette === undefined) return
    const wanted = new Set(props.overlayLines.map(line => line.key))
    for (const [key, series] of overlayRef.current) {
      if (wanted.has(key)) continue
      try { chart.removeSeries(series) } catch { /* chart may be gone */ }
      overlayRef.current.delete(key)
    }
    const lastBar = props.chartBars[props.chartBars.length - 1]
    const formingTime = lastBar?.forming === true ? Math.floor(lastBar.openMs / 1000) : undefined
    for (const line of props.overlayLines) {
      let series = overlayRef.current.get(line.key)
      if (series === undefined) {
        series = chart.addSeries(LineSeries, {
          color: indicatorLineColor(line, palette),
          priceScaleId: 'right',
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false
        })
        overlayRef.current.set(line.key, series)
      }
      if (typeof series.applyOptions === 'function') {
        series.applyOptions({ color: indicatorLineColor(line, palette) })
      }
      series.setData(lineDataOf(line.points, formingTime))
    }
  }, [props.overlayLines, props.chartBars, props.language, props.timeZone])

  useEffect(() => {
    chartRef.current?.timeScale().applyOptions({ visible: props.showTimeAxis })
  }, [props.showTimeAxis])

  return (
    <section className="mi-kline__card mi-kline__card--volume">
      <header className="mi-kline__card-head">
        <div className="mi-kline__card-title">{props.resolveText('cardVolume')}</div>
        <IndicatorLegend
          lines={props.overlayLines}
          time={hoverTime}
          resolveText={props.resolveText}
          language={props.language}
        />
      </header>
      <div className="mi-kline__canvas-wrap mi-kline__canvas-wrap--volume">
        <div ref={containerRef} className="mi-kline__canvas" data-test="kline-volume-canvas" />
      </div>
    </section>
  )
}
