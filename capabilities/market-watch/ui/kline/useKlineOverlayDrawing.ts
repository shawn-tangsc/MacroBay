import { useEffect } from 'react'
import {
  LineStyle,
  createSeriesMarkers,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type Time
} from 'lightweight-charts'

import type { MarketKlineInterval, MarketKlineSymbol } from '../../kline/klineContracts'
import { readKlineChartPalette } from './klineChartTheme'
import { formatKlinePrice, type KlineChartBar, type KlineLanguage } from './klineModel'
import {
  overlayPriceLineOf,
  type KlineOverlayLineStyle,
  type KlineOverlays,
  type KlineOverlayPriceLine
} from './klineOverlays'
import { KlineOverlayBandPrimitive } from './klineOverlayBandPrimitive'
import { timeOf, type ResolveText } from './klinePaneSupport'

/**
 * 主图上的「调用方叠加层」绘制（交易厅规则区间）：区间面积带、失效线、入场 / 止盈价线、事件 markers。
 * 从 `KlinePricePane.tsx` 等价抽出（该文件超 500 行体积门禁）；清旧再画新、配色与依赖同原实现，
 * 不碰 K 线蜡烛与指标 series。图表的建立 / 销毁仍归 PricePane 的挂载 effect。
 */
type KlineMutableRef<T> = { current: T }

export type KlineOverlayDrawingProps = Readonly<{
  containerRef: KlineMutableRef<HTMLDivElement | null>
  candleRef: KlineMutableRef<ISeriesApi<'Candlestick'> | undefined>
  overlayLinesRef: KlineMutableRef<IPriceLine[]>
  markersRef: KlineMutableRef<ISeriesMarkersPluginApi<Time> | undefined>
  bandPrimitiveRef: KlineMutableRef<Readonly<{ primitive: KlineOverlayBandPrimitive; series: ISeriesApi<'Candlestick'> }> | undefined>
  overlays?: KlineOverlays
  chartBars: readonly KlineChartBar[]
  language: KlineLanguage
  timeZone: string
  symbol: MarketKlineSymbol
  interval: MarketKlineInterval
  resolveText: ResolveText
}>

export function useKlineOverlayDrawing(props: KlineOverlayDrawingProps): void {
  const { containerRef, candleRef, overlayLinesRef, markersRef, bandPrimitiveRef } = props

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
}
