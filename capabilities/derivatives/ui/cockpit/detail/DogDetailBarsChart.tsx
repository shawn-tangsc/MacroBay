import { useRef } from 'react'

import { useDerivativesText } from '../../../i18n'
import { formatUsd } from './dogDetailModel'
import { dogDetailNiceCeil } from './dogDetailModel'
import { useDetailTimeFormats, useHostBox } from './DogDetailChartUtil'
import { DogDetailSlot } from './DogDetailSlot'
import { useDogDetail } from './DogDetailContext'
import type { CockpitExtraProps } from '../cockpitExtraData'

const BARS_FALLBACK = Object.freeze({ w: 320, h: 210 })
const MONO = 'var(--zd-mono)'
const svgText = (size: string, fill: string, weight = 'var(--zd-fw-400)'): React.CSSProperties => ({
  fontFamily: MONO, fontSize: size, fontWeight: weight, fill
})

/** 爆仓历史柱：多单在下（绿）、空单在上（红），同一条美元轴上比；零线居中。 */
export function DogDetailBarsChart({ extras }: Readonly<{ extras: CockpitExtraProps }>): React.JSX.Element {
  const { resolve } = useDerivativesText()
  const { reloadExtras, extrasLoading } = useDogDetail()
  const { short } = useDetailTimeFormats()
  const hostRef = useRef<HTMLDivElement | null>(null)
  const box = useHostBox(hostRef, BARS_FALLBACK)
  const state = extras.liquidationBars
  if (extrasLoading) {
    return (
      <div className="chart" id="histBars" ref={hostRef}>
        <div className="zd-slot-state"><DogDetailSlot kind="loading" /></div>
      </div>
    )
  }
  if (state.state !== 'available') {
    return (
      <div className="chart" id="histBars" ref={hostRef}>
        <div className="zd-slot-state">
          {/* state-ternary: reviewed — 这里只按读口状态选平台空态/错误形态，柱图内容由数据长度渲染，不用状态位藏内容。 */}
          <DogDetailSlot kind={state.state === 'empty' ? 'empty' : 'error'} onRetry={reloadExtras} />
        </div>
      </div>
    )
  }
  if (state.value.length === 0) {
    return (
      <div className="chart" id="histBars" ref={hostRef}>
        <div className="zd-slot-state"><DogDetailSlot kind="empty" /></div>
      </div>
    )
  }
  const rows = [...state.value].sort((left, right) => Date.parse(left.bucketAt) - Date.parse(right.bucketAt))
  const peak = Math.max(...rows.map((row) => Math.max(row.longUsd, row.shortUsd)), 1)
  const step = dogDetailNiceCeil(peak / 2)
  const axisMax = step * 2
  const { w: W, h: H } = box
  const left = 62
  const right = W - 10
  const top = 12
  const bottom = H - 28
  const mid = (top + bottom) / 2
  const half = (bottom - top) / 2
  const scale = (value: number): number => (value / axisMax) * half
  const slot = (right - left) / rows.length
  const barWidth = Math.max(1.5, slot * 0.64)
  const ticks = [-2, -1, 0, 1, 2].map((factor) => factor * step)
  const tickLabel = (value: number): string => value === 0 ? '$0' : value < 0 ? `−${formatUsd(Math.abs(value))}` : formatUsd(value)
  const middleIndex = Math.floor((rows.length - 1) / 2)
  const xTicks = rows.length === 1
    ? [{ index: 0, anchor: 'middle' as const }]
    : [
        { index: 0, anchor: 'start' as const },
        ...middleIndex > 0 && middleIndex < rows.length - 1 ? [{ index: middleIndex, anchor: 'middle' as const }] : [],
        { index: rows.length - 1, anchor: 'end' as const }
      ]
  return (
    <div className="chart" id="histBars" ref={hostRef}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={resolve('dogDetail.chartBarsAria')}>
        {ticks.map((value) => {
          const y = mid - scale(value)
          return (
            <g key={`y-${value}`}>
              <line x1={left} y1={y} x2={right} y2={y} style={{ stroke: value === 0 ? 'var(--zd-baseline)' : 'var(--zd-grid)' }} />
              <text x={left - 6} y={y + 4} textAnchor="end" style={svgText('var(--zd-fs-10)', 'var(--zd-muted)')}>
                {tickLabel(value)}
              </text>
            </g>
          )
        })}
        {rows.map((row, index) => {
          const x = left + index * slot + slot * 0.18
          const shortHeight = Math.max(1.5, scale(row.shortUsd))
          const longHeight = Math.max(1.5, scale(row.longUsd))
          return (
            <g key={row.bucketAt}>
              <rect x={x.toFixed(1)} y={(mid - shortHeight).toFixed(1)} width={barWidth.toFixed(1)} height={shortHeight.toFixed(1)} rx={1}
                style={{ fill: 'var(--zd-bear)', opacity: 0.9 }} />
              <rect x={x.toFixed(1)} y={mid.toFixed(1)} width={barWidth.toFixed(1)} height={longHeight.toFixed(1)} rx={1}
                style={{ fill: 'var(--zd-bull)', opacity: 0.9 }} />
            </g>
          )
        })}
        {xTicks.map((tick) => (
          <text key={`x-${tick.index}`} x={left + tick.index * slot + slot / 2} y={bottom + 20} textAnchor={tick.anchor}
            style={svgText('var(--zd-fs-10)', 'var(--zd-muted)')}>
            {short(rows[tick.index]!.bucketAt)}
          </text>
        ))}
      </svg>
    </div>
  )
}
