import { useDerivativesText } from '../../../i18n'
import type { FootprintAsset } from '../../../contracts/footprintDensity'
import type { useDashboardFootprint } from '../../read/useDashboardFootprint'
import type { useDashboardLiquidationOverlay } from '../../read/useDashboardLiquidationOverlay'
import { footprintLiquidationBands } from '../../positioning/positioningFootprintModel'
import { formatPrice } from './dogDetailModel'
import { DogDetailSlot, slotKindOf } from './DogDetailSlot'

const MONO = 'var(--zd-mono)'
const svgText = (size: string, fill: string, weight = 'var(--zd-fw-400)'): React.CSSProperties => ({
  fontFamily: MONO, fontSize: size, fontWeight: weight, fill
})

function volumeLabel(value: number): string {
  return value >= 1000 ? `${(value / 1000).toFixed(1)}K` : value.toFixed(0)
}

/**
 * 成交密集带（足迹）：固定 viewBox 320×300，买向右（绿）、卖向左（红）；最粗带用虚线标出。
 * 清算层开着时把真实清算参考带按价格区间叠在柱下面（估算，不是交易所强平数据）。
 */
export function DogDetailFootprintChart({ footprint, liquidation, liquidationLayerOn, asset }: Readonly<{
  footprint: ReturnType<typeof useDashboardFootprint>
  liquidation: ReturnType<typeof useDashboardLiquidationOverlay>
  liquidationLayerOn: boolean
  asset: FootprintAsset
}>): React.JSX.Element {
  const { resolve, text } = useDerivativesText()
  const state = footprint.state
  const kind = slotKindOf(state.state)
  if (kind !== undefined) {
    return (
      <div className="chart" id="vpChart">
        <div className="zd-slot-state"><DogDetailSlot kind={kind} onRetry={footprint.reload} /></div>
      </div>
    )
  }
  if (state.state !== 'available') return <div className="chart" id="vpChart" />
  const bands = state.result.bands[asset]
  if (bands.length === 0) {
    return <div className="chart" id="vpChart"><div className="zd-slot-state"><DogDetailSlot kind="empty" /></div></div>
  }
  const overlay = liquidationLayerOn && liquidation.state.state === 'available'
    ? footprintLiquidationBands(liquidation.state.result, asset)
    : []
  const W = 320
  const H = 300
  const cx = W / 2
  const top = 16
  const bottom = 262
  const halfWidth = 54
  const minPrice = Math.min(...bands.map((band) => band.lowPrice))
  const maxPrice = Math.max(...bands.map((band) => band.highPrice))
  const span = maxPrice - minPrice > 0 ? maxPrice - minPrice : 1
  const y = (price: number): number => top + (1 - (price - minPrice) / span) * (bottom - top)
  const maxVolume = Math.max(...bands.map((band) => Math.max(band.buyVolume, band.sellVolume)), 1)
  const k = halfWidth / maxVolume
  const thickest = bands.reduce((best, band) =>
    band.buyVolume + band.sellVolume > best.buyVolume + best.sellVolume ? band : best, bands[0]!)
  const thickY = y((thickest.lowPrice + thickest.highPrice) / 2)
  const assetLabel = text.positioning.assets[asset]
  const priceTicks = [maxPrice, (maxPrice + minPrice) / 2, minPrice]
  return (
    <div className="chart" id="vpChart">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={resolve('positioning.footprintChartAria')}>
        {overlay.map((band, index) => {
          const yTop = y(Math.min(maxPrice, band.highPrice))
          const yBottom = y(Math.max(minPrice, band.lowPrice))
          return (
            <rect key={`o-${index}`} x={44} y={yTop.toFixed(1)} width={228 - 44} height={Math.max(2, yBottom - yTop).toFixed(1)}
              style={{ fill: 'var(--zd-gold)', opacity: 0.1, stroke: 'var(--zd-gold)', strokeDasharray: '4 4', strokeOpacity: 0.35 }} />
          )
        })}
        {bands.map((band, index) => {
          const yTop = y(band.highPrice)
          const yBottom = y(band.lowPrice)
          const height = Math.max(2, yBottom - yTop - 2)
          const sellWidth = band.sellVolume * k
          const buyWidth = band.buyVolume * k
          return (
            <g key={`b-${index}`}>
              {sellWidth > 0 ? (
                <rect x={(cx - sellWidth).toFixed(1)} y={(yTop + 1).toFixed(1)} width={sellWidth.toFixed(1)} height={height.toFixed(1)}
                  rx={1.5} style={{ fill: 'var(--zd-bear)', opacity: 0.8 }} />
              ) : null}
              {buyWidth > 0 ? (
                <rect x={cx} y={(yTop + 1).toFixed(1)} width={buyWidth.toFixed(1)} height={height.toFixed(1)}
                  rx={1.5} style={{ fill: 'var(--zd-bull)', opacity: 0.8 }} />
              ) : null}
            </g>
          )
        })}
        <line x1={cx} y1={top - 4} x2={cx} y2={bottom} style={{ stroke: 'var(--zd-axis-soft-2)' }} />
        {priceTicks.map((price, index) => (
          <text key={`p-${index}`} x={6} y={y(price) + 4} style={svgText('var(--zd-fs-11)', 'var(--zd-muted)')}>
            {formatPrice(Math.round(price))}
          </text>
        ))}
        <line x1={44} y1={thickY} x2={228} y2={thickY} strokeDasharray="4 4" style={{ stroke: 'var(--zd-now-line-60)' }} />
        <text x={316} y={thickY - 7} textAnchor="end" style={svgText('var(--zd-fs-10)', 'var(--zd-tick)')}>
          {`${resolve('positioning.footprintWidest')} ${formatPrice(Math.round(thickest.lowPrice))}–${formatPrice(Math.round(thickest.highPrice))}`}
        </text>
        {[60, 160, 258].map((x, index) => (
          <text key={x} x={x} y={bottom + 22} textAnchor="middle" style={svgText('var(--zd-fs-11)', 'var(--zd-tick)')}>
            {`${index === 1 ? '0' : volumeLabel(maxVolume)} ${assetLabel}`}
          </text>
        ))}
      </svg>
    </div>
  )
}
