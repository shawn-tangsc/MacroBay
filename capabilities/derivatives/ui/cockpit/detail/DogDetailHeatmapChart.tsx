import { useRef } from 'react'

import { useDerivativesText } from '../../../i18n'
import { formatPrice, dogDetailHeatThresholds } from './dogDetailModel'
import { useDetailTimeFormats, useHostBox } from './DogDetailChartUtil'
import { DogDetailSlot } from './DogDetailSlot'
import { useDogDetail } from './DogDetailContext'
import type { CockpitExtraProps } from '../cockpitExtraData'

const HEAT_FALLBACK = Object.freeze({ w: 640, h: 250 })
const MONO = 'var(--zd-mono)'
const svgText = (size: string, fill: string, weight = 'var(--zd-fw-400)'): React.CSSProperties => ({
  fontFamily: MONO, fontSize: size, fontWeight: weight, fill
})
const PALETTE = ['var(--zd-heat-0)', 'var(--zd-heat-1)', 'var(--zd-heat-2)', 'var(--zd-heat-3)', 'var(--zd-heat-4)'] as const

/** 清算热力图：价位档 × 小时的估算待清算金额；空格不上色，现价线来自实时行情。 */
export function DogDetailHeatmapChart({ extras, quote }: Readonly<{
  extras: CockpitExtraProps
  quote: Readonly<{ price: number }> | undefined
}>): React.JSX.Element {
  const { resolve } = useDerivativesText()
  const { reloadExtras, extrasLoading } = useDogDetail()
  const { short } = useDetailTimeFormats()
  const hostRef = useRef<HTMLDivElement | null>(null)
  const box = useHostBox(hostRef, HEAT_FALLBACK)
  const state = extras.liquidationHeatmap
  if (extrasLoading) {
    return (
      <div className="chart" id="heatMap" ref={hostRef}>
        <div className="zd-slot-state"><DogDetailSlot kind="loading" /></div>
      </div>
    )
  }
  if (state === undefined || state.state === 'unavailable' || state.state === 'not-configured') {
    return (
      <div className="chart" id="heatMap" ref={hostRef}>
        <div className="zd-slot-state"><DogDetailSlot kind="error" onRetry={reloadExtras} /></div>
      </div>
    )
  }
  if (state.state === 'empty') {
    return <div className="chart" id="heatMap" ref={hostRef}><div className="zd-slot-state"><DogDetailSlot kind="empty" /></div></div>
  }
  const { priceBands, bucketAt, cells } = state.value
  const rows = priceBands.length
  const cols = bucketAt.length
  if (rows === 0 || cols === 0) {
    return <div className="chart" id="heatMap" ref={hostRef}><div className="zd-slot-state"><DogDetailSlot kind="empty" /></div></div>
  }
  const { low, high } = dogDetailHeatThresholds(cells)
  const levelOf = (amount: number): 1 | 2 | 3 | 4 => amount <= 0 ? 1 : amount <= low ? 1 : amount <= high ? 3 : 4
  const { w: W, h: H } = box
  const left = 64
  const right = W - 14
  const top = 12
  const bottom = H - 36
  const cellW = (right - left) / cols
  const cellH = (bottom - top) / rows
  const rowY = (rowIndex: number): number => top + (rows - 1 - rowIndex) * cellH
  const price = quote?.price
  const priceRow = price === undefined || !Number.isFinite(price) || price <= 0
    ? -1
    : priceBands.findIndex((band) => price >= band.lowPrice && price <= band.highPrice)
  const tickRows = rows <= 5 ? Array.from({ length: rows }, (_, i) => i)
    : [0, Math.round((rows - 1) * 0.25), Math.round((rows - 1) * 0.5), Math.round((rows - 1) * 0.75), rows - 1]
  const ticks = Array.from(new Set(tickRows))
  return (
    <div className="chart" id="heatMap" ref={hostRef}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={resolve('dogDetail.chartHeatAria')}>
        {cells.map((row, rowIndex) => row.map((amount, colIndex) => {
          const paletteIndex = amount <= 0 ? 0 : levelOf(amount)
          const fill = PALETTE[paletteIndex]
          const x = left + colIndex * cellW + 1
          const y = rowY(rowIndex) + 1
          return (
            <rect key={`${rowIndex}-${colIndex}`} x={x.toFixed(1)} y={y.toFixed(1)} width={Math.max(0, cellW - 2).toFixed(1)}
              height={Math.max(0, cellH - 2).toFixed(1)} rx={2}
              style={{ fill, stroke: paletteIndex === 0 ? 'var(--zd-heat-stroke-0)' : 'var(--zd-heat-stroke-1)', strokeWidth: 1 }} />
          )
        }))}
        {ticks.map((rowIndex) => {
          const band = priceBands[rowIndex]!
          const y = rowY(rowIndex) + cellH / 2 + 4
          return (
            <text key={`pr-${rowIndex}`} x={left - 8} y={y} textAnchor="end" style={svgText('var(--zd-fs-11)', 'var(--zd-muted)')}>
              {formatPrice(Math.round((band.lowPrice + band.highPrice) / 2))}
            </text>
          )
        })}
        {priceRow >= 0 ? (
          <>
            <line x1={left} y1={rowY(priceRow) + cellH / 2} x2={right} y2={rowY(priceRow) + cellH / 2} strokeDasharray="4 4"
              style={{ stroke: 'var(--zd-now-line-75)' }} />
            <rect x={right - 118} y={rowY(priceRow) + cellH / 2 - 22} width={112} height={19} rx={5}
              style={{ fill: 'var(--zd-now-badge-bg)', stroke: 'var(--zd-now-badge-border)' }} />
            <text x={right - 62} y={rowY(priceRow) + cellH / 2 - 8} textAnchor="middle"
              style={svgText('var(--zd-fs-12)', 'var(--zd-gold)', 'var(--zd-fw-700)')}>
              {`${resolve('cockpitDrawer.heatmapPriceNow')} ${formatPrice(Math.round(price!))}`}
            </text>
          </>
        ) : null}
        {[0, Math.floor((cols - 1) / 2), cols - 1].map((colIndex, index) => (
          <text key={`t-${index}`} x={left + colIndex * cellW} y={bottom + 22}
            textAnchor={index === 0 ? 'start' : index === 2 ? 'end' : 'middle'}
            style={svgText('var(--zd-fs-10)', 'var(--zd-muted)')}>
            {short(bucketAt[colIndex]!)}
          </text>
        ))}
      </svg>
    </div>
  )
}
