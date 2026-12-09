import type { CockpitExtraProps, CockpitExtraState } from './cockpitExtraData'
import type { CockpitDrawerText } from './cockpitText'

/**
 * 抽屉新增的三块（2026-12-09）：爆仓历史柱、实时爆仓列表、巨鲸持仓。
 *
 * 三块各自一个三态，**互不影响**：一块写未接，另外两块照常画。
 * 口径写在块头（不写进每一行）：「最近 100 条 · 单所样本」「仅 Hyperliquid 链上样本，非全市场」。
 * 被爆人数、全市场逐笔强平、全市场最大单笔——**没有源，一律不出现**。
 */
const usd = (value: number): string => value >= 1e9
  ? `$${(value / 1e9).toFixed(2)}B`
  : value >= 1e6 ? `$${(value / 1e6).toFixed(1)}M` : `$${Math.round(value).toLocaleString('en-US')}`

const base = (value: number): string => value >= 1e3 ? `${(value / 1e3).toFixed(1)}K` : value.toFixed(0)

function stateLine<T>(state: CockpitExtraState<readonly T[]>, text: CockpitDrawerText): string | null {
  if (state.state === 'available') return null
  return state.state === 'empty' ? text.extrasEmpty : text.notConnected
}

/** ① 爆仓历史柱：多单在下、空单在上，同一条美元轴上比。 */
export function CockpitLiquidationBars({ extras, text }: Readonly<{
  extras: CockpitExtraProps
  text: CockpitDrawerText
}>): React.JSX.Element {
  const bars = extras.liquidationBars
  const missing = stateLine(bars, text)
  if (missing !== null || bars.state !== 'available') {
    return <p className="mi-cockpit-drawer__gap" data-cockpit-gap="liquidation-bars">{missing ?? text.notConnected}</p>
  }
  const rows = [...bars.value].sort((left, right) => Date.parse(left.bucketAt) - Date.parse(right.bucketAt))
  const peak = Math.max(...rows.map((row) => Math.max(row.longUsd, row.shortUsd)), 1)
  const width = 720
  const height = 132
  const slot = width / rows.length
  const barWidth = Math.max(1.5, slot - 2)
  const mid = height / 2
  const scale = (value: number): number => (value / peak) * (mid - 8)
  return (
    <div className="mi-cockpit-drawer__chart-box">
      <svg className="mi-cockpit-drawer__extras-chart" role="img" width="100%" height={height}
        viewBox={`0 0 ${width} ${height}`} aria-label={text.anchorLiquidationBars}
        data-cockpit-extras="liquidation-bars" data-bars={rows.length}>
        <line x1={0} x2={width} y1={mid} y2={mid} className="mi-cockpit-drawer__zero" strokeWidth="1" />
        {rows.map((row, index) => {
          const x = index * slot + (slot - barWidth) / 2
          const longH = scale(row.longUsd)
          const shortH = scale(row.shortUsd)
          return (
            <g key={row.bucketAt} data-bar={row.bucketAt}>
              <rect x={x} y={mid} width={barWidth} height={longH} className="mi-cockpit-drawer__bar-long" />
              <rect x={x} y={mid - shortH} width={barWidth} height={shortH} className="mi-cockpit-drawer__bar-short" />
            </g>
          )
        })}
      </svg>
      <p className="mi-cockpit-drawer__extras-caption" data-extras-peak={Math.round(peak)}>
        {text.liquidationBarsPeak.replace('{value}', usd(peak)).replace('{count}', String(rows.length))}
      </p>
    </div>
  )
}

/** ② 实时爆仓列表：最近一批里金额最大的那些，一行一笔。 */
export function CockpitLiquidationOrders({ extras, text }: Readonly<{
  extras: CockpitExtraProps
  text: CockpitDrawerText
}>): React.JSX.Element {
  const state = extras.liquidationOrders
  const missing = stateLine(state, text)
  if (missing !== null || state.state !== 'available') {
    return <p className="mi-cockpit-drawer__gap" data-cockpit-gap="liquidation-orders">{missing ?? text.notConnected}</p>
  }
  const rows = state.value.slice(0, 8)
  return (
    <div className="mi-cockpit-drawer__extras">
      <p className="mi-cockpit-drawer__extras-scope">{text.ordersScope}</p>
      <ul className="mi-cockpit-drawer__extras-list" data-cockpit-extras="liquidation-orders">
        {rows.map((row) => (
          <li key={`${row.createdAt}-${row.price}-${row.volUsd}`} data-order={row.createdAt}>
            <span className={row.side === 'long' ? 'ck-long' : 'ck-short'}>
              {row.side === 'long' ? text.sideLong : text.sideShort}
            </span>
            <span>{usd(row.volUsd)}</span>
            <span>{`${row.price.toLocaleString('en-US')}`}</span>
            <span className="mi-cockpit-drawer__extras-muted">{row.cexname}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** ③ 巨鲸持仓：按价格档的仓位堆 + 每方向 Top 列表；标「仅 Hyperliquid 链上样本」。 */
export function CockpitWhalePositions({ extras, text }: Readonly<{
  extras: CockpitExtraProps
  text: CockpitDrawerText
}>): React.JSX.Element {
  const { bands, top } = extras.whale
  const bandsMissing = stateLine(bands, text)
  const topMissing = stateLine(top, text)
  return (
    <div className="mi-cockpit-drawer__extras">
      <p className="mi-cockpit-drawer__extras-scope">{text.whaleScope}</p>
      {bands.state === 'available'
        ? (
            <ul className="mi-cockpit-drawer__extras-list" data-cockpit-extras="whale-bands">
              {bands.value.slice(0, 6).map((band) => (
                <li key={`${band.direction}-${band.priceBandLow}`} data-band={band.priceBandLow}>
                  <span className={band.direction === 'long' ? 'ck-long' : 'ck-short'}>
                    {band.direction === 'long' ? text.sideLong : text.sideShort}
                  </span>
                  <span>{band.priceBandLow.toLocaleString('en-US')}</span>
                  <span>{`${band.positions}`}</span>
                  <span>{usd(band.positionUsd)}</span>
                </li>
              ))}
            </ul>
          )
        : <p className="mi-cockpit-drawer__gap" data-cockpit-gap="whale-bands">{bandsMissing ?? text.notConnected}</p>}
      {top.state === 'available'
        ? (
            <ul className="mi-cockpit-drawer__extras-list" data-cockpit-extras="whale-top">
              {top.value.slice(0, 5).map((row) => (
                <li key={`${row.userId}-${row.entryPrice}`} data-whale={row.userId}>
                  <span className={row.direction === 'long' ? 'ck-long' : 'ck-short'}>
                    {row.direction === 'long' ? text.sideLong : text.sideShort}
                  </span>
                  <span>{`${row.leverage.toFixed(0)}x`}</span>
                  <span>{`${base(row.sizeBase)} ${text.baseUnit}`}</span>
                  <span className="mi-cockpit-drawer__extras-muted">{usd(row.positionUsd)}</span>
                </li>
              ))}
            </ul>
          )
        : <p className="mi-cockpit-drawer__gap" data-cockpit-gap="whale-top">{topMissing ?? text.notConnected}</p>}
    </div>
  )
}
