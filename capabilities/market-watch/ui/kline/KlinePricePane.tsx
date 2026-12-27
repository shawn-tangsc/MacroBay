import { useEffect, useRef, useState } from 'react'
import {
  CandlestickSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type MouseEventParams,
  type Time
} from 'lightweight-charts'
import { IndicatorRenderer } from 'lightweight-charts-indicators/render'
import {
  DrawingManager,
  defaultStyleFor,
  setDefaultStyleOverride,
  setNumberFormat,
  type DrawingKind,
  type DrawingStyle
} from 'lightweight-charts-drawing'

import { StatusPill } from '@platform/ui/components/status-pill'

import type { MarketKlineInterval, MarketKlineSymbol } from '../../kline/klineContracts'
import { klineNumberFormat, readKlineChartPalette } from './klineChartTheme'
import {
  IndicatorLegend,
  chartOptions,
  indicatorLineColor,
  lineDataOf,
  pluginDrawingOf,
  timeOf,
  type RegisterChart,
  type RegisterCrosshairTarget,
  type ResolveText,
  type UnregisterChart
} from './klinePaneSupport'
import {
  formatKlineTime,
  formatKlinePrice,
  pluginDrawingsOf,
  pluginKindOf,
  userDrawingsFromPlugin,
  userKindOf,
  type KlineChartBar,
  type KlineLanguage,
  type KlineUserDrawing
} from './klineModel'
import type { KlineIndicatorLine } from './klineIndicators'
import { KlineBandFillPrimitive } from './klineBandFillPrimitive'
import type { KlineLibraryComputation } from './klineLibraryIndicators'
import {
  hitOverlayBand,
  hitOverlayMarker,
  overlayPriceLineOf,
  type KlineOverlayLineStyle,
  type KlineOverlayMarker,
  type KlineOverlays,
  type KlineOverlayPriceLine
} from './klineOverlays'
import { KlineOverlayBandPrimitive } from './klineOverlayBandPrimitive'

type AttachableLineSeries = ISeriesApi<'Line'> & {
  attachPrimitive?: (primitive: KlineBandFillPrimitive) => void
  detachPrimitive?: (primitive: KlineBandFillPrimitive) => void
}

type PricePaneProps = Readonly<{
  chartBars: readonly KlineChartBar[]
  mainLines: readonly KlineIndicatorLine[]
  libraryIndicators: readonly KlineLibraryComputation[]
  symbol: MarketKlineSymbol
  interval: MarketKlineInterval
  language: KlineLanguage
  timeZone: string
  drawings: readonly KlineUserDrawing[]
  drawingStyles?: Readonly<Record<string, Partial<DrawingStyle>>>
  tool: string | null
  onToolChange: (tool: string | null) => void
  onDrawingsChange: (next: readonly KlineUserDrawing[]) => void
  onSelectionChange?: (count: number) => void
  showTimeAxis: boolean
  managerRef: { current: DrawingManager | undefined }
  registerChart: RegisterChart
  registerCrosshairTarget?: RegisterCrosshairTarget
  unregisterChart: UnregisterChart
  resolveText: ResolveText
  overlays?: KlineOverlays
  onOverlayMarkerClick?: (marker: KlineOverlayMarker) => void
  onOverlayBandClick?: () => void
}>

export function PricePane(props: PricePaneProps): React.ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const chartRef = useRef<IChartApi | undefined>(undefined)
  const candleRef = useRef<ISeriesApi<'Candlestick'> | undefined>(undefined)
  const overlayRef = useRef(new Map<string, ISeriesApi<'Line'>>())
  const bollFillRef = useRef<Readonly<{ primitive: KlineBandFillPrimitive; series: ISeriesApi<'Line'> }> | undefined>(undefined)
  const libraryRendererRef = useRef(new Map<string, IndicatorRenderer>())
  const overlayLinesRef = useRef<IPriceLine[]>([])
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | undefined>(undefined)
  const bandPrimitiveRef = useRef<Readonly<{ primitive: KlineOverlayBandPrimitive; series: ISeriesApi<'Candlestick'> }> | undefined>(undefined)
  const overlaysRef = useRef(props.overlays)
  overlaysRef.current = props.overlays
  const markerClickRef = useRef(props.onOverlayMarkerClick)
  markerClickRef.current = props.onOverlayMarkerClick
  const bandClickRef = useRef(props.onOverlayBandClick)
  bandClickRef.current = props.onOverlayBandClick
  const toolRef = useRef(props.tool)
  toolRef.current = props.tool
  const barsRef = useRef(props.chartBars)
  barsRef.current = props.chartBars
  const changingRef = useRef(false)
  const [hoverTime, setHoverTime] = useState<number | undefined>(undefined)
  const suppressRef = useRef(false)
  const lastPluginJsonRef = useRef('[]')
  const drawingsRef = useRef(props.drawings)
  const onDrawingsChangeRef = useRef(props.onDrawingsChange)
  const onToolChangeRef = useRef(props.onToolChange)
  const onSelectionChangeRef = useRef(props.onSelectionChange)
  drawingsRef.current = props.drawings
  onDrawingsChangeRef.current = props.onDrawingsChange
  onToolChangeRef.current = props.onToolChange
  onSelectionChangeRef.current = props.onSelectionChange

  const formingBar = props.chartBars[props.chartBars.length - 1]
  const formingTime = formingBar?.forming === true ? Math.floor(formingBar.openMs / 1000) : undefined
  const previousBar = props.chartBars[props.chartBars.length - 2]
  const lastBar = props.chartBars[props.chartBars.length - 1]

  useEffect(() => {
    const container = containerRef.current
    if (container === null) return
    const palette = readKlineChartPalette(container)
    if (palette.surface === '' && palette.text === '') return
    const chart = createChart(container, chartOptions(palette, props.showTimeAxis))
    const candles = chart.addSeries(CandlestickSeries, {
      upColor: palette.up, downColor: palette.down,
      borderVisible: false, wickUpColor: palette.up, wickDownColor: palette.down
    })
    setNumberFormat(klineNumberFormat(props.language))
    const manager = new DrawingManager(chart, candles, {
      keyboard: true,
      magnet: 'weak',
      timeInfo: () => ({ timeZone: props.timeZone, intraday: props.interval !== '1d' })
    })
    chartRef.current = chart
    candleRef.current = candles
    overlayRef.current = new Map()
    for (const renderer of libraryRendererRef.current.values()) {
      try { renderer.clear() } catch { /* chart may be gone */ }
    }
    libraryRendererRef.current = new Map()
    props.managerRef.current = manager
    lastPluginJsonRef.current = '[]'
    props.registerChart('price', chart)
    props.registerCrosshairTarget?.('price', {
      series: candles,
      valueAt: time => {
        const bar = barsRef.current.find(item => timeOf(item.openMs) === time)
        return bar?.close
      }
    })
    const crosshairHandler = (param: MouseEventParams): void => {
      setHoverTime(typeof param.time === 'number' ? param.time : undefined)
    }
    chart.subscribeCrosshairMove(crosshairHandler)
    const clickHandler = (param: MouseEventParams): void => {
      const callback = markerClickRef.current
      const overlays = overlaysRef.current
      const point = param.point
      if (point === undefined || overlays === undefined) return
      // 选中了画图工具时，点击优先归画线工具，不抢规则抽屉/选中。
      if (toolRef.current !== null) return
      if (callback !== undefined && overlays.markers !== undefined && overlays.markers.length > 0) {
        const hit = hitOverlayMarker(
          overlays.markers,
          barsRef.current,
          point,
          timeMs => chart.timeScale().timeToCoordinate(timeOf(timeMs) as Time),
          price => candles.priceToCoordinate(price)
        )
        if (hit !== undefined) {
          callback(hit)
          return
        }
      }
      const bandClick = bandClickRef.current
      if (bandClick !== undefined && hitOverlayBand(
        overlays,
        point,
        timeMs => chart.timeScale().timeToCoordinate(timeOf(timeMs) as Time),
        price => candles.priceToCoordinate(price),
        chart.paneSize().width
      )) {
        bandClick()
      }
    }
    chart.subscribeClick(clickHandler)

    const offChange = manager.on('change', () => {
      if (suppressRef.current || changingRef.current) return
      changingRef.current = true
      try {
        const previous = new Map(drawingsRef.current.map(drawing => [drawing.id, drawing]))
        const next = userDrawingsFromPlugin(manager.drawings().map(pluginDrawingOf), props.symbol, previous, Date.now())
        lastPluginJsonRef.current = JSON.stringify(pluginDrawingsOf(next))
        onDrawingsChangeRef.current(next)
      } finally {
        changingRef.current = false
      }
    })
    const offSelection = manager.on('selection', ids => onSelectionChangeRef.current?.(ids.length))
    const offTool = manager.on('tool', kind => {
      onToolChangeRef.current(kind === null ? null : userKindOf(kind) ?? null)
    })
    return () => {
      offChange()
      offSelection()
      offTool()
      chart.unsubscribeCrosshairMove(crosshairHandler)
      chart.unsubscribeClick(clickHandler)
      props.registerCrosshairTarget?.('price', undefined)
      props.unregisterChart('price')
      if (bollFillRef.current !== undefined) {
        const fill = bollFillRef.current
        try { (fill.series as AttachableLineSeries).detachPrimitive?.(fill.primitive) } catch { /* chart may be gone */ }
        bollFillRef.current = undefined
      }
      manager.destroy()
      overlayLinesRef.current = []
      markersRef.current = undefined
      bandPrimitiveRef.current = undefined
      chart.remove()
      chartRef.current = undefined
      candleRef.current = undefined
      overlayRef.current = new Map()
      libraryRendererRef.current = new Map()
      props.managerRef.current = undefined
    }
  }, [props.symbol, props.interval, props.language, props.timeZone, props.registerChart, props.unregisterChart])

  useEffect(() => {
    const candles = candleRef.current
    if (candles === undefined) return
    candles.setData(props.chartBars.map(bar => ({
      time: timeOf(bar.openMs),
      open: bar.open, high: bar.high, low: bar.low, close: bar.close
    })))
  }, [props.chartBars, props.symbol, props.interval, props.language, props.timeZone])

  // 新建画线使用该工具保存的样式覆盖（颜色/线宽/线型/填充等）。
  useEffect(() => {
    setDefaultStyleOverride(kind => ({
      ...defaultStyleFor(kind as DrawingKind),
      ...(props.drawingStyles?.[kind] ?? {})
    }))
    return () => { setDefaultStyleOverride(() => undefined) }
  }, [props.drawingStyles])

  // 库指标的主图叠加画法也交给库渲染器（先清掉上一轮不在选中集合里的）。
  useEffect(() => {
    const chart = chartRef.current
    const candles = candleRef.current
    if (chart === undefined || candles === undefined) return
    const wanted = new Set(props.libraryIndicators.filter(item => item.failure === undefined).map(item => item.id))
    for (const [id, renderer] of libraryRendererRef.current) {
      if (wanted.has(id)) continue
      try { renderer.clear() } catch { /* chart may be gone */ }
      libraryRendererRef.current.delete(id)
    }
    for (const computation of props.libraryIndicators) {
      if (computation.failure !== undefined || computation.result === undefined) continue
      let renderer = libraryRendererRef.current.get(computation.id)
      if (renderer === undefined) {
        renderer = new IndicatorRenderer(chart, { mainSeries: candles })
        libraryRendererRef.current.set(computation.id, renderer)
      }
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
        // 单个库指标画不出来不拖垮主图和其它指标。
      }
    }
  }, [props.libraryIndicators, props.chartBars.length, props.symbol, props.interval])

  useEffect(() => {
    const chart = chartRef.current
    if (chart === undefined) return
    chart.timeScale().applyOptions({ visible: props.showTimeAxis })
  }, [props.showTimeAxis])

  // 调用方叠加层：区间带上下沿、失效线与事件 markers；清旧再画新，不改 K 线与指标。
  useEffect(() => {
    const candles = candleRef.current
    if (candles === undefined) return
    for (const line of overlayLinesRef.current) {
      try { candles.removePriceLine(line) } catch { /* chart may be gone */ }
    }
    overlayLinesRef.current = []
    const overlays = props.overlays
    if (overlays === undefined) {
      markersRef.current?.setMarkers([])
      bandPrimitiveRef.current?.primitive.setData(null, null, '')
      return
    }
    const palette = readKlineChartPalette(containerRef.current)
    const bandColor = overlays.dir === 'resistance'
      ? palette.indicator[1] || palette.text
      : palette.indicator[2] || palette.text
    const lineStyleOf = (style: KlineOverlayLineStyle | undefined): LineStyle =>
      style === 'solid' ? LineStyle.Solid : style === 'dotted' ? LineStyle.Dotted : LineStyle.Dashed
    const pushPriceLine = (
      line: KlineOverlayPriceLine,
      defaultColor: string,
      defaultTitle: string
    ): void => {
      const created = candles.createPriceLine({
        price: line.price,
        color: line.color || defaultColor,
        lineWidth: 1,
        lineStyle: lineStyleOf(line.lineStyle),
        axisLabelVisible: line.axisLabelVisible ?? true,
        title: line.title || defaultTitle
      })
      overlayLinesRef.current.push(created)
    }
    if (overlays.band !== undefined && overlays.band !== null) {
      const [low, high] = overlays.band
      const bandFromMs = overlays.bandFromMs ?? null
      const existing = bandPrimitiveRef.current
      if (existing === undefined) {
        if (typeof candles.attachPrimitive === 'function') {
          const primitive = new KlineOverlayBandPrimitive()
          candles.attachPrimitive(primitive)
          bandPrimitiveRef.current = { primitive, series: candles }
        }
      }
      bandPrimitiveRef.current?.primitive.setData([low, high], bandFromMs, bandColor)
      const label = props.resolveText(
        overlays.dir === 'support' ? 'overlayBandSupport' : 'overlayBandResistance',
        { low: formatKlinePrice(low, props.language), high: formatKlinePrice(high, props.language) }
      )
      // 上下沿保留细线；只在带的上沿显示一条带名称 + 区间价格的标签。
      pushPriceLine({ price: low, axisLabelVisible: false }, bandColor, '')
      pushPriceLine({ price: high, title: label, axisLabelVisible: true }, bandColor, '')
    } else {
      bandPrimitiveRef.current?.primitive.setData(null, null, '')
    }
    const invalidation = overlayPriceLineOf(overlays.invalidation)
    if (invalidation !== null && overlays.status !== 'retired') {
      pushPriceLine(invalidation, palette.down || palette.text, props.resolveText('overlayInvalidation'))
    }
    if (overlays.status !== 'retired') {
      const planEntry = overlayPriceLineOf(overlays.plan?.entry)
      const legacyEntry = overlayPriceLineOf(overlays.entry)
      if (planEntry !== null || legacyEntry !== null) {
        pushPriceLine(
          planEntry ?? legacyEntry!,
          palette.indicator[0] || palette.text,
          props.resolveText('overlayEntry')
        )
      }
      const planTp1 = overlayPriceLineOf(overlays.plan?.tp1)
      const legacyTp = overlayPriceLineOf(overlays.takeProfit)
      if (planTp1 !== null) {
        pushPriceLine(planTp1, palette.up || palette.text, props.resolveText('overlayTp1'))
      } else if (legacyTp !== null) {
        pushPriceLine(legacyTp, palette.up || palette.text, props.resolveText('overlayTakeProfit'))
      }
      const planTp2 = overlayPriceLineOf(overlays.plan?.tp2)
      if (planTp2 !== null) {
        pushPriceLine(planTp2, palette.up || palette.text, props.resolveText('overlayTp2'))
      }
    }
    if (overlays.markers !== undefined && overlays.markers.length > 0) {
      if (markersRef.current === undefined) markersRef.current = createSeriesMarkers(candles, [])
      markersRef.current.setMarkers(overlays.markers.map(marker => ({
        time: timeOf(marker.time) as Time,
        position: marker.position,
        shape: marker.shape,
        color: marker.color,
        ...(marker.text === undefined ? {} : { text: marker.text })
      })))
    } else {
      markersRef.current?.setMarkers([])
    }
  }, [
    props.overlays, props.chartBars, props.language, props.timeZone,
    props.symbol, props.interval, props.resolveText
  ])

  // 主图叠加指标：同一 key 复用 series 只换数据；关掉的指标移除 series。
  useEffect(() => {
    const chart = chartRef.current
    if (chart === undefined) return
    const palette = readKlineChartPalette(containerRef.current)
    const wanted = new Set(props.mainLines.map(line => line.key))
    for (const [key, series] of overlayRef.current) {
      if (wanted.has(key)) continue
      try { chart.removeSeries(series) } catch { /* chart may be gone */ }
      overlayRef.current.delete(key)
    }
    for (const line of props.mainLines) {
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

    // 常用 BOLL：上轨到下轨之间画半透明面积带（颜色跟随上轨）。
    const upperLine = props.mainLines.find(line => line.key === 'boll-up')
    const lowerLine = props.mainLines.find(line => line.key === 'boll-low')
    const upperSeries = overlayRef.current.get('boll-up') as AttachableLineSeries | undefined
    const currentFill = bollFillRef.current
    if (
      upperSeries !== undefined && typeof upperSeries.attachPrimitive === 'function' &&
      upperLine !== undefined && lowerLine !== undefined
    ) {
      if (currentFill === undefined || currentFill.series !== upperSeries) {
        if (currentFill !== undefined) {
          try { (currentFill.series as AttachableLineSeries).detachPrimitive?.(currentFill.primitive) } catch { /* chart may be gone */ }
        }
        const primitive = new KlineBandFillPrimitive()
        upperSeries.attachPrimitive(primitive)
        bollFillRef.current = { primitive, series: upperSeries }
      }
      bollFillRef.current?.primitive.setData(
        upperLine.points, lowerLine.points, upperLine.bandFillColor || indicatorLineColor(upperLine, palette)
      )
    } else if (currentFill !== undefined) {
      bollFillRef.current = undefined
      try { (currentFill.series as AttachableLineSeries).detachPrimitive?.(currentFill.primitive) } catch { /* chart may be gone */ }
    }
  }, [props.mainLines, formingTime, props.symbol, props.interval, props.language, props.timeZone])

  useEffect(() => {
    const manager = props.managerRef.current
    if (manager === undefined) return
    const canonical = JSON.stringify(pluginDrawingsOf(props.drawings))
    if (canonical === lastPluginJsonRef.current) return
    suppressRef.current = true
    try {
      manager.importJSON(canonical)
      lastPluginJsonRef.current = canonical
      if (props.drawingStyles !== undefined) {
        for (const drawing of manager.drawings()) {
          const patch = props.drawingStyles[drawing.kind]
          if (patch === undefined) continue
          manager.update({ ...drawing, style: { ...drawing.style, ...patch } })
        }
      }
    } finally {
      suppressRef.current = false
    }
  }, [props.drawings, props.drawingStyles, props.managerRef, props.symbol, props.interval, props.language, props.timeZone])

  useEffect(() => {
    const manager = props.managerRef.current
    if (manager === undefined) return
    const pluginTool = (props.tool === null ? null : pluginKindOf(props.tool) ?? null) as DrawingKind | null
    if (manager.tool() !== pluginTool) manager.setTool(pluginTool)
  }, [props.tool, props.managerRef, props.symbol, props.interval, props.language, props.timeZone])

  const pct = previousBar !== undefined && previousBar.close !== 0 && lastBar !== undefined
    ? ((lastBar.close - previousBar.close) / previousBar.close) * 100
    : undefined
  const symbolLabel = props.resolveText(props.symbol === 'BTCUSDT' ? 'symbolBtc' : 'symbolEth')
  const readoutIndex = hoverTime === undefined
    ? -1
    : props.chartBars.findIndex(bar => timeOf(bar.openMs) === hoverTime)
  const readoutBar = readoutIndex >= 0 ? props.chartBars[readoutIndex] : lastBar
  const readoutPrevious = readoutIndex > 0 ? props.chartBars[readoutIndex - 1] : previousBar
  const readoutPct = readoutBar !== undefined && readoutPrevious !== undefined &&
    readoutPrevious.close !== 0
    ? ((readoutBar.close - readoutPrevious.close) / readoutPrevious.close) * 100
    : undefined
  const formatReadoutVolume = (value: number): string => {
    try {
      return new Intl.NumberFormat(props.language === 'zh-CN' ? 'zh-CN' : 'en-US', {
        notation: 'compact', maximumFractionDigits: 2
      }).format(value)
    } catch {
      return String(value)
    }
  }

  return (
    <section className="mi-kline__card mi-kline__card--price">
      <header className="mi-kline__card-head">
        <div className="mi-kline__card-title">
          {props.resolveText('cardPrice')}
          <span className="mi-kline__card-sub">{symbolLabel} · {props.interval}</span>
        </div>
        {lastBar === undefined ? null : (
          <span className="mi-kline__last-price" data-direction={pct === undefined ? 0 : pct >= 0 ? 1 : -1}>
            {formatKlinePrice(lastBar.close, props.language)}
            {pct === undefined ? '' : ` ${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`}
          </span>
        )}
        {formingBar?.forming === true
          ? <StatusPill tone="info" labelKey="kline.statusLive" resolveText={props.resolveText} />
          : null}
        <IndicatorLegend
          lines={props.mainLines}
          time={hoverTime}
          resolveText={props.resolveText}
          language={props.language}
        />
      </header>
      {readoutBar === undefined ? null : (
        <div className="mi-kline__readout" data-test="kline-readout">
          <span>{formatKlineTime(readoutBar.openMs, props.timeZone, props.language)}</span>
          <span>{props.resolveText('readoutOpen')} {formatKlinePrice(readoutBar.open, props.language)}</span>
          <span>{props.resolveText('readoutHigh')} {formatKlinePrice(readoutBar.high, props.language)}</span>
          <span>{props.resolveText('readoutLow')} {formatKlinePrice(readoutBar.low, props.language)}</span>
          <span>{props.resolveText('readoutClose')} {formatKlinePrice(readoutBar.close, props.language)}</span>
          <span>{props.resolveText('readoutChange')} {readoutPct === undefined ? props.resolveText('noData') : `${readoutPct >= 0 ? '+' : ''}${readoutPct.toFixed(2)}%`}</span>
          <span>{props.resolveText('readoutVolume')} {formatReadoutVolume(readoutBar.volume)}</span>
        </div>
      )}
      <div className="mi-kline__canvas-wrap mi-kline__canvas-wrap--price">
        <div ref={containerRef} className="mi-kline__canvas" data-test="kline-price-canvas" />
      </div>
    </section>
  )
}
