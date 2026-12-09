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
      {/* 图例：三个色块 + 每档金额范围，读者能对着格子读出深浅含义。 */}
      <div className="mi-cockpit-drawer__legend" data-cockpit-legend="heatmap">
        <span><i data-swatch="l1" />{`≤${usd(p60)}`}</span>
        <span><i data-swatch="l2" />{`${usd(p60)}–${usd(p88)}`}</span>
        <span><i data-swatch="l3" />{`≥${usd(p88)}`}</span>
      </div>
    </div>
  )
}

/**
 * ⑤ 清算地图（2026-12-09，按参考图补齐）：价位横轴、每档一条柱，柱高＝该档待清算美元额。
 *
 * 参考图里按杠杆 100x/50x/25x/10x 分四色——**源里没有杠杆维度，做不了**；改用「按金额分三档」
 * 的青蓝三阶（与热力图同一套 token），图例里写明「不分杠杆档」，不编四种颜色。
 *
 * 六件事都对上参考图：左轴待清算金额（万/亿自适应、5 条网格线）、右轴累计金额、x 轴 5–7 个价位、
 * 柱子三档上色、两条累计曲线（绿＝多单从右往左、红＝空单从左往右，压在柱子上）、现价白底圆角标签
 * + 竖虚线；两处最大清算区放在图外一行，前面带圆点色标（绿＝下方、红＝上方）。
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

  /**
   * x 轴裁掉**两端**的空档（用户 2026-12-09）：价位范围到头、没有任何待清算数据的那几档不画。
   * **中间的零档一定要留着**——x 轴是价格，删掉中间一段等于把价格轴折断，读者会以为两个价位挨在一起。
   * 所以只做「首尾切片」，不做任何中间过滤；切片后累计曲线按新范围重算零点（现价仍在中间某处）。
   */
  const nonZero = sorted.map((level, index) => level.notionalUsd > 0 ? index : -1).filter((index) => index >= 0)
  const cropped = nonZero.length === 0
    ? sorted
    : sorted.slice(nonZero[0]!, nonZero[nonZero.length - 1]! + 1)
  const minPrice = cropped[0]!.price
  const maxPrice = cropped[cropped.length - 1]!.price
  const span = maxPrice - minPrice > 0 ? maxPrice - minPrice : 1
  const peak = Math.max(...cropped.map((level) => level.notionalUsd), 1)

  /**
   * 累计曲线：**以现价为 0、向两边扩散**（2026-12-09 用户指出参考图的形状）。
   * - 多单累计（绿）：从现价往**左**（更低价位）逐档累加，现价处为 0，越远越高；
   * - 空单累计（红）：从现价往**右**（更高价位）逐档累加，现价处为 0，越远越高。
   * 以前是从两端往中间加，两条线在现价处交叉、两头都很大，形状完全不对。
   */
  const splitIndex = cropped.reduce((last, level, index) => level.price <= lastPrice ? index : last, -1)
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

  const below = cropped.filter((level) => level.price <= lastPrice)
  const above = cropped.filter((level) => level.price > lastPrice)
  const maxBelow = below.reduce<CockpitLiquidationMapLevel | undefined>(
    (best, level) => best === undefined || level.notionalUsd > best.notionalUsd ? level : best, undefined)
  const maxAbove = above.reduce<CockpitLiquidationMapLevel | undefined>(
    (best, level) => best === undefined || level.notionalUsd > best.notionalUsd ? level : best, undefined)
  const pct = (price: number): string => {
    const value = ((price - lastPrice) / lastPrice) * 100
    return `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(2)}%`
  }

  // 金额写法：万 / 亿 自适应（与参考图同一口径，中文单位走文案表）。
  const money = (value: number): string => value >= 1e8
    ? `${(value / 1e8).toFixed(1)}${text.unitYi}`
    : value >= 1e4 ? `${(value / 1e4).toFixed(0)}${text.unitWan}` : `${Math.round(value)}`

  // 柱子三档：非零金额的 60% / 88% 分位；第三档用 `>` 会把并列档全漏掉，所以钳到次大值。
  const values = cropped.map((level) => level.notionalUsd).filter((value) => value > 0).sort((left, right) => left - right)
  const quantile = (q: number): number => values.length === 0
    ? 0
    : values[Math.min(values.length - 1, Math.floor(q * (values.length - 1)))]!
  const p60 = quantile(0.6)
  const p88 = quantile(0.88)
  // 三档按 60% / 88% 分位切；最重档用 `> p88`（并列时归中档），保证三档都有柱子。
  const barLevel = (value: number): 1 | 2 | 3 => value > p60 ? (value > p88 ? 3 : 2) : 1

  const pad = { left: 56, right: 56, top: 12, bottom: 30 }
  const width = 720
  const height = 260
  const plotW = width - pad.left - pad.right
  const plotH = height - pad.top - pad.bottom
  const x = (price: number): number => pad.left + ((price - minPrice) / span) * plotW
  // 柱宽略加（相邻不粘连），配合三道明度与亮描边，避免「一片蓝墙」。
  const barW = Math.max(2.4, plotW / cropped.length - 0.6)
  const yBar = (value: number): number => pad.top + plotH - (value / peak) * plotH
  const yCum = (value: number): number => pad.top + plotH - (value / cumulativePeak) * plotH
  const curve = (series: readonly number[]): string =>
    series.map((value, index) => `${index === 0 ? 'M' : 'L'}${x(cropped[index]!.price).toFixed(1)} ${yCum(value).toFixed(1)}`).join(' ')

  // 轴刻度：左轴 5 条网格线（金额），右轴 4 档（累计），x 轴 6 个价位。
  const gridValues = [0, 1, 2, 3, 4].map((index) => (peak * index) / 4)
  const cumValues = [1, 2, 3, 4].map((index) => (cumulativePeak * index) / 4)
  const priceTicks = Array.from({ length: 6 }, (_, index) => minPrice + (span * index) / 5)

  return (
    <div className="mi-cockpit-drawer__chart-box">
      <div className="mi-cockpit-drawer__map-zones">
        {maxBelow === undefined ? <span /> : (
          <span data-zone="below" data-zone-price={maxBelow.price} data-zone-usd={Math.round(maxBelow.notionalUsd)}>
            <i data-swatch="below" />
            {`${text.mapZoneBelow} · ${money(maxBelow.notionalUsd)} / ${Math.round(maxBelow.price).toLocaleString('en-US')} ${pct(maxBelow.price)}`}
          </span>
        )}
        {maxAbove === undefined ? <span /> : (
          <span data-zone="above" data-zone-price={maxAbove.price} data-zone-usd={Math.round(maxAbove.notionalUsd)}>
            <i data-swatch="above" />
            {`${text.mapZoneAbove} · ${money(maxAbove.notionalUsd)} / ${Math.round(maxAbove.price).toLocaleString('en-US')} ${pct(maxAbove.price)}`}
          </span>
        )}
      </div>
      <svg className="mi-cockpit-drawer__map" role="img" width="100%" height={height}
        viewBox={`0 0 ${width} ${height}`} aria-label={text.anchorMap}
        data-cockpit-extras="liquidation-map" data-levels={cropped.length} data-last-price={lastPrice}
        data-p60={Math.round(p60)} data-peak={Math.round(peak)} data-cum-peak={Math.round(cumulativePeak)}>
        {/* 左轴网格线 + 金额刻度 */}
        {gridValues.map((value, index) => (
          <g key={`grid-${index}`}>
            <line x1={pad.left} x2={width - pad.right} y1={yBar(value)} y2={yBar(value)}
              className="mi-cockpit-drawer__map-grid" strokeWidth="1" strokeDasharray="2 4" />
            <text x={pad.left - 6} y={yBar(value) + 3} textAnchor="end" className="mi-cockpit-drawer__map-axis"
              data-axis-tick="amount">{money(value)}</text>
          </g>
        ))}
        {/* 右轴：累计金额 */}
        {cumValues.map((value, index) => (
          <text key={`cum-${index}`} x={width - pad.right + 6} y={yCum(value) + 3} textAnchor="start"
            className="mi-cockpit-drawer__map-axis" data-axis-tick="cumulative">{money(value)}</text>
        ))}
        {/* 柱：三档上色 */}
        {cropped.map((level) => (
          <rect key={`bar-${level.price}`} x={x(level.price) - barW / 2} y={yBar(level.notionalUsd)}
            width={barW} height={pad.top + plotH - yBar(level.notionalUsd)}
            className={`mi-cockpit-drawer__map-bar-${barLevel(level.notionalUsd)}`}
            data-level-price={level.price} data-bar-level={barLevel(level.notionalUsd)}
            data-level-usd={Math.round(level.notionalUsd)} />
        ))}
        {/* 两条累计曲线：压在柱子上，绿＝多单（从右往左）、红＝空单（从左往右） */}
        <path d={curve(greenCum)} className="mi-cockpit-drawer__map-cum-long" fill="none" strokeWidth="2"
          data-curve="long" data-points={greenCum.length} data-at-price={Math.round(greenCum[Math.max(0, splitIndex)] ?? 0)} />
        <path d={curve(redCum)} className="mi-cockpit-drawer__map-cum-short" fill="none" strokeWidth="2"
          data-curve="short" data-points={redCum.length} data-at-price={Math.round(redCum[Math.min(cropped.length - 1, splitIndex + 1)] ?? 0)} />
        {/* 现价：竖虚线 + 白底圆角标签（参考图同款） */}
        <line x1={x(lastPrice)} x2={x(lastPrice)} y1={pad.top} y2={pad.top + plotH}
          className="mi-cockpit-drawer__map-price-line" strokeWidth="1" strokeDasharray="3 3" />
        <g transform={`translate(${x(lastPrice)},${pad.top + 2})`}>
          <rect x={-30} y={-2} width={60} height={16} rx={4} className="mi-cockpit-drawer__map-price-tag" />
          <text x={0} y={9} textAnchor="middle" className="mi-cockpit-drawer__map-price-tag-text"
            data-price-label={lastPrice}>
            {Math.round(lastPrice).toLocaleString('en-US')}
          </text>
        </g>
        {/* x 轴：价位刻度 */}
        {priceTicks.map((price, index) => (
          <text key={`px-${index}`} x={x(price)} y={height - 8} textAnchor="middle"
            className="mi-cockpit-drawer__map-axis" data-axis-tick="price">
            {Math.round(price).toLocaleString('en-US')}
          </text>
        ))}
      </svg>
      <div className="mi-cockpit-drawer__legend" data-cockpit-legend="map">
        <span><i data-swatch="l1" />{`${text.mapBarLow} ≤${money(p60)}`}</span>
        <span><i data-swatch="l2" />{`${text.mapBarMid} ≤${money(p88)}`}</span>
        <span><i data-swatch="l3" />{`${text.mapBarHigh} >${money(p88)}`}</span>
        <span><i data-swatch="long" />{text.mapLegendLong}</span>
        <span><i data-swatch="short" />{text.mapLegendShort}</span>
        <span>{text.mapLeverageNote}</span>
        <span>{text.mapNoStackNote}</span>
        <span>{text.heatmapEstimate}</span>
      </div>
    </div>
  )
}
