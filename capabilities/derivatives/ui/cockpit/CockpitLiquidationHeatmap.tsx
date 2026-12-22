import { useEffect, useRef, useState } from 'react'

import type { CockpitExtraProps } from './cockpitExtraData'
import type { CockpitDrawerText } from './cockpitText'
import { shortClock, usd } from './cockpitExtrasFormat'

/**
 * ⑨ 清算热力图：价位 × 时间，颜色深＝该价位那一刻堆的待清算金额大。
 *
 * 2026-12-10 用户「这个热力图，我看不懂」，三处硬伤一起补：
 * 1. **现价线**：横贯全图一条虚线 + 右侧标当前价（与其它图同一个实时价来源）——读者先知道自己在哪一档；
 * 2. **空格**：0 或无数据**不填充**（只剩底色与网格），有金额的格子才上青蓝三档；
 *    图例写清「空格＝该价位该小时没有待清算」，与「金额很小」不再混；
 * 3. **y 轴 4–5 档**：首档、末档、现价所在档，再补齐到 4–5 档，带千分位；x 轴保留 3 个时刻。
 * 另外图例改成「待清算 ≤$96M / $96M–$130M / ≥$130M」并加一句方向说明（越亮＝越多）；
 * 悬停吸附到格子，浮层给「价位档 · 时刻 · 金额」（空格写无数据），键盘也能走。
 *
 * 从 `CockpitDrawerExtras.tsx` 拆出来（那个文件已顶到体积线）：热力图是这里唯一带悬停的二维图，
 * 单独成文件后格子只用一个 path 画网格，不再一格子一个节点。
 */
export function CockpitLiquidationHeatmapView({ extras, text, formatTime, quote, chrome = true, fillHeight = false }: Readonly<{
  extras: CockpitExtraProps
  text: CockpitDrawerText
  formatTime: (instant: string, precision?: 'minute' | 'second') => string
  /** 实时现价：图里那条现价线与卡面、其它图同一个来源；没有就不画线（不拿旧价顶）。 */
  quote?: Readonly<{ price: number }>
  /** 详情页自带图例与「估算」口径，传 false 不再重复渲染旧的图例/口径行。 */
  chrome?: boolean
  /** 详情页按内容区实测宽高重画（撑满面板）；旧抽屉保持固定画布。 */
  fillHeight?: boolean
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
  return <LiquidationHeatmap value={state.value} text={text} formatTime={formatTime} chrome={chrome} fillHeight={fillHeight} {...(quote === undefined ? {} : { quote })} />
}

/**
 * 把同一档的格子拼成**一条** path：每格仍是 `M x y h w v h h -w Z` 的独立子路径，
 * 格宽与 0.8 的缝隙原样保留——只是不再是「一格一个节点」。
 */
function cellPath(
  cells: readonly (readonly number[])[],
  target: number,
  boxOf: (rowIndex: number, columnIndex: number) => Readonly<{ x: number; y: number; width: number; height: number }>,
  levelOf: (amount: number) => number
): string {
  const parts: string[] = []
  cells.forEach((row, rowIndex) => {
    row.forEach((amount, columnIndex) => {
      if (levelOf(amount) !== target) return
      const box = boxOf(rowIndex, columnIndex)
      parts.push(`M${box.x.toFixed(1)} ${box.y.toFixed(1)}h${box.width.toFixed(1)}v${box.height.toFixed(1)}h${(-box.width).toFixed(1)}Z`)
    })
  })
  return parts.join('')
}

function LiquidationHeatmap({ value, text, formatTime, quote, chrome, fillHeight }: Readonly<{
  value: NonNullable<CockpitExtraProps['liquidationHeatmap']> extends infer T
    ? T extends Readonly<{ value: infer V }> ? V : never
    : never
  text: CockpitDrawerText
  formatTime: (instant: string, precision?: 'minute' | 'second') => string
  quote?: Readonly<{ price: number }>
  chrome: boolean
  fillHeight: boolean
}>): React.JSX.Element {
  const { priceBands, bucketAt, cells } = value
  const [picked, setPicked] = useState<Readonly<{ row: number; column: number }> | undefined>(undefined)
  const frameRef = useRef<HTMLDivElement>(null)
  const [measured, setMeasured] = useState<Readonly<{ width: number; height: number }>>({ width: 0, height: 0 })

  // 详情页（fillHeight）：按内容区实测宽高排格子，图撑满面板且字号不缩放；旧抽屉保持 720×260 画布。
  useEffect(() => {
    if (!fillHeight) return undefined
    const node = frameRef.current
    if (node === null) return undefined
    const measure = (): void => {
      setMeasured({ width: Math.round(node.clientWidth), height: Math.round(node.clientHeight) })
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [fillHeight])

  const values = cells.flat().filter((cell) => cell > 0).sort((left, right) => left - right)
  const quantile = (q: number): number => values.length === 0
    ? 0
    : values[Math.min(values.length - 1, Math.floor(q * (values.length - 1)))]!
  const p60 = quantile(0.6)
  const p88 = quantile(0.88)
  const level = (amount: number): 0 | 1 | 2 | 3 =>
    amount <= 0 ? 0 : amount <= p60 ? 1 : amount <= p88 ? 2 : 3

  const columns = bucketAt.length
  const rows = priceBands.length
  /**
   * 画布与其它段同一量级：抽屉可用宽约 740，这一段给 260 高。
   * 网格**铺满绘图区**（14 行 × 12 列在 740 宽下每格约 45×15，不缩成中间一小坨）。
   */
  const pad = { left: 68, right: 16, top: 14, bottom: 28 }
  const width = fillHeight && measured.width > 0 ? measured.width : 720
  const height = fillHeight && measured.height > 0 ? measured.height : 260
  const plotW = width - pad.left - pad.right
  const plotH = height - pad.top - pad.bottom
  const cellW = plotW / columns
  const cellH = plotH / rows
  const priceLabel = (price: number): string => Math.round(price).toLocaleString('en-US')
  /** 价位档的 y：价格从下往上长（`priceBands` 由服务按升序给）。 */
  const rowY = (rowIndex: number): number => pad.top + (rows - 1 - rowIndex) * cellH

  /**
   * 现价落在哪一档：`priceBands` 升序，取第一个「上沿 ≥ 现价」的档；
   * 现价超出整条价位区间就不画线（画在边上会读成「刚好在那档」）。
   */
  const price = quote?.price
  const priceRow = price === undefined || !Number.isFinite(price) || price <= 0
    ? undefined
    : priceBands.findIndex((band) => price >= band.lowPrice && price <= band.highPrice)
  const priceY = priceRow === undefined || priceRow < 0 ? undefined : rowY(priceRow) + cellH / 2

  /**
   * y 轴 4–5 档：末档（最低价）、首档（最高价）、现价所在档，再补齐到 4–5 档。
   * 全按行号算，不另造价位——刻度与格子必须同一套坐标。
   */
  const yTickRows = ((): readonly number[] => {
    const set = new Set<number>([0, rows - 1])
    if (priceRow !== undefined && priceRow >= 0) set.add(priceRow)
    const target = 5
    for (const candidate of [Math.floor(rows / 3), Math.floor((2 * rows) / 3), Math.floor(rows / 2)]) {
      if (set.size >= Math.min(target, rows)) break
      set.add(candidate)
    }
    return [...set].sort((left, right) => right - left)
  })()
  const xTicks = [0, Math.floor((columns - 1) / 2), columns - 1]

  /** 网格：一条 path 画完横竖线（不按格子建节点），空格子就只剩底色与网格。 */
  const grid = ((): string => {
    const parts: string[] = []
    for (let column = 0; column <= columns; column += 1) {
      const x = pad.left + column * cellW
      parts.push(`M${x.toFixed(1)} ${pad.top}V${(pad.top + plotH).toFixed(1)}`)
    }
    for (let row = 0; row <= rows; row += 1) {
      const y = pad.top + row * cellH
      parts.push(`M${pad.left} ${y.toFixed(1)}H${(pad.left + plotW).toFixed(1)}`)
    }
    return parts.join(' ')
  })()

  const bandLabel = (rowIndex: number): string => {
    const band = priceBands[rowIndex]
    return band === undefined ? '' : `${priceLabel(band.lowPrice)}–${priceLabel(band.highPrice)}`
  }
  const cellText = (rowIndex: number, columnIndex: number): Readonly<{
    band: string
    time: string
    amount: string
    empty: boolean
  }> => {
    const amount = cells[rowIndex]?.[columnIndex] ?? 0
    return {
      band: bandLabel(rowIndex),
      time: formatTime(bucketAt[columnIndex] ?? '', 'minute'),
      amount: amount > 0 ? usd(amount) : text.heatmapCellEmpty,
      empty: amount <= 0
    }
  }
  const pickedText = picked === undefined ? undefined : cellText(picked.row, picked.column)

  const indexFromPointer = (clientX: number, clientY: number, node: SVGSVGElement): Readonly<{ row: number; column: number }> | undefined => {
    const rect = node.getBoundingClientRect()
    if (!(rect.width > 0) || !(rect.height > 0)) return undefined
    // viewBox 与画布按宽度铺满（height 固定、宽度 100%），x 按比例、y 按比例换算回 viewBox。
    const x = ((clientX - rect.left) / rect.width) * width
    const y = ((clientY - rect.top) / rect.height) * height
    if (x < pad.left || x > pad.left + plotW || y < pad.top || y > pad.top + plotH) return undefined
    const column = Math.max(0, Math.min(columns - 1, Math.floor((x - pad.left) / cellW)))
    const fromTop = Math.max(0, Math.min(rows - 1, Math.floor((y - pad.top) / cellH)))
    return { column, row: rows - 1 - fromTop }
  }

  const move = (deltaRow: number, deltaColumn: number): void => {
    setPicked((current) => {
      const base = current ?? { row: Math.floor(rows / 2), column: 0 }
      return {
        row: Math.max(0, Math.min(rows - 1, base.row + deltaRow)),
        column: Math.max(0, Math.min(columns - 1, base.column + deltaColumn))
      }
    })
  }

  const tipLeftPct = picked === undefined ? 0 : ((pad.left + picked.column * cellW + cellW / 2) / width) * 100

  return (
    <div className="mi-cockpit-drawer__chart-box" ref={frameRef}>
      <div className="mi-cockpit-drawer__chart-focus" role="group" aria-label={text.anchorHeatmap}
        tabIndex={0}
        data-cockpit-heat-picked={picked === undefined ? undefined : `${picked.row}:${picked.column}`}
        onKeyDown={(event) => {
          if (event.key === 'Escape') { setPicked(undefined); return }
          if (event.key === 'ArrowLeft') { event.preventDefault(); move(0, -1); return }
          if (event.key === 'ArrowRight') { event.preventDefault(); move(0, 1); return }
          if (event.key === 'ArrowUp') { event.preventDefault(); move(1, 0); return }
          if (event.key === 'ArrowDown') { event.preventDefault(); move(-1, 0); return }
        }}>
        <svg className="mi-cockpit-drawer__heatmap" role="img" width="100%" height={height}
          viewBox={`0 0 ${width} ${height}`} aria-label={text.anchorHeatmap}
          data-cockpit-extras="liquidation-heatmap" data-columns={columns} data-rows={rows}
          data-p60={Math.round(p60)} data-p88={Math.round(p88)}
          onMouseMove={(event) => { setPicked(indexFromPointer(event.clientX, event.clientY, event.currentTarget)) }}
          onMouseLeave={() => { setPicked(undefined) }}>
          {/* 底色 + 网格：空格子只显示这两样（不填充），与「有金额」一眼分开。 */}
          <rect className="mi-cockpit-drawer__heat-bg" x={pad.left} y={pad.top} width={plotW} height={plotH} />
          <path className="mi-cockpit-drawer__heat-grid" d={grid} />
          {/*
            每档一条 path（2026-12-10 性能）：14×12 的格子原来是上百个 rect，滚动时整块重绘；
            合成三条 path 后节点数从「有金额的格数」降到 3，视觉一模一样（格宽与 0.8 的缝都保留）。
          */}
          {[1, 2, 3].map((lv) => {
            const d = cellPath(cells, lv, (rowIndex, columnIndex) => ({
              x: pad.left + columnIndex * cellW,
              y: rowY(rowIndex),
              width: cellW - 0.8,
              height: cellH - 0.8
            }), level)
            return d === ''
              ? null
              : <path key={lv} className={`mi-cockpit-drawer__heat-${lv}`} data-level={lv} d={d} />
          })}
          {/* 现价线：横贯全图，右侧标当前价。 */}
          {priceY === undefined ? null : (
            <>
              <line className="mi-cockpit-drawer__heat-price-line" data-heat-price-line={Math.round(price!)}
                x1={pad.left} x2={pad.left + plotW} y1={priceY} y2={priceY} />
              <text className="mi-cockpit-drawer__heat-price-label" data-heat-price-label={Math.round(price!)}
                x={width - pad.right} y={priceY < pad.top + 16 ? priceY + 14 : priceY - 6} textAnchor="end">
                {`${text.heatmapPriceNow} ${priceLabel(price!)}`}
              </text>
            </>
          )}
          {/* y 轴：价位档下沿，带千分位；至少 4 档。 */}
          {yTickRows.map((rowIndex) => (
            <text key={`y-${rowIndex}`} x={pad.left - 8} y={rowY(rowIndex) + cellH / 2}
              textAnchor="end" className="mi-cockpit-drawer__heat-axis" dominantBaseline="middle"
              data-price-tick={rowIndex}>
              {priceLabel(priceBands[rowIndex]!.lowPrice)}
            </text>
          ))}
          {/* x 轴：时间，起 / 中 / 止。 */}
          {xTicks.map((columnIndex) => (
            <text key={`x-${columnIndex}`} x={pad.left + columnIndex * cellW + cellW / 2}
              y={height - 8} textAnchor="middle" className="mi-cockpit-drawer__heat-axis"
              data-time-tick={columnIndex}>
              {shortClock(formatTime(bucketAt[columnIndex]!, 'minute'))}
            </text>
          ))}
          {chrome ? (
            <text x={width - pad.right} y={pad.top + 4} textAnchor="end"
              className="mi-cockpit-drawer__heat-axis" data-heatmap-estimate="1">
              {text.heatmapEstimate}
            </text>
          ) : null}
          {/* 选中的格子描一圈：浮层说的是它。 */}
          {picked === undefined ? null : (
            <rect className="mi-cockpit-drawer__heat-pick" data-heat-pick="1"
              x={pad.left + picked.column * cellW} y={rowY(picked.row)}
              width={cellW - 0.8} height={cellH - 0.8} />
          )}
        </svg>
        {pickedText === undefined ? null : (
          <div className="mi-cockpit-drawer__bar-tip" data-heat-tooltip={`${picked!.row}:${picked!.column}`}
            style={tipLeftPct < 50
              ? { left: `${tipLeftPct}%`, marginLeft: '12px' }
              : { right: `${100 - tipLeftPct}%`, marginRight: '12px' }}>
            <span>{pickedText.band}</span>
            <time>{pickedText.time}</time>
            <span>{pickedText.amount}</span>
          </div>
        )}
      </div>
      <p className="mi-cockpit-drawer__sr-only" aria-live="polite" data-cockpit-heat-readable>
        {pickedText === undefined ? '' : `${pickedText.band} · ${pickedText.time} · ${pickedText.amount}`}
      </p>
      {/* 图例：三档金额范围 + 方向说明 + 空格的含义。 */}
      {chrome ? (
        <div className="mi-cockpit-drawer__legend" data-cockpit-legend="heatmap">
          <span className="mi-cockpit-drawer__legend-prefix">{text.heatmapLegendPrefix}</span>
          <span><i data-swatch="l1" />{`≤${usd(p60)}`}</span>
          <span><i data-swatch="l2" />{`${usd(p60)}–${usd(p88)}`}</span>
          <span><i data-swatch="l3" />{`≥${usd(p88)}`}</span>
          <span className="mi-cockpit-drawer__legend-note">{text.heatmapLegendBrighter}</span>
          <span className="mi-cockpit-drawer__legend-note">{text.heatmapLegendEmpty}</span>
        </div>
      ) : null}
    </div>
  )
}
