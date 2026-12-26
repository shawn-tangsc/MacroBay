import { useEffect, useRef } from 'react'
import { createChart, type IChartApi } from 'lightweight-charts'
import { IndicatorRenderer } from 'lightweight-charts-indicators/render'

import { InlineNotice } from '@platform/ui/components/inline-notice'

import { readKlineChartPalette } from './klineChartTheme'
import {
  chartOptions,
  type RegisterChart,
  type ResolveText,
  type UnregisterChart
} from './klinePaneSupport'
import type { KlineLibraryComputation } from './klineLibraryIndicators'

type LibraryIndicatorPaneProps = Readonly<{
  computation: KlineLibraryComputation
  showTimeAxis: boolean
  registerChart: RegisterChart
  unregisterChart: UnregisterChart
  resolveText: ResolveText
}>

/** 库指标副图卡：一个指标一张卡，画法交给库自带的 IndicatorRenderer。 */
export function LibraryIndicatorPane(props: LibraryIndicatorPaneProps): React.ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const chartRef = useRef<IChartApi | undefined>(undefined)
  const rendererRef = useRef<IndicatorRenderer | undefined>(undefined)
  const { computation } = props
  const paneKey = `lib-${computation.id}`
  const failed = computation.failure !== undefined

  useEffect(() => {
    if (failed) return
    const container = containerRef.current
    if (container === null) return
    const palette = readKlineChartPalette(container)
    if (palette.surface === '' && palette.text === '') return
    const chart = createChart(container, chartOptions(palette, props.showTimeAxis))
    const renderer = new IndicatorRenderer(chart, { paneIndex: 0 })
    chartRef.current = chart
    rendererRef.current = renderer
    props.registerChart(paneKey, chart)
    return () => {
      props.unregisterChart(paneKey)
      try { renderer.clear() } catch { /* chart may be gone */ }
      chart.remove()
      chartRef.current = undefined
      rendererRef.current = undefined
    }
  }, [computation.id, failed, props.registerChart, props.unregisterChart, paneKey])

  useEffect(() => {
    const renderer = rendererRef.current
    if (failed || renderer === undefined || computation.result === undefined) return
    try {
      renderer.render(computation.entry, computation.result, [...computation.bars], {
        inputs: { ...computation.inputs },
        plots: { ...computation.plotOverrides },
        reuseSeries: true,
        lastValueVisible: true,
        titleVisible: true,
        priceLineVisible: false
      })
    } catch {
      // 单个指标画不出来不拖垮主图和其它卡片。
    }
  }, [computation, failed])

  useEffect(() => {
    chartRef.current?.timeScale().applyOptions({ visible: props.showTimeAxis })
  }, [props.showTimeAxis])

  const title = computation.entry.shortName || computation.entry.name
  return (
    <section className="mi-kline__card mi-kline__card--indicator" data-test={`kline-library-card-${computation.id}`}>
      <header className="mi-kline__card-head">
        <div className="mi-kline__card-title" title={computation.entry.name}>{title}</div>
        <span className="mi-kline__card-sub">{computation.entry.name}</span>
      </header>
      {failed ? (
        <div className="mi-kline__library-error">
          <InlineNotice tone="danger" wrap>
            {props.resolveText('libraryIndicatorFailed', { reason: computation.failure ?? '' })}
          </InlineNotice>
        </div>
      ) : (
        <div className="mi-kline__canvas-wrap mi-kline__canvas-wrap--indicator">
          <div
            ref={containerRef}
            className="mi-kline__canvas"
            data-test={`kline-library-indicator-canvas-${computation.id}`}
          />
        </div>
      )}
    </section>
  )
}
