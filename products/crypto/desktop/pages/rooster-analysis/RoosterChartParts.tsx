import type { ReactElement } from 'react'

import type { RoosterChartPoint } from '../../shared/rooster/roosterAnalysis'

export type RoosterTone = 'up' | 'down' | 'neutral'

const W = 240
const H = 44
const TOP = 4
const SPAN = 36

function scalePoints(points: readonly RoosterChartPoint[]): string {
  const values = points.map((point) => point.value)
  const lo = Math.min(...values)
  const hi = Math.max(...values)
  const range = hi - lo || 1
  const step = points.length > 1 ? W / (points.length - 1) : W
  return points
    .map((point, index) => `${(index * step).toFixed(1)},${(TOP + ((point.value - lo) / range) * SPAN).toFixed(1)}`)
    .join(' ')
}

/** 一条真实冻结序列的小图；只画点，不标中间数值、不画坐标刻度。 */
export function RoosterSparkline({ points, tone }: Readonly<{ points: readonly RoosterChartPoint[]; tone: RoosterTone }>): ReactElement | null {
  if (points.length < 2) return null
  const stroke = tone === 'up' ? 'var(--pnl-gain)' : tone === 'down' ? 'var(--pnl-loss)' : 'var(--accent)'
  return (
    <svg className="rooster-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <polyline fill="none" stroke={stroke} strokeWidth="1.6" vectorEffect="non-scaling-stroke" points={scalePoints(points)} />
    </svg>
  )
}

/** 价格图：真实收盘序列 + 已经发生的上方/下方关键位（虚线）。 */
export function RoosterPriceLine({ points, upper, lower }: Readonly<{
  points: readonly RoosterChartPoint[]
  upper: number | null
  lower: number | null
}>): ReactElement {
  if (points.length < 2) return <div className="rooster-chart-empty" aria-hidden="true" />
  const values = points.map((point) => point.value)
  const extras = [upper, lower].filter((value): value is number => value !== null && Number.isFinite(value))
  const lo = Math.min(...values, ...extras)
  const hi = Math.max(...values, ...extras)
  const range = hi - lo || 1
  const yOf = (value: number): number => TOP + ((hi - value) / range) * SPAN
  const step = W / (points.length - 1)
  const polyline = points.map((point, index) => `${(index * step).toFixed(1)},${yOf(point.value).toFixed(1)}`).join(' ')
  return (
    <svg className="rooster-price-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-hidden="true">
      {upper === null ? null : (
        <line x1="0" y1={yOf(upper).toFixed(1)} x2={W} y2={yOf(upper).toFixed(1)} stroke="var(--pnl-loss)" strokeDasharray="4 4" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      )}
      {lower === null ? null : (
        <line x1="0" y1={yOf(lower).toFixed(1)} x2={W} y2={yOf(lower).toFixed(1)} stroke="var(--pnl-gain)" strokeDasharray="4 4" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      )}
      <polyline fill="none" stroke="var(--accent)" strokeWidth="1.8" vectorEffect="non-scaling-stroke" points={polyline} />
    </svg>
  )
}
