import { useEffect, useRef, useState } from 'react'

import type { CockpitExtraProps } from './cockpitExtraData'
import type { CockpitDrawerText } from './cockpitText'
import { shortClock, stateLine, usd } from './cockpitExtrasFormat'

/**
 * ① 爆仓历史柱：多单在下、空单在上，同一条美元轴上比。
 *
 * 2026-12-09 用户真机连报三次，这里一次补齐：
 * 1. **纵轴**：零线居中且明显，上下各两档（`$40.0M / $20.0M / $0 / −$20.0M / −$40.0M`），
 *    刻度值由峰值算（1/2/5 × 10^k），不写死；刻度文字 12px、次要色；
 * 2. **横轴**：首 / 中 / 末三个时刻 `MM-DD HH:mm`（去年份与时区），相邻标签留 ≥8px，
 *    放不下就少标中间那个；
 * 3. **悬停读数**：吸附最近一柱、高亮它，浮层给 `时刻 · 空单爆仓 $X · 多单爆仓 $Y · 合计 $Z`，
 *    浮层放在柱子的另一侧；键盘可 Tab 聚焦、方向键换柱、Home/End 跳两端、Esc 清除；
 * 4. **高度按内容定**：SVG 按容器**实测宽度**画（`viewBox` 宽度＝元素宽度），不再用
 *    `width:100% + 固定高`——那会让 720 宽的画布被缩进 400 宽的栏里，上下各留一条空白，
 *    字号也被一起缩掉（用户 2026-12-09：「字也太小了」「下面还留一大块空白」）。
 *
 * 这个文件原来与另外两块挤在 `CockpitDrawerExtras.tsx` 里；加两轴与浮层会把它顶过 500 行，
 * 所以柱图单独成文件，金额格式化器搬进 `cockpitExtrasFormat.ts`（三块共用一份写法）。
 */
export function CockpitLiquidationBars({ extras, text, formatTime, caption = true, fillHeight = false }: Readonly<{
  extras: CockpitExtraProps
  text: CockpitDrawerText
  formatTime: (instant: string, precision?: 'minute' | 'second') => string
  /** 详情页自带脚注，传 false 不再重复渲染旧脚注。 */
  caption?: boolean
  /** 详情页让图按内容区实测高度重画（撑满面板）；旧抽屉保持固定高度。 */
  fillHeight?: boolean
}>): React.JSX.Element {
  const bars = extras.liquidationBars
  const missing = stateLine(bars, text)
  if (missing !== null || bars.state !== 'available') {
    return <p className="mi-cockpit-drawer__gap" data-cockpit-gap="liquidation-bars">{missing ?? text.notConnected}</p>
  }
  const rows = [...bars.value].sort((left, right) => Date.parse(left.bucketAt) - Date.parse(right.bucketAt))
  return <LiquidationBarsChart rows={rows} text={text} formatTime={formatTime} caption={caption} fillHeight={fillHeight} />
}

const FALLBACK_HEIGHT = 148
/** 纵轴标签的左边距：12px 等宽下的 `−$40.0M` 要放得下，柱区从这里开始。 */
const PAD_LEFT = 62
/** 绘图区上下沿：上方留 8，下方给横轴时刻那一行。 */
const PAD_TOP = 8
const PAD_BOTTOM = 22
/** 还没量到容器宽度时先用这个（首帧一过就被实测值替换）。 */
const FALLBACK_WIDTH = 360

/** 数据到手之后才挂载：选中态是组件内部的，不许跟着三态切换来回丢。 */
function LiquidationBarsChart({ rows, text, formatTime, caption, fillHeight }: Readonly<{
  rows: readonly Readonly<{ bucketAt: string; longUsd: number; shortUsd: number }>[]
  text: CockpitDrawerText
  formatTime: (instant: string, precision?: 'minute' | 'second') => string
  caption: boolean
  fillHeight: boolean
}>): React.JSX.Element {
  const frameRef = useRef<HTMLDivElement | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)
  const [measured, setMeasured] = useState<Readonly<{ width: number; height: number }>>({ width: 0, height: 0 })
  const [selected, setSelected] = useState<number | undefined>(undefined)

  // 按容器实测宽高画：宽度防整图缩放；详情页（fillHeight）按可用高度重画，撑满面板不拉大空白。
  useEffect(() => {
    const node = frameRef.current
    if (node === null) return
    const measure = (): void => {
      setMeasured({
        width: Math.round(node.clientWidth),
        height: fillHeight ? Math.round(node.clientHeight) : 0
      })
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => { observer.disconnect() }
  }, [fillHeight])

  const width = measured.width > 0 ? measured.width : FALLBACK_WIDTH
  const height = fillHeight && measured.height > 0 ? measured.height : FALLBACK_HEIGHT
  const peak = Math.max(...rows.map((row) => Math.max(row.longUsd, row.shortUsd)), 1)
  // 刻度按峰值取整：上下各两档 → 步长 = niceCeil(peak/2)，轴顶 = 2 步 ≥ 峰值。
  const step = niceCeil(peak / 2)
  const axisMax = step * 2
  const plotBottom = height - PAD_BOTTOM
  const mid = (PAD_TOP + plotBottom) / 2
  const half = (plotBottom - PAD_TOP) / 2 - 4
  const slot = (width - PAD_LEFT) / rows.length
  const barWidth = Math.max(1.5, slot - 2)
  const scale = (value: number): number => (value / axisMax) * half
  // 半高面板（详情右栏）图盒可能低于 90px：纵轴从 5 档自适应为 3 档（+max / 0 / −max），
  // 不裁刻度文字、不动横轴时刻与注释；≥90px 时保持原 5 档。
  const ticks = height < 90 ? [axisMax, 0, -axisMax] : [-2, -1, 0, 1, 2].map((factor) => factor * step)
  const label = (instant: string): string => shortClock(formatTime(instant, 'minute'))

  const row = selected === undefined ? undefined : rows[selected]
  const x = (index: number): number => PAD_LEFT + index * slot + (slot - barWidth) / 2
  /** 选中柱的中心（百分比）：浮层放在它的另一侧，不遮住正在读的那根。 */
  const anchorPct = selected === undefined ? 0 : ((x(selected) + barWidth / 2) / width) * 100
  const xTicks = clockTicks(rows, label, width)

  /**
   * 鼠标位置 → 柱序号。svg 的 viewBox 宽度就是元素宽度（1:1），但窗口里仍可能因为
   * `getBoundingClientRect` 与 CSS 宽有小差，所以照比例换算，不硬用 clientX。
   */
  const indexFromClientX = (clientX: number): number | undefined => {
    const node = svgRef.current
    if (node === null) return undefined
    const rect = node.getBoundingClientRect()
    if (!(rect.width > 0)) return undefined
    const local = ((clientX - rect.left) / rect.width) * width
    if (!(local >= PAD_LEFT) || local > width) return undefined
    return Math.max(0, Math.min(rows.length - 1, Math.floor((local - PAD_LEFT) / slot)))
  }

  const move = (delta: 1 | -1): void => {
    const next = selected === undefined ? (delta > 0 ? 0 : rows.length - 1) : selected + delta
    setSelected(Math.max(0, Math.min(rows.length - 1, next)))
  }

  const tooltip = row === undefined ? undefined : [
    formatBucketText(row.bucketAt, formatTime),
    `${text.barsTipShort} ${usd(row.shortUsd)}`,
    `${text.barsTipLong} ${usd(row.longUsd)}`,
    `${text.barsTipTotal} ${usd(row.shortUsd + row.longUsd)}`
  ]

  return (
    <div className="mi-cockpit-drawer__chart-box" ref={frameRef}>
      <div
        className="mi-cockpit-drawer__chart-focus"
        role="group"
        aria-label={text.anchorLiquidationBars}
        tabIndex={0}
        data-cockpit-bars-selected={selected === undefined ? undefined : String(selected)}
        onMouseMove={(event) => { setSelected(indexFromClientX(event.clientX)) }}
        onMouseLeave={() => { setSelected(undefined) }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') { setSelected(undefined); return }
          if (event.key === 'ArrowLeft') { event.preventDefault(); move(-1); return }
          if (event.key === 'ArrowRight') { event.preventDefault(); move(1); return }
          if (event.key === 'Home' || event.key === 'End') {
            event.preventDefault()
            setSelected(event.key === 'Home' ? 0 : rows.length - 1)
          }
        }}>
        <svg ref={svgRef} className="mi-cockpit-drawer__extras-chart" role="img"
          aria-label={text.anchorLiquidationBars} width={width} height={height}
          viewBox={`0 0 ${width} ${height}`}
          data-cockpit-extras="liquidation-bars" data-bars={rows.length} data-chart-width={width}>
          {/* 纵轴：零线画重一档；刻度数字 12px、次要色（对比度 ≥4.5:1）。 */}
          {ticks.map((value) => {
            const y = mid - scale(value)
            return <text key={`tick-${value}`} className="mi-cockpit-drawer__chart-tick" data-y-tick={value}
              x={PAD_LEFT - 8} y={y + 4} textAnchor="end">
              {value === 0 ? usd(0) : value < 0 ? `−${usd(value)}` : usd(value)}
            </text>
          })}
          <line x1={PAD_LEFT} x2={width} y1={mid} y2={mid} className="mi-cockpit-drawer__zero" strokeWidth="1.4" />
          {rows.map((entry, index) => {
            const left = x(index)
            const longH = scale(entry.longUsd)
            const shortH = scale(entry.shortUsd)
            return (
              <g key={entry.bucketAt} data-bar={entry.bucketAt}
                data-selected={index === selected ? 'true' : undefined}>
                <rect x={left} y={mid} width={barWidth} height={longH} className="mi-cockpit-drawer__bar-long" />
                <rect x={left} y={mid - shortH} width={barWidth} height={shortH} className="mi-cockpit-drawer__bar-short" />
              </g>
            )
          })}
          {/* 横轴：首 / 中 / 末三个时刻，`MM-DD HH:mm`。 */}
          {xTicks.map((tick) => (
            <text key={`clock-${tick.index}`} className="mi-cockpit-drawer__chart-tick" data-x-tick={tick.index}
              x={tick.x} y={height - 6} textAnchor={tick.anchor}>{tick.label}</text>
          ))}
        </svg>
        {tooltip === undefined ? null : (
          <div className="mi-cockpit-drawer__bar-tip" data-bar-tooltip={rows[selected!]!.bucketAt}
            style={anchorPct < 50
              ? { left: `${anchorPct}%`, marginLeft: '12px' }
              : { right: `${100 - anchorPct}%`, marginRight: '12px' }}>
            <time>{tooltip[0]}</time>
            <span>{tooltip[1]}</span>
            <span>{tooltip[2]}</span>
            <span>{tooltip[3]}</span>
          </div>
        )}
      </div>
      {/* 键盘读数的读屏版本：浮层是视觉的，读屏要听同一句话。 */}
      <p className="mi-cockpit-drawer__sr-only" aria-live="polite" data-cockpit-bars-readable>
        {tooltip === undefined ? '' : tooltip.join(' · ')}
      </p>
      {caption ? (
        <p className="mi-cockpit-drawer__extras-caption" data-extras-peak={Math.round(peak)}
          data-span-from={rows[0]!.bucketAt} data-span-to={rows[rows.length - 1]!.bucketAt}>
          {text.liquidationBarsPeak
            .replace('{value}', usd(peak))
            .replace('{count}', String(rows.length))
            .replace('{from}', formatTime(rows[0]!.bucketAt, 'minute'))
            .replace('{to}', formatTime(rows[rows.length - 1]!.bucketAt, 'minute'))}
        </p>
      ) : null}
    </div>
  )
}

/**
 * 横轴的三个时刻。首末各贴住绘图区两端，中间那格只在两侧留得下 ≥8px 时才画
 * （窄栏里宁可少一个刻度，也不许两个标签压在一起）。
 */
function clockTicks(
  rows: readonly Readonly<{ bucketAt: string }>[],
  label: (instant: string) => string,
  width: number
): readonly Readonly<{ index: number; x: number; anchor: 'start' | 'middle' | 'end'; label: string }>[] {
  const last = rows.length - 1
  const first = { index: 0, x: PAD_LEFT, anchor: 'start' as const, label: label(rows[0]!.bucketAt) }
  const final = { index: last, x: width, anchor: 'end' as const, label: label(rows[last]!.bucketAt) }
  if (last < 1) return [first]
  const middle = Math.floor(rows.length / 2)
  const middleText = label(rows[middle]!.bucketAt)
  const middleX = PAD_LEFT + (width - PAD_LEFT) / 2
  // 等宽 12px 下每个字符约 7.2px；两边各留 8px 才允许画中间那个。
  const halfText = (middleText.length * 7.2) / 2
  const fits = middleX - halfText - (PAD_LEFT + first.label.length * 7.2) >= 8
    && (width - final.label.length * 7.2) - (middleX + halfText) >= 8
  return fits
    ? [first, { index: middle, x: middleX, anchor: 'middle' as const, label: middleText }, final]
    : [first, final]
}

/** 悬停浮层里的时刻：`MM-DD HH:mm`（时区跟读者；年份与时区在段头写一次就够）。 */
function formatBucketText(instant: string, formatTime: (value: string, precision?: 'minute' | 'second') => string): string {
  return formatTime(instant, 'minute')
}

/** 轴上「好看」的值：1 / 2 / 5 × 10^k 里第一个不小于给定值的。 */
function niceCeil(value: number): number {
  if (!Number.isFinite(value) || !(value > 0)) return 1
  const magnitude = 10 ** Math.floor(Math.log10(value))
  for (const factor of [1, 2, 5, 10] as const) {
    if (value <= factor * magnitude) return factor * magnitude
  }
  return 10 * magnitude
}
