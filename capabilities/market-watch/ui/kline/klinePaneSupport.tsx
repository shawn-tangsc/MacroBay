import type { IChartApi, UTCTimestamp, HistogramData, LineData, WhitespaceData } from 'lightweight-charts'
import { ColorType } from 'lightweight-charts'
import type { Drawing } from 'lightweight-charts-drawing'

import type { KlineChartPalette } from './klineChartTheme'
import { lastIndicatorValue, type KlineIndicatorLine } from './klineIndicators'
import {
  formatKlinePrice,
  type KlineLanguage,
  type KlinePluginDrawing
} from './klineModel'

export type ResolveText = (key: string, params?: Readonly<Record<string, string | number>>) => string
export type RegisterChart = (key: string, chart: IChartApi) => void
export type UnregisterChart = (key: string) => void

export const pluginDrawingOf = (drawing: Drawing): KlinePluginDrawing => ({
  id: drawing.id,
  kind: drawing.kind,
  points: drawing.points.map(point => ({ time: point.time, price: point.price }))
})



export const timeOf = (ms: number): UTCTimestamp => Math.floor(ms / 1000) as UTCTimestamp

export function indicatorLineColor(line: KlineIndicatorLine, palette: KlineChartPalette): string {
  return line.color || palette.indicator[line.colorIndex - 1] || palette.text
}

export function chartOptions(palette: KlineChartPalette, showTimeAxis: boolean) {
  return {
    autoSize: true,
    layout: {
      background: { type: ColorType.Solid, color: palette.surface || 'transparent' },
      textColor: palette.text,
      fontFamily: palette.fontFamily,
      fontSize: palette.metaSize
    },
    grid: { vertLines: { color: palette.grid }, horzLines: { color: palette.grid } },
    rightPriceScale: { borderColor: palette.grid, minimumWidth: 64 },
    timeScale: { borderColor: palette.grid, visible: showTimeAxis, timeVisible: true, secondsVisible: false },
    crosshair: { vertLine: { color: palette.muted }, horzLine: { color: palette.muted } }
  }
}

export function lineDataOf(
  points: readonly Readonly<{ time: number; value: number | null }>[],
  formingTime: number | undefined
): (LineData<UTCTimestamp> | WhitespaceData<UTCTimestamp>)[] {
  const data: (LineData<UTCTimestamp> | WhitespaceData<UTCTimestamp>)[] = points.map(point =>
    point.value === null
      ? { time: point.time as UTCTimestamp }
      : { time: point.time as UTCTimestamp, value: point.value })
  if (formingTime !== undefined) data.push({ time: formingTime as UTCTimestamp })
  return data
}

export function histogramDataOf(
  points: readonly Readonly<{ time: number; value: number | null }>[],
  formingTime: number | undefined,
  palette: KlineChartPalette,
  colorOverride?: string
): (HistogramData<UTCTimestamp> | WhitespaceData<UTCTimestamp>)[] {
  const data: (HistogramData<UTCTimestamp> | WhitespaceData<UTCTimestamp>)[] = points.map(point =>
    point.value === null
      ? { time: point.time as UTCTimestamp }
      : {
        time: point.time as UTCTimestamp,
        value: point.value,
        color: colorOverride || (point.value >= 0 ? palette.up : palette.down)
      })
  if (formingTime !== undefined) data.push({ time: formingTime as UTCTimestamp })
  return data
}

export function IndicatorLegend(props: Readonly<{
  lines: readonly KlineIndicatorLine[]
  resolveText: ResolveText
  language: KlineLanguage
}>): React.ReactElement {
  return (
    <div className="mi-kline__legend">
      {props.lines.map(line => {
        const value = lastIndicatorValue(line)
        return (
          <span key={line.key} className="mi-kline__legend-item">
            <i className="mi-kline__swatch" data-ind={line.colorIndex} aria-hidden="true" />
            <span className="mi-kline__legend-name">{props.resolveText(line.labelKey, line.labelParams)}</span>
            <span className="mi-kline__legend-value">
              {value === null ? props.resolveText('noData') : formatKlinePrice(value, props.language)}
            </span>
          </span>
        )
      })}
    </div>
  )
}
