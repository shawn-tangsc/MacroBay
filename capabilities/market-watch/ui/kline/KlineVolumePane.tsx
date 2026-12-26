import { useEffect, useRef } from 'react'
import { HistogramSeries, createChart, type IChartApi, type ISeriesApi } from 'lightweight-charts'

import { readKlineChartPalette, type KlineChartPalette } from './klineChartTheme'
import { chartOptions, timeOf, type RegisterChart, type ResolveText, type UnregisterChart } from './klinePaneSupport'
import type { KlineChartBar, KlineLanguage } from './klineModel'

type VolumePaneProps = Readonly<{
  chartBars: readonly KlineChartBar[]
  language: KlineLanguage
  timeZone: string
  showTimeAxis: boolean
  registerChart: RegisterChart
  unregisterChart: UnregisterChart
  resolveText: ResolveText
}>

export function VolumePane(props: VolumePaneProps): React.ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const chartRef = useRef<IChartApi | undefined>(undefined)
  const seriesRef = useRef<ISeriesApi<'Histogram'> | undefined>(undefined)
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
    paletteRef.current = palette
    props.registerChart('volume', chart)
    return () => {
      props.unregisterChart('volume')
      chart.remove()
      chartRef.current = undefined
      seriesRef.current = undefined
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

  useEffect(() => {
    chartRef.current?.timeScale().applyOptions({ visible: props.showTimeAxis })
  }, [props.showTimeAxis])

  return (
    <section className="mi-kline__card mi-kline__card--volume">
      <header className="mi-kline__card-head">
        <div className="mi-kline__card-title">{props.resolveText('cardVolume')}</div>
      </header>
      <div className="mi-kline__canvas-wrap mi-kline__canvas-wrap--volume">
        <div ref={containerRef} className="mi-kline__canvas" data-test="kline-volume-canvas" />
      </div>
    </section>
  )
}
