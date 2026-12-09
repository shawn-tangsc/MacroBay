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
  /**
   * 画布与其它段同一量级：抽屉可用宽约 740、这一段给 260 高（多空比、成交密集带也是这个量级）。
   * 网格**铺满绘图区**（14 行 × 12 列在 740 宽下每格约 45×15，不再缩成中间一小坨）。
   * 左侧留价位标签、底部留时间标签，图内右上角固定写「估算 · 非交易所强平数据」。
   */
  const pad = { left: 62, right: 12, top: 10, bottom: 26 }
  const width = 720
  const height = 260
  const plotW = width - pad.left - pad.right
  const plotH = height - pad.top - pad.bottom
  const cellW = plotW / columns
  const cellH = plotH / rows
  const priceLabel = (value: number): string => Math.round(value).toLocaleString('en-US')
  const yTicks = [0, Math.floor((rows - 1) / 2), rows - 1]
  const xTicks = [0, Math.floor((columns - 1) / 2), columns - 1]
  return (
    <div className="mi-cockpit-drawer__chart-box">
      <svg className="mi-cockpit-drawer__heatmap" role="img" width="100%" height={height}
        viewBox={`0 0 ${width} ${height}`} aria-label={text.anchorHeatmap}
        data-cockpit-extras="liquidation-heatmap" data-columns={columns} data-rows={rows}
        data-p60={Math.round(p60)} data-p88={Math.round(p88)}>
        <g transform={`translate(${pad.left},${pad.top})`}>
          {cells.map((row, rowIndex) => row.map((value, columnIndex) => {
            const lv = level(value)
            if (lv === 0) return null
            return (
              <rect key={`${rowIndex}-${columnIndex}`}
                x={columnIndex * cellW} y={(rows - 1 - rowIndex) * cellH}
                width={cellW - 0.8} height={cellH - 0.8}
                className={`mi-cockpit-drawer__heat-${lv}`} data-level={lv} data-usd={Math.round(value)} />
            )
          }))}
        </g>
        {/* y 轴：价位，至少首/中/末三处 */}
        {yTicks.map((rowIndex) => (
          <text key={`y-${rowIndex}`} x={pad.left - 8} y={pad.top + (rows - 1 - rowIndex) * cellH + cellH / 2}
            textAnchor="end" className="mi-cockpit-drawer__heat-axis" dominantBaseline="middle"
            data-price-tick={rowIndex}>
            {priceLabel(priceBands[rowIndex]!.lowPrice)}
          </text>
        ))}
        {/* x 轴：时间，起 / 中 / 止 */}
        {xTicks.map((columnIndex) => (
          <text key={`x-${columnIndex}`} x={pad.left + columnIndex * cellW + cellW / 2}
            y={height - 8} textAnchor="middle" className="mi-cockpit-drawer__heat-axis"
            data-time-tick={columnIndex}>
            {formatTime(bucketAt[columnIndex]!, 'minute')}
          </text>
        ))}
        <text x={width - pad.right} y={pad.top + 4} textAnchor="end"
          className="mi-cockpit-drawer__heat-axis" data-heatmap-estimate="1">
          {text.heatmapEstimate}
        </text>
      </svg>
    </div>
  )
}

/**
 * ⑤ 清算地图（2026-12-09，用户点名）：价位横轴，每个价位一条柱，柱高＝该价位的待清算美元额；
 * 两条累计曲线由柱子自己累加（多单从右往左、空单从左往右），顶部标出下方/上方最大清算区，
 * 现价画一条虚线。
 *
 * **源里没有杠杆维度**（采集只落「价位 + 待清算金额」），所以参考图那种 100x/50x/25x/10x 分色
 * 做不出来——图例里明写「不分杠杆档」，不编四种颜色。
 *
 * 数据与中表同一份（`liquidationRead`：最近一桶的 `levels` + `lastPrice`），不另开读口。
 */
export type CockpitLiquidationMapLevel = Readonly<{ price: number; notionalUsd: number }>

export function CockpitLiquidationMap({ levels, lastPrice, text }: Readonly<{
  levels: readonly CockpitLiquidationMapLevel[]
  lastPrice: number | undefined
  text: CockpitDrawerText
}>): React.JSX.Element {
  if (levels.length === 0 || lastPrice === undefined || !Number.isFinite(lastPrice) || lastPrice <= 0) {
    return <p className="mi-cockpit-drawer__gap" data-cockpit-gap="liquidation-map">{text.notConnected}</p>
  }
  const sorted = [...levels]
    .filter((level) => Number.isFinite(level.price) && level.price > 0 && Number.isFinite(level.notionalUsd))
    .sort((left, right) => left.price - right.price)
  if (sorted.length === 0) {
    return <p className="mi-cockpit-drawer__gap" data-cockpit-gap="liquidation-map">{text.notConnected}</p>
  }

  const minPrice = sorted[0]!.price
  const maxPrice = sorted[sorted.length - 1]!.price
  const span = maxPrice - minPrice > 0 ? maxPrice - minPrice : 1
  const peak = Math.max(...sorted.map((level) => level.notionalUsd), 1)

  // 两条累计曲线：空单从左往右累加、多单从右往左累加（同参考图的走向）。
  const prefix: number[] = []
  let running = 0
  for (const level of sorted) { running += level.notionalUsd; prefix.push(running) }
  const total = running
  const suffix = prefix.map((value) => total - value + sorted[0]!.notionalUsd * 0)
  // suffix[i] = 从 i 往右累加（含 i）；用 total - prefix[i] + 当前档即可，保持单调下降。
  for (let index = 0; index < sorted.length; index += 1) {
    suffix[index] = total - prefix[index] + sorted[index]!.notionalUsd
  }

  const below = sorted.filter((level) => level.price <= lastPrice)
  const above = sorted.filter((level) => level.price > lastPrice)
  const maxBelow = below.reduce<CockpitLiquidationMapLevel | undefined>(
    (best, level) => best === undefined || level.notionalUsd > best.notionalUsd ? level : best, undefined)
  const maxAbove = above.reduce<CockpitLiquidationMapLevel | undefined>(
    (best, level) => best === undefined || level.notionalUsd > best.notionalUsd ? level : best, undefined)
  const pct = (price: number): string => {
    const value = ((price - lastPrice) / lastPrice) * 100
    return `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(2)}%`
  }

  const pad = { left: 8, right: 8, top: 26, bottom: 18 }
  const width = 720
  const height = 260
  const plotW = width - pad.left - pad.right
  const plotH = height - pad.top - pad.bottom
  const x = (price: number): number => pad.left + ((price - minPrice) / span) * plotW
  const barW = Math.max(1.5, plotW / sorted.length - 1)
  const yBar = (value: number): number => pad.top + plotH - (value / peak) * plotH
  const cum = Math.max(...suffix, 1)
  const yCurve = (value: number): number => pad.top + plotH - (value / cum) * plotH
  const curve = (values: readonly number[]): string =>
    values.map((value, index) => `${index === 0 ? 'M' : 'L'}${x(sorted[index]!.price).toFixed(1)} ${yCurve(value).toFixed(1)}`).join(' ')

  return (
    <div className="mi-cockpit-drawer__chart-box">
      <svg className="mi-cockpit-drawer__map" role="img" width="100%" height={height}
        viewBox={`0 0 ${width} ${height}`} aria-label={text.anchorMap}
        data-cockpit-extras="liquidation-map" data-levels={sorted.length} data-last-price={lastPrice}>
        {sorted.map((level) => (
          <rect key={`bar-${level.price}`} x={x(level.price) - barW / 2} y={yBar(level.notionalUsd)}
            width={barW} height={pad.top + plotH - yBar(level.notionalUsd)}
            className="mi-cockpit-drawer__map-bar" data-level-price={level.price}
            data-level-usd={Math.round(level.notionalUsd)} />
        ))}
        <path d={curve(suffix)} className="mi-cockpit-drawer__map-cum-long" fill="none" strokeWidth="1.4" />
        <path d={curve(prefix)} className="mi-cockpit-drawer__map-cum-short" fill="none" strokeWidth="1.4" />
        {/* 现价：虚线 + 标签 */}
        <line x1={x(lastPrice)} x2={x(lastPrice)} y1={pad.top} y2={pad.top + plotH}
          className="mi-cockpit-drawer__map-price-line" strokeWidth="1" strokeDasharray="3 3" />
        <text x={x(lastPrice)} y={pad.top - 8} textAnchor="middle" className="mi-cockpit-drawer__map-price-label"
          data-price-label={lastPrice}>
          {Math.round(lastPrice).toLocaleString('en-US')}
        </text>
        {/* 上下最大清算区：数值与百分比都由数据算 */}
        {maxBelow === undefined ? null : (
          <text x={pad.left} y={10} className="mi-cockpit-drawer__map-zone"
            data-zone="below" data-zone-price={maxBelow.price} data-zone-usd={Math.round(maxBelow.notionalUsd)}>
            {`${text.mapZoneBelow} · ${usd(maxBelow.notionalUsd)} / ${Math.round(maxBelow.price).toLocaleString('en-US')} ${pct(maxBelow.price)}`}
          </text>
        )}
        {maxAbove === undefined ? null : (
          <text x={width - pad.right} y={10} textAnchor="end" className="mi-cockpit-drawer__map-zone"
            data-zone="above" data-zone-price={maxAbove.price} data-zone-usd={Math.round(maxAbove.notionalUsd)}>
            {`${text.mapZoneAbove} · ${usd(maxAbove.notionalUsd)} / ${Math.round(maxAbove.price).toLocaleString('en-US')} ${pct(maxAbove.price)}`}
          </text>
        )}
        <text x={pad.left} y={height - 4} className="mi-cockpit-drawer__map-legend">
          {`${text.mapLegendLong} · ${text.mapLegendShort} · ${text.mapLeverageNote} · ${text.heatmapEstimate}`}
        </text>
      </svg>
    </div>
  )
}
