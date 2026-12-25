import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import {
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp
} from 'lightweight-charts'
import { DrawingManager, setNumberFormat, type Drawing } from 'lightweight-charts-drawing'

import type { KlineBar, MarketKlineInterval, MarketKlineSymbol, UserDrawing, UserDrawingKind } from '../../kline/klineContracts'
import { readKlineChartPalette, klineNumberFormat } from './klineChartTheme'
import {
  pluginDrawingsOf,
  pluginKindOf,
  userDrawingsFromPlugin,
  userKindOf,
  type KlineLanguage,
  type KlinePluginDrawing
} from './klineModel'

export type MarketKlineChartHandle = Readonly<{
  deleteSelected: () => void
}>

type Props = Readonly<{
  bars: readonly KlineBar[]
  symbol: MarketKlineSymbol
  interval: MarketKlineInterval
  language: KlineLanguage
  timeZone: string
  drawings: readonly UserDrawing[]
  tool: UserDrawingKind | null
  onToolChange: (tool: UserDrawingKind | null) => void
  onDrawingsChange: (next: readonly UserDrawing[]) => void
  onSelectionChange?: (count: number) => void
}>

const pluginDrawingOf = (drawing: Drawing): KlinePluginDrawing => ({
  id: drawing.id,
  kind: drawing.kind,
  points: drawing.points.map(point => ({ time: point.time, price: point.price }))
})

/**
 * lightweight-charts + lightweight-charts-drawing 的唯一适配层。
 * 图库只当渲染器：数据来自本地读口，画线经本层转换成「品种 + 锚点(时间, 价格)」模型；
 * 用户线与 AI 线不在此混合——本层只读/写用户画线，AI 线由外壳另行只读渲染。
 */
export const MarketKlineChart = forwardRef<MarketKlineChartHandle, Props>(function MarketKlineChart(props, ref) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const chartRef = useRef<IChartApi | undefined>(undefined)
  const candleRef = useRef<ISeriesApi<'Candlestick'> | undefined>(undefined)
  const volumeRef = useRef<ISeriesApi<'Histogram'> | undefined>(undefined)
  const managerRef = useRef<DrawingManager | undefined>(undefined)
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

  useImperativeHandle(ref, () => ({
    deleteSelected: () => {
      const manager = managerRef.current
      if (manager === undefined) return
      for (const id of manager.selection()) manager.remove(id)
    }
  }), [])

  // 图与画线管理器按「品种 / 周期 / 语言 / 时区」重建：这些变了，坐标与标签的上下文也变了。
  useEffect(() => {
    const container = containerRef.current
    if (container === null) return
    const palette = readKlineChartPalette(container)
    if (palette.surface === '' && palette.text === '') return
    const chart = createChart(container, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: palette.surface || 'transparent' },
        textColor: palette.text,
        fontFamily: palette.fontFamily,
        fontSize: palette.metaSize
      },
      grid: {
        vertLines: { color: palette.grid },
        horzLines: { color: palette.grid }
      },
      rightPriceScale: { borderColor: palette.grid },
      timeScale: { borderColor: palette.grid, timeVisible: true, secondsVisible: false },
      crosshair: { vertLine: { color: palette.muted }, horzLine: { color: palette.muted } }
    })
    const candles = chart.addSeries(CandlestickSeries, {
      upColor: palette.up, downColor: palette.down,
      borderVisible: false, wickUpColor: palette.up, wickDownColor: palette.down
    })
    const volume = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' }, priceScaleId: '', lastValueVisible: false
    })
    volume.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } })
    setNumberFormat(klineNumberFormat(props.language))
    const manager = new DrawingManager(chart, candles, {
      keyboard: true,
      magnet: 'weak',
      timeInfo: () => ({ timeZone: props.timeZone, intraday: props.interval !== '1d' })
    })
    chartRef.current = chart
    candleRef.current = candles
    volumeRef.current = volume
    managerRef.current = manager
    lastPluginJsonRef.current = '[]'

    const offChange = manager.on('change', () => {
      if (suppressRef.current) return
      const pluginList = manager.drawings().map(pluginDrawingOf)
      const previous = new Map(drawingsRef.current.map(drawing => [drawing.id, drawing]))
      const next = userDrawingsFromPlugin(pluginList, props.symbol, previous, Date.now())
      lastPluginJsonRef.current = JSON.stringify(pluginDrawingsOf(next))
      onDrawingsChangeRef.current(next)
    })
    const offSelection = manager.on('selection', ids => onSelectionChangeRef.current?.(ids.length))
    const offTool = manager.on('tool', kind => {
      onToolChangeRef.current(kind === null ? null : userKindOf(kind) ?? null)
    })
    return () => {
      offChange()
      offSelection()
      offTool()
      manager.destroy()
      chart.remove()
      chartRef.current = undefined
      candleRef.current = undefined
      volumeRef.current = undefined
      managerRef.current = undefined
    }
  }, [props.symbol, props.interval, props.language, props.timeZone])

  // 已收盘 K 线数据：时间统一成 UTC 秒（坐标轴的显示时区由壳的时区设置决定展示位置）。
  useEffect(() => {
    const candles = candleRef.current
    const volume = volumeRef.current
    const chart = chartRef.current
    if (candles === undefined || volume === undefined || chart === undefined) return
    const palette = readKlineChartPalette(containerRef.current)
    const sorted = [...props.bars].sort((left, right) => left.openMs - right.openMs)
    candles.setData(sorted.map(bar => ({
      time: Math.floor(bar.openMs / 1000) as UTCTimestamp,
      open: bar.open, high: bar.high, low: bar.low, close: bar.close
    })))
    volume.setData(sorted.map(bar => ({
      time: Math.floor(bar.openMs / 1000) as UTCTimestamp,
      value: bar.volume,
      color: bar.close >= bar.open ? palette.up : palette.down
    })))
    chart.timeScale().fitContent()
  }, [props.bars])

  // 画线：把用户线投影到插件；插件里的变更由 change 事件回传，不在这里重复导入。
  useEffect(() => {
    const manager = managerRef.current
    if (manager === undefined) return
    const canonical = JSON.stringify(pluginDrawingsOf(props.drawings))
    if (canonical === lastPluginJsonRef.current) return
    suppressRef.current = true
    try {
      manager.importJSON(canonical)
      lastPluginJsonRef.current = canonical
    } finally {
      suppressRef.current = false
    }
  }, [props.drawings])

  // 工具状态由外层工具栏拥有，插件（Esc、放完回光标）也会回调外层。
  useEffect(() => {
    const manager = managerRef.current
    if (manager === undefined) return
    const pluginTool = props.tool === null ? null : pluginKindOf(props.tool)
    if (manager.tool() !== pluginTool) manager.setTool(pluginTool)
  }, [props.tool])

  return <div ref={containerRef} className="mi-kline__canvas" data-test="kline-chart-canvas" />
})
