import { useRef } from 'react'

import { useDerivativesText } from '../../../i18n'
import type { LongShortRatioPoint } from '../../../contracts/longShortRatio'
import type { useDashboardRatio } from '../../read/useDashboardRatio'
import { useDetailTimeFormats, useHostBox } from './DogDetailChartUtil'
import { DogDetailSlot, slotKindOf } from './DogDetailSlot'

const RATIO_FALLBACK = Object.freeze({ w: 640, h: 230 })
const MONO = 'var(--zd-mono)'
const svgText = (size: string, fill: string, weight = 'var(--zd-fw-400)'): React.CSSProperties => ({
  fontFamily: MONO, fontSize: size, fontWeight: weight, fill
})

const SERIES = [
  { id: 'topPositions', color: 'var(--zd-ratio-w)', dash: undefined, width: 1.8 },
  { id: 'topAccounts', color: 'var(--zd-ratio-y)', dash: '5 3', width: 1.8 },
  { id: 'allAccounts', color: 'var(--zd-ratio-b)', dash: '5 3', width: 1.8 }
] as const

function pathOf(points: readonly LongShortRatioPoint[], x: (t: number) => number, y: (v: number) => number, barMs: number): string {
  let path = ''
  let lastT: number | undefined
  points.forEach((point, index) => {
    const t = Date.parse(point.observedAt)
    if (!Number.isFinite(t)) return
    const gap = lastT !== undefined && t - lastT > barMs * 2
    path += `${index === 0 || gap ? 'M' : 'L'}${x(t).toFixed(1)} ${y(point.ratio).toFixed(1)}`
    lastT = t
  })
  return path
}

/** 多空比三条线：大户持仓比（白实线）、大户账户比（黄虚线）、全市场账户比（蓝虚线）。 */
export function DogDetailRatioChart({ ratio }: Readonly<{ ratio: ReturnType<typeof useDashboardRatio> }>): React.JSX.Element {
  const { resolve } = useDerivativesText()
  const { short, zoneLabel } = useDetailTimeFormats()
  const hostRef = useRef<HTMLDivElement | null>(null)
  const box = useHostBox(hostRef, RATIO_FALLBACK)
  const state = ratio.state
  const kind = slotKindOf(state.state)
  if (kind !== undefined) {
    return (
      <div className="chart" id="lsrChart" ref={hostRef}>
        <div className="zd-slot-state"><DogDetailSlot kind={kind} onRetry={ratio.reload} /></div>
      </div>
    )
  }
  if (state.state !== 'available') return <div className="chart" id="lsrChart" ref={hostRef} />
  const result = state.result
  const allPoints = SERIES.flatMap((series) => result.points[series.id])
  if (allPoints.length === 0) {
    return <div className="chart" id="lsrChart" ref={hostRef}><div className="zd-slot-state"><DogDetailSlot kind="empty" /></div></div>
  }
  const times = allPoints.map((point) => Date.parse(point.observedAt)).filter((t) => Number.isFinite(t))
  const t0 = Math.min(...times)
  const t1 = Math.max(...times)
  const ratios = allPoints.map((point) => point.ratio).filter((v) => Number.isFinite(v))
  let min = Math.min(1, ...ratios)
  let max = Math.max(1, ...ratios)
  if (max - min < 0.2) { max += 0.1; min -= 0.1 }
  const { w: W, h: H } = box
  const left = 46
  const right = W - 14
  const top = 12
  const bottom = H - 40
  const x = (t: number): number => t1 === t0 ? (left + right) / 2 : left + ((t - t0) / (t1 - t0)) * (right - left)
  const y = (v: number): number => top + (1 - (v - min) / (max - min)) * (bottom - top)
  const grid = [...new Set([max, (max + min) / 2, 1, min].map((value) => Math.round(value * 1e6) / 1e6))].sort((left, right) => right - left)
  const isOne = (value: number): boolean => Math.abs(value - 1) < 1e-6
  const timeTicks = [0, 0.25, 0.5, 0.75, 1].map((fraction) => t0 + (t1 - t0) * fraction)
  return (
    <div className="chart" id="lsrChart" ref={hostRef}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={resolve('positioning.ratioChartAria')}>
        {grid.map((value, index) => (
          <g key={`g-${index}`}>
            <line x1={left} y1={y(value)} x2={right} y2={y(value)}
              {...(isOne(value) ? { strokeDasharray: '3 4', style: { stroke: 'var(--zd-baseline)' } } : { style: { stroke: 'var(--zd-grid)' } })} />
            <text x={left - 8} y={y(value) + 4} textAnchor="end" style={svgText('var(--zd-fs-11)', 'var(--zd-muted)')}>
              {isOne(value) ? '1.0' : value.toFixed(2)}
            </text>
          </g>
        ))}
        {SERIES.map((series) => (
          <path key={series.id} d={pathOf(result.points[series.id], x, y, result.barMs)} fill="none"
            {...(series.dash === undefined ? {} : { strokeDasharray: series.dash })}
            style={{ stroke: series.color, strokeWidth: series.width, strokeLinejoin: 'round' }} />
        ))}
        {timeTicks.map((time, index) => (
          <text key={`t-${index}`} x={x(time)} y={bottom + 22} textAnchor={index === 0 ? 'start' : index === timeTicks.length - 1 ? 'end' : 'middle'}
            style={svgText('var(--zd-fs-10)', 'var(--zd-muted)')}>
            {short(new Date(time).toISOString())}
          </text>
        ))}
        <text x={4} y={bottom + 36} style={svgText('var(--zd-fs-10)', 'var(--zd-muted)')}>{zoneLabel}</text>
      </svg>
    </div>
  )
}
