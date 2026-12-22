import { useRef } from 'react'

import { useDerivativesText } from '../../../i18n'
import type { useDashboardLiquidationOverlay } from '../../read/useDashboardLiquidationOverlay'
import { formatPrice } from './dogDetailModel'
import { useHostBox } from './DogDetailChartUtil'
import { DogDetailSlot, slotKindOf } from './DogDetailSlot'

const MAP_FALLBACK = Object.freeze({ w: 640, h: 300 })
const MONO = 'var(--zd-mono)'
const svgText = (size: string, fill: string, weight = 'var(--zd-fw-400)'): React.CSSProperties => ({
  fontFamily: MONO, fontSize: size, fontWeight: weight, fill
})

export type DogDetailMapZone = Readonly<{ notionalUsd: number; price: number; movePct: number }>

/** 柱子三档的金额阈值（60% / 88% 分位）；没有正金额档位时返回 undefined，调用方不得拿 0 冒充阈值。 */
export function dogDetailMapThresholds(
  levels: readonly Readonly<{ price: number; notionalUsd: number }>[]
): Readonly<{ low: number; high: number }> | undefined {
  const values = levels
    .map((level) => level.notionalUsd)
    .filter((value) => Number.isFinite(value) && value > 0)
    .sort((left, right) => left - right)
  if (values.length === 0) return undefined
  const quantile = (q: number): number => values[Math.min(values.length - 1, Math.floor(q * (values.length - 1)))]!
  return { low: quantile(0.6), high: quantile(0.88) }
}

export function dogDetailMapZones(
  levels: readonly Readonly<{ price: number; notionalUsd: number }>[],
  lastPrice: number
): Readonly<{ below?: DogDetailMapZone; above?: DogDetailMapZone }> {
  const sorted = [...levels].filter((level) => Number.isFinite(level.price) && level.price > 0 && Number.isFinite(level.notionalUsd))
    .sort((left, right) => left.price - right.price)
  const nonZero = sorted.filter((level) => level.notionalUsd > 0)
  const cropped = nonZero.length === 0 ? sorted : sorted.slice(sorted.indexOf(nonZero[0]!), sorted.indexOf(nonZero[nonZero.length - 1]!) + 1)
  const zoneOf = (level: Readonly<{ price: number; notionalUsd: number }>): DogDetailMapZone => ({
    notionalUsd: level.notionalUsd,
    price: level.price,
    movePct: ((level.price - lastPrice) / lastPrice) * 100
  })
  const belowLevel = cropped.filter((level) => level.price <= lastPrice).reduce<Readonly<{ price: number; notionalUsd: number }> | undefined>(
    (best, level) => best === undefined || level.notionalUsd > best.notionalUsd ? level : best, undefined)
  const aboveLevel = cropped.filter((level) => level.price > lastPrice).reduce<Readonly<{ price: number; notionalUsd: number }> | undefined>(
    (best, level) => best === undefined || level.notionalUsd > best.notionalUsd ? level : best, undefined)
  return {
    ...(belowLevel === undefined ? {} : { below: zoneOf(belowLevel) }),
    ...(aboveLevel === undefined ? {} : { above: zoneOf(aboveLevel) })
  }
}

/** 金额轴：万 / 亿 自适应（与设计稿同一口径）。 */
export function dogDetailMoney(value: number, wan: string, yi: string): string {
  if (value >= 1e8) return `${(value / 1e8).toFixed(1)}${yi}`
  if (value >= 1e4) return `${(value / 1e4).toFixed(0)}${wan}`
  return `${Math.round(value)}`
}

export function DogDetailMapChart({ liquidation, lastPrice }: Readonly<{
  liquidation: ReturnType<typeof useDashboardLiquidationOverlay>
  lastPrice: number | undefined
}>): React.JSX.Element {
  const { resolve, text } = useDerivativesText()
  const hostRef = useRef<HTMLDivElement | null>(null)
  const box = useHostBox(hostRef, MAP_FALLBACK)
  const state = liquidation.state
  const kind = slotKindOf(state.state)
  if (kind !== undefined) {
    return (
      <div className="chart" id="liqMap" ref={hostRef}>
        <div className="zd-slot-state">
          <DogDetailSlot kind={kind} onRetry={liquidation.reload} />
        </div>
      </div>
    )
  }
  if (state.state !== 'available') return <div className="chart" id="liqMap" ref={hostRef} />
  const availableLevels = state.result.levels
  const price = lastPrice ?? state.result.lastPrice
  const priceOk = Number.isFinite(price) && price > 0
  const sorted = [...availableLevels].filter((level) => Number.isFinite(level.price) && level.price > 0 && Number.isFinite(level.notionalUsd))
    .sort((left, right) => left.price - right.price)
  if (sorted.length === 0 || !priceOk) {
    return <div className="chart" id="liqMap" ref={hostRef}><div className="zd-slot-state"><DogDetailSlot kind="empty" /></div></div>
  }
  const nonZero = sorted.map((level, index) => level.notionalUsd > 0 ? index : -1).filter((index) => index >= 0)
  const cropped = nonZero.length === 0 ? sorted : sorted.slice(nonZero[0]!, nonZero[nonZero.length - 1]! + 1)
  const minPrice = cropped[0]!.price
  const maxPrice = cropped[cropped.length - 1]!.price
  const span = maxPrice - minPrice > 0 ? maxPrice - minPrice : 1
  const peak = Math.max(...cropped.map((level) => level.notionalUsd), 1)
  const splitIndex = cropped.reduce((last, level, index) => level.price <= price ? index : last, -1)
  const greenCum = cropped.map((_, index) => {
    let sum = 0
    for (let cursor = index; cursor <= splitIndex; cursor += 1) sum += cropped[cursor]!.notionalUsd
    return sum
  })
  const redCum = cropped.map((_, index) => {
    let sum = 0
    for (let cursor = splitIndex + 1; cursor <= index; cursor += 1) sum += cropped[cursor]!.notionalUsd
    return sum
  })
  const cumulativePeak = Math.max(...greenCum, ...redCum, 1)
  const { w: W, h: H } = box
  const L = 62
  const R = W - 54
  const Tp = 34
  const B = H - 38
  const x = (value: number): number => L + ((value - minPrice) / span) * (R - L)
  const yBar = (value: number): number => B - (value / peak) * (B - Tp)
  const yCum = (value: number): number => B - (value / cumulativePeak) * (B - Tp)
  const values = cropped.map((level) => level.notionalUsd).filter((value) => value > 0).sort((left, right) => left - right)
  const quantile = (q: number): number => values.length === 0 ? 0 : values[Math.min(values.length - 1, Math.floor(q * (values.length - 1)))]!
  const p60 = quantile(0.6)
  const p88 = quantile(0.88)
  const barLevel = (value: number): 0 | 1 | 2 => value > p60 ? (value > p88 ? 2 : 1) : 0
  const barGradients = [
    ['zd-map-b0', 'var(--zd-map-teal-1)', 'var(--zd-map-teal-0)'],
    ['zd-map-b1', 'var(--zd-map-teal-3)', 'var(--zd-map-teal-2)'],
    ['zd-map-b2', 'var(--zd-map-teal-5)', 'var(--zd-map-teal-4)']
  ] as const
  const leftTicks = [0, 0.25, 0.5, 0.75, 1].map((fraction) => ({ y: Tp + fraction * (B - Tp), value: peak * (1 - fraction) }))
  const rightTicks = [0, 0.25, 0.5, 0.75].map((fraction) => ({ y: Tp + fraction * (B - Tp), value: cumulativePeak * (1 - fraction) }))
  const priceTicks = Array.from({ length: 6 }, (_, index) => minPrice + (span * index) / 5)
  return (
    <div className="chart" id="liqMap" ref={hostRef}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={resolve('dogDetail.chartMapAria')}>
        <defs>
          {barGradients.map(([id, top, bottom]) => (
            <linearGradient key={id} id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" style={{ stopColor: top }} />
              <stop offset="100%" style={{ stopColor: bottom }} />
            </linearGradient>
          ))}
        </defs>
        {leftTicks.map((tick, index) => (
          <g key={`lt-${index}`}>
            <line x1={L} y1={tick.y} x2={R} y2={tick.y} style={{ stroke: 'var(--zd-grid)' }} />
            <text x={L - 8} y={tick.y + 4} textAnchor="end" style={svgText('var(--zd-fs-11)', 'var(--zd-muted)')}>
              {dogDetailMoney(tick.value, text.cockpitDrawer.unitWan, text.cockpitDrawer.unitYi)}
            </text>
          </g>
        ))}
        {rightTicks.map((tick, index) => (
          <text key={`rt-${index}`} x={R + 8} y={tick.y + 4} style={svgText('var(--zd-fs-11)', 'var(--zd-muted)')}>
            {dogDetailMoney(tick.value, text.cockpitDrawer.unitWan, text.cockpitDrawer.unitYi)}
          </text>
        ))}
        {cropped.map((level, index) => {
          const x0 = x(level.price) - ((R - L) / cropped.length) * 0.41
          const width = Math.max(1.2, ((R - L) / cropped.length) * 0.82)
          const height = Math.max(0, B - yBar(level.notionalUsd))
          const levelIndex = barLevel(level.notionalUsd)
          return <rect key={`bar-${index}`} x={x0.toFixed(1)} y={(B - height).toFixed(1)} width={width.toFixed(1)} height={height.toFixed(1)}
            fill={`url(#zd-map-b${levelIndex})`} opacity={levelIndex === 0 ? 0.75 : 1} />
        })}
        <path d={greenCum.map((value, index) => `${index === 0 ? 'M' : 'L'}${x(cropped[index]!.price).toFixed(1)} ${yCum(value).toFixed(1)}`).join(' ')}
          fill="none" style={{ stroke: 'var(--zd-bull)', strokeWidth: 2, strokeLinejoin: 'round', filter: 'drop-shadow(0 0 4px var(--zd-bull))' }} />
        <path d={redCum.map((value, index) => `${index === 0 ? 'M' : 'L'}${x(cropped[index]!.price).toFixed(1)} ${yCum(value).toFixed(1)}`).join(' ')}
          fill="none" style={{ stroke: 'var(--zd-bear)', strokeWidth: 2, strokeLinejoin: 'round', filter: 'drop-shadow(0 0 4px var(--zd-bear))' }} />
        <line x1={L} y1={B} x2={R} y2={B} style={{ stroke: 'var(--zd-axis-soft-2)' }} />
        {priceTicks.map((tick, index) => (
          <text key={`px-${index}`} x={x(tick)} y={B + 20} textAnchor="middle" style={svgText('var(--zd-fs-11)', 'var(--zd-muted)')}>
            {formatPrice(Math.round(tick))}
          </text>
        ))}
        {price >= minPrice && price <= maxPrice ? (
          <>
            <line x1={x(price)} y1={Tp - 8} x2={x(price)} y2={B} strokeDasharray="3 4" style={{ stroke: 'var(--zd-now-line)', strokeWidth: 1.2 }} />
            <rect x={Math.max(L, Math.min(R - 54, x(price) - 27))} y={6} width={54} height={20} rx={5} style={{ fill: 'var(--zd-price-bg)' }} />
            <text x={Math.max(L, Math.min(R - 54, x(price) - 27)) + 27} y={20} textAnchor="middle"
              style={svgText('var(--zd-fs-12)', 'var(--zd-price-ink)', 'var(--zd-fw-700)')}>
              {formatPrice(Math.round(price))}
            </text>
          </>
        ) : null}
      </svg>
    </div>
  )
}
