import type { ReactElement } from 'react'

import type { RoosterChartPoint } from '../../shared/rooster/roosterAnalysis'
import '../intelligence/chartPalette.css'

export type RoosterTone = 'up' | 'down' | 'neutral'

const SPARK_W = 240
const SPARK_H = 44
const SPARK_TOP = 4
const SPARK_SPAN = 36
const CHART_W = 560
const CHART_H = 160
const TAG_COLLISION_VB = (22 / 104) * CHART_H

function scaleSparkPoints(points: readonly RoosterChartPoint[]): string {
  const values = points.map((point) => point.value)
  const lo = Math.min(...values)
  const hi = Math.max(...values)
  const range = hi - lo || 1
  const step = points.length > 1 ? SPARK_W / (points.length - 1) : SPARK_W
  return points
    .map((point, index) => `${(index * step).toFixed(1)},${(SPARK_TOP + ((point.value - lo) / range) * SPARK_SPAN).toFixed(1)}`)
    .join(' ')
}

/** 一条真实冻结序列的小图；只画点，不标中间数值、不画坐标刻度。 */
export function RoosterSparkline({ points, tone }: Readonly<{ points: readonly RoosterChartPoint[]; tone: RoosterTone }>): ReactElement | null {
  if (points.length < 2) return null
  const stroke = tone === 'up'
    ? 'var(--mi-dashboard-chart-bull)'
    : tone === 'down' ? 'var(--mi-dashboard-chart-bear)' : 'var(--mi-dashboard-chart-cyan)'
  return (
    <svg className="rooster-spark" viewBox={`0 0 ${SPARK_W} ${SPARK_H}`} preserveAspectRatio="none" aria-hidden="true">
      <polyline fill="none" stroke={stroke} strokeWidth="1.6" vectorEffect="non-scaling-stroke" points={scaleSparkPoints(points)} />
    </svg>
  )
}

/** 价格图：真实收盘序列 + 已经发生的上方/下方关键位（虚线）。DOM/类按用户设计稿 chartCard。 */
export function RoosterPriceLine({ points, upper, lower, instrument, ariaLabel, upperLabel, lowerLabel }: Readonly<{
  points: readonly RoosterChartPoint[]
  upper: number | null
  lower: number | null
  instrument: 'btc' | 'eth'
  ariaLabel: string
  upperLabel?: string | null
  lowerLabel?: string | null
}>): ReactElement {
  if (points.length < 2) return <div className="chart-empty" aria-hidden="true" />
  const values = points.map((point) => point.value)
  const extras = [upper, lower].filter((value): value is number => value !== null && Number.isFinite(value))
  const lo = Math.min(...values, ...extras)
  const hi = Math.max(...values, ...extras)
  const range = hi - lo || 1
  const top = 16
  const span = 128
  const yOf = (value: number): number => top + ((hi - value) / range) * span
  const xOf = (index: number): number => 16 + (index / (points.length - 1)) * (CHART_W - 32)
  const path = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${xOf(index).toFixed(1)},${yOf(point.value).toFixed(1)}`).join(' ')
  const yUpper = upper === null ? null : yOf(upper)
  const yLower = lower === null ? null : yOf(lower)
  const lowerOnLeft = yUpper !== null && yLower !== null && Math.abs(yUpper - yLower) < TAG_COLLISION_VB
  const tagTop = (y: number): string => `${Math.min(90, Math.max(10, (y / CHART_H) * 100)).toFixed(2)}%`
  return (
    <div className="chart-plot">
      <svg className="chart" data-instrument={instrument} viewBox={`0 0 ${CHART_W} ${CHART_H}`} preserveAspectRatio="none" role="img" aria-label={ariaLabel}>
        {upper === null ? null : <line className="lv-upper" vectorEffect="non-scaling-stroke" x1="16" y1={yOf(upper).toFixed(1)} x2={CHART_W - 16} y2={yOf(upper).toFixed(1)} />}
        {lower === null ? null : <line className="lv-lower" vectorEffect="non-scaling-stroke" x1="16" y1={yOf(lower).toFixed(1)} x2={CHART_W - 16} y2={yOf(lower).toFixed(1)} />}
        <path className="price" vectorEffect="non-scaling-stroke" d={path} />
      </svg>
      {yUpper === null || upperLabel === undefined || upperLabel === null ? null : (
        <span className="chart-tag chart-tag--upper" style={{ top: tagTop(yUpper) }}>{upperLabel}</span>
      )}
      {yLower === null || lowerLabel === undefined || lowerLabel === null ? null : (
        <span className={`chart-tag chart-tag--lower${lowerOnLeft ? ' chart-tag--left' : ''}`} style={{ top: tagTop(yLower) }}>{lowerLabel}</span>
      )}
    </div>
  )
}
