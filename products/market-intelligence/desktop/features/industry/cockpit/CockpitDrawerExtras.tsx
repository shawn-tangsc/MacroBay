import type { CockpitExtraProps, CockpitExtraState } from './cockpitExtraData'
import type { CockpitDrawerText } from './cockpitText'

/**
 * 抽屉新增的三块（2026-12-09）：爆仓历史柱、实时爆仓列表、巨鲸持仓。
 *
 * 三块各自一个三态，**互不影响**：一块写未接，另外两块照常画。
 * 口径写在块头（不写进每一行）：「最近 100 条 · 单所样本」「仅 Hyperliquid 链上样本，非全市场」。
 * 被爆人数、全市场逐笔强平、全市场最大单笔——**没有源，一律不出现**。
 */
/**
 * 金额只有这一种写法：K / M / B 三档，一律一位小数。
 * 真机 2026-12-09：列表里 `$551,858` 与 `$1.4M` 混着出现，读者得自己换算才知道谁大。
 */
const usd = (value: number): string => {
  const absolute = Math.abs(value)
  if (absolute >= 1e9) return `$${(absolute / 1e9).toFixed(1)}B`
  if (absolute >= 1e6) return `$${(absolute / 1e6).toFixed(1)}M`
  if (absolute >= 1e3) return `$${(absolute / 1e3).toFixed(1)}K`
  return `$${Math.round(absolute)}`
}

const base = (value: number): string => value >= 1e3 ? `${(value / 1e3).toFixed(1)}K` : value.toFixed(0)

function stateLine<T>(state: CockpitExtraState<readonly T[]>, text: CockpitDrawerText): string | null {
  if (state.state === 'available') return null
  return state.state === 'empty' ? text.extrasEmpty : text.notConnected
}

/** ① 爆仓历史柱：多单在下、空单在上，同一条美元轴上比。 */
export function CockpitLiquidationBars({ extras, text, formatTime }: Readonly<{
  extras: CockpitExtraProps
  text: CockpitDrawerText
  formatTime: (instant: string, precision?: 'minute' | 'second') => string
}>): React.JSX.Element {
  const bars = extras.liquidationBars
  const missing = stateLine(bars, text)
  if (missing !== null || bars.state !== 'available') {
    return <p className="mi-cockpit-drawer__gap" data-cockpit-gap="liquidation-bars">{missing ?? text.notConnected}</p>
  }
  const rows = [...bars.value].sort((left, right) => Date.parse(left.bucketAt) - Date.parse(right.bucketAt))
  const formatBucket = (instant: string): string => formatTime(instant, 'minute')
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
      <p className="mi-cockpit-drawer__extras-caption" data-extras-peak={Math.round(peak)}
        data-span-from={rows[0]!.bucketAt} data-span-to={rows[rows.length - 1]!.bucketAt}>
        {text.liquidationBarsPeak
          .replace('{value}', usd(peak))
          .replace('{count}', String(rows.length))
          .replace('{from}', formatBucket(rows[0]!.bucketAt))
          .replace('{to}', formatBucket(rows[rows.length - 1]!.bucketAt))}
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

/**
 * ④ 清算热力图：价位 × 时间，青蓝三级、越深越重（用户 2026-12-08 定的配色）。
 *
 * 三档怎么切：非零格按金额取 **60% / 88% 分位**，≤p60 一级、≤p88 二级、其余三级——规则在这里算一次，
 * 服务端只给原始金额（切档跟主题走，不该写进仓库层）。颜色只用 `--mi-dashboard-liquidation-1/2/3`，
 * 组件里不写色值。
 *
 * 0 表示这一格没有，画成空格子；整段读不到才写「未接」。图内固定标「估算 · 非交易所强平数据」。
 */
export function CockpitLiquidationHeatmapView({ extras, text, formatTime }: Readonly<{
  extras: CockpitExtraProps
  text: CockpitDrawerText
  formatTime: (instant: string, precision?: 'minute' | 'second') => string
}>): React.JSX.Element {
  const state = extras.liquidationHeatmap
  if (state === undefined) {
    return <p className="mi-cockpit-drawer__gap" data-cockpit-gap="liquidation-heatmap">{text.notConnected}</p>
  }
  if (state.state !== 'available') {
    return (
      <p className="mi-cockpit-drawer__gap" data-cockpit-gap="liquidation-heatmap">
        {state.state === 'empty' ? text.extrasEmpty : text.notConnected}
      </p>
    )
  }
  const { priceBands, bucketAt, cells } = state.value
  const values = cells.flat().filter((value) => value > 0).sort((left, right) => left - right)
  const quantile = (q: number): number => values.length === 0
    ? 0
    : values[Math.min(values.length - 1, Math.floor(q * (values.length - 1)))]!
  const p60 = quantile(0.6)
  const p88 = quantile(0.88)
  const level = (value: number): 0 | 1 | 2 | 3 =>
    value <= 0 ? 0 : value <= p60 ? 1 : value <= p88 ? 2 : 3

  const columns = bucketAt.length
  const rows = priceBands.length
  const cellW = 10
  const cellH = 10
  const width = columns * cellW
  const height = rows * cellH
  return (
    <div className="mi-cockpit-drawer__chart-box">
      <svg className="mi-cockpit-drawer__heatmap" role="img" width="100%" height={height}
        viewBox={`0 0 ${width} ${height}`} aria-label={text.anchorHeatmap}
        data-cockpit-extras="liquidation-heatmap" data-columns={columns} data-rows={rows}
        data-p60={Math.round(p60)} data-p88={Math.round(p88)}>
        {cells.map((row, rowIndex) => row.map((value, columnIndex) => {
          const lv = level(value)
          if (lv === 0) return null
          return (
            <rect key={`${rowIndex}-${columnIndex}`}
              x={columnIndex * cellW} y={(rows - 1 - rowIndex) * cellH}
              width={cellW - 0.6} height={cellH - 0.6}
              className={`mi-cockpit-drawer__heat-${lv}`} data-level={lv} data-usd={Math.round(value)} />
          )
        }))}
      </svg>
      <p className="mi-cockpit-drawer__extras-caption">
        {`${formatTime(bucketAt[0]!, 'minute')} → ${formatTime(bucketAt[columns - 1]!, 'minute')}`}
      </p>
      <p className="mi-cockpit-drawer__extras-caption" data-heatmap-estimate="1">{text.heatmapEstimate}</p>
    </div>
  )
}
