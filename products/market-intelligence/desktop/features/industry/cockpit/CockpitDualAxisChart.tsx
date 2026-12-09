import { useEffect, useRef, useState } from 'react'

import type { OpenInterestWindow } from '../../../../contracts/openInterestHistory'
import { significantPercent } from './cockpitCardData'

/**
 * 持仓名义额 + 资金费率的双轴时间序列（2026-12-08 抽屉第 4 阶段第 2 段）。
 *
 * 两条线一张图，两个轴：
 * - **橙线＝持仓名义额**，走左轴（美元）；
 * - **紫线＝资金费率**，走右轴（%/8h），可以正负，零点必须在轴上（不然「谁在付钱」会被画反）。
 *
 * 这一层是纯展示：数据由宿主一次读好传进来（页面那两行用的是同一份），抽屉不再自己发请求。
 * 两腿任一读不到就整段写「未接」，不画半张图——半张图会让人以为另一条是 0。
 */
export type CockpitDualAxisChartProps = Readonly<{
  oi: readonly Readonly<{ observedAt: string; notionalUsd: number }>[]
  funding: readonly Readonly<{ observedAt: string; ratePercent: number }>[]
  window: OpenInterestWindow
  /** 缺口句与两条线的名字，全部走文案。 */
  text: Readonly<{ notConnected: string; oiLabel: string; fundingLabel: string }>
  height?: number
}>

/**
 * 右侧留白 74：末端两个现值写在**绘图区之外**的这条带子里，压不到曲线上；
 * 值本身 `text-anchor:end` 停在 `width - 8`，与画布右缘永远留 ≥8px（2026-12-09 真机：贴边被裁）。
 */
/**
 * 轴标签的留白（用户 2026-12-09 真机：左右轴数字被挤出画布，左边只剩 `3B/3B/2B` 的字尾）。
 * 左 40 够 `$6.4B`、右 44 够 `+0.01%`，标签与绘图区之间各留 8。
 */
const PADDING = Object.freeze({ left: 40, right: 56, top: 10, bottom: 18 })

/** 末端现值与画布右缘的最小边距，和上面那条右留白一起管「不贴边」。 */
const AXIS_VALUE_MARGIN = 8

/** 两个末端值之间至少留这么多像素，否则费率和 OI 会叠成一行读不清。 */
const AXIS_VALUE_GAP = 12

/**
 * 量不到容器时的兜底宽度：静态渲染与首帧用。
 *
 * 原来这里写死 768——抽屉 800 宽时对得上，窄一档就整幅越出（界面设计 2026-12-09 拒签第 4 条）。
 * 现在按容器实测宽度算，与持仓图同一套做法：量到的框就是坐标系，看不到就不缩。
 */
export const DUAL_AXIS_FALLBACK_WIDTH = 768

export function CockpitDualAxisChart(props: CockpitDualAxisChartProps): React.JSX.Element {
  const height = props.height ?? 160
  const host = useRef<HTMLDivElement | null>(null)
  const [measured, setMeasured] = useState(0)
  useEffect(() => {
    const node = host.current
    if (node === null) return
    const measure = (): void => { setMeasured(Math.round(node.clientWidth)) }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => { observer.disconnect() }
  }, [])
  const oiAll = props.oi.filter((point) => Number.isFinite(point.notionalUsd) && point.notionalUsd > 0)
  const fundingAll = props.funding.filter((point) => Number.isFinite(point.ratePercent))
  if (oiAll.length < 2 || fundingAll.length < 2) {
    return <p className="mi-cockpit-drawer__gap">{props.text.notConnected}</p>
  }

  /**
   * **两条线必须同窗**（2026-12-09 真机）：橙线只在最右边一小段出现，就是持仓序列比费率序列短，
   * 各自按自己的首末点铺开、再按并集做时间轴，短的只能占一段。
   * 这里取两条序列时间范围的**交集**：交点为空就整段写未接（两条线没有共同读数的时段，
   * 画在一起只会让人以为它们同一段）。
   */
  const oiTimes = oiAll.map((point) => Date.parse(point.observedAt)).filter(Number.isFinite)
  const fundingTimes = fundingAll.map((point) => Date.parse(point.observedAt)).filter(Number.isFinite)
  if (oiTimes.length === 0 || fundingTimes.length === 0) {
    return <p className="mi-cockpit-drawer__gap">{props.text.notConnected}</p>
  }
  const start = Math.max(Math.min(...oiTimes), Math.min(...fundingTimes))
  const end = Math.min(Math.max(...oiTimes), Math.max(...fundingTimes))
  const span = end - start
  if (!(span > 0)) return <p className="mi-cockpit-drawer__gap">{props.text.notConnected}</p>
  const within = <T extends { observedAt: string }>(point: T): boolean => {
    const at = Date.parse(point.observedAt)
    return Number.isFinite(at) && at >= start && at <= end
  }
  const oi = oiAll.filter(within)
  const funding = fundingAll.filter(within)
  if (oi.length < 2 || funding.length < 2) {
    return <p className="mi-cockpit-drawer__gap">{props.text.notConnected}</p>
  }

  const width = measured > 0 ? measured : DUAL_AXIS_FALLBACK_WIDTH
  const innerWidth = width - PADDING.left - PADDING.right
  const innerHeight = height - PADDING.top - PADDING.bottom
  const x = (instant: string): number => PADDING.left + ((Date.parse(instant) - start) / span) * innerWidth

  const oiValues = oi.map((point) => point.notionalUsd)
  const oiLow = Math.min(...oiValues)
  const oiHigh = Math.max(...oiValues)
  const oiSpan = oiHigh > oiLow ? oiHigh - oiLow : 1
  const yOi = (value: number): number => PADDING.top + (1 - (value - oiLow) / oiSpan) * innerHeight

  // 费率轴：**零点必须在轴上**，正负两侧等比例，否则零线位置会随数据漂。
  const fundingValues = funding.map((point) => point.ratePercent)
  const fundingMagnitude = Math.max(Math.abs(Math.min(...fundingValues)), Math.abs(Math.max(...fundingValues)), 1e-9)
  const yFunding = (value: number): number =>
    PADDING.top + (0.5 - (value / (fundingMagnitude * 2))) * innerHeight

  const path = (points: readonly { at: string; y: number }[]): string =>
    points.map((point, index) => `${index === 0 ? 'M' : 'L'}${x(point.at).toFixed(1)} ${point.y.toFixed(1)}`).join(' ')

  const oiPath = path(oi.map((point) => ({ at: point.observedAt, y: yOi(point.notionalUsd) })))
  const fundingPath = path(funding.map((point) => ({ at: point.observedAt, y: yFunding(point.ratePercent) })))
  const lastOi = oi[oi.length - 1]!
  const lastFunding = funding[funding.length - 1]!

  // 两个末端值各自的落点：先各贴自己那条线的末端，再保证两者不叠在一起（近到 12px 以内时把费率那行推开）。
  const labelX = width - AXIS_VALUE_MARGIN
  const oiLabelY = clampY(yOi(lastOi.notionalUsd) + 4, height)
  const rawFundingY = clampY(yFunding(lastFunding.ratePercent) + 4, height)
  const fundingLabelY = Math.abs(rawFundingY - oiLabelY) < AXIS_VALUE_GAP
    ? clampY(oiLabelY + (rawFundingY >= oiLabelY ? AXIS_VALUE_GAP : -AXIS_VALUE_GAP), height)
    : rawFundingY

  const axisText = 'mi-cockpit-drawer__dual-axis-label'
  const fundingTick = (value: number): string =>
    `${value < 0 ? '−' : '+'}${significantPercent(Math.abs(value))}%`

  return (
    <div className="mi-cockpit-drawer__chart-box" ref={host} data-cockpit-dual-axis-box="1">
    <svg
      className="mi-cockpit-drawer__chart" role="img" width="100%" height={height}
      viewBox={`0 0 ${width} ${height}`} aria-label={`${props.text.oiLabel} / ${props.text.fundingLabel}`}
      data-cockpit-dual-axis="1" data-window={props.window}
      data-span-from={new Date(start).toISOString()} data-span-to={new Date(end).toISOString()}>
      {/* 左轴：持仓名义额的三个刻度（自己一把尺子，单位美元）。 */}
      {[oiHigh, oiLow + (oiHigh - oiLow) * 0.66, oiLow + (oiHigh - oiLow) * 0.33, oiLow].map((value, index) => (
        <text key={`oi-${index}`} x={PADDING.left - 6} y={yOi(value) + 3} textAnchor="end"
          className={axisText} data-axis-tick="oi">{compactUsd(value)}</text>
      ))}
      {/* 右轴：费率的三个刻度（零点在轴上，正负两侧等比例），读者能看出它是另一把尺子。 */}
      {[fundingMagnitude, 0, -fundingMagnitude].map((value, index) => (
        <text key={`funding-${index}`} x={width - PADDING.right + 6} y={yFunding(value) + 3} textAnchor="start"
          className={axisText} data-axis-tick="funding">{fundingTick(value)}</text>
      ))}
      {/* 费率零线：右轴的正负分界，画出来才能读「谁在付钱」。 */}
      <line
        x1={PADDING.left} x2={width - PADDING.right} y1={yFunding(0)} y2={yFunding(0)}
        className="mi-cockpit-drawer__zero" strokeWidth="1"
      />
      <path d={oiPath} className="mi-cockpit-drawer__oi-line" fill="none" strokeWidth="1.6" />
      <path d={fundingPath} className="mi-cockpit-drawer__funding-line" fill="none" strokeWidth="1.2" />
      {/* 末端标现值：贴在轴内侧右端（`text-anchor:end`），任何宽度下都不伸出 viewBox 被裁。
          费率与卡面同一口径：源值是小数速率，先 ×100 才是百分比，再按 4 位有效数字印。 */}
      {/* 持仓现值贴在**橙线末端**（用户 2026-12-09：它不该出现在费率刻度列里）。 */}
      <text x={x(lastOi.observedAt) - 4} y={oiLabelY} textAnchor="end"
        className="mi-cockpit-drawer__axis-value" data-cockpit-axis-value="oi">
        {compactUsd(lastOi.notionalUsd)}
      </text>
      <text x={labelX} y={fundingLabelY} textAnchor="end"
        className="mi-cockpit-drawer__axis-value" data-cockpit-axis-value="funding">
        {`${lastFunding.ratePercent < 0 ? '−' : '+'}${significantPercent(Math.abs(lastFunding.ratePercent))}%`}
      </text>
    </svg>
    {/* 图例：橙＝持仓名义额、紫＝资金费率（用户 2026-12-09 问「线都是什么意思」）。 */}
    <div className="mi-cockpit-drawer__legend" data-cockpit-legend="dual-axis">
      <span><i data-swatch="oi" />{props.text.oiLabel}</span>
      <span><i data-swatch="funding" />{props.text.fundingLabel}</span>
    </div>
    </div>
  )
}

function compactUsd(value: number): string {
  const absolute = Math.abs(value)
  if (absolute >= 1e9) return `$${(absolute / 1e9).toFixed(2)}B`
  if (absolute >= 1e6) return `$${(absolute / 1e6).toFixed(1)}M`
  return `$${Math.round(absolute)}`
}

/** 末端值不许写出绘图区上下边（画布只有 `height` 高，超出去就被裁掉一半）。 */
function clampY(value: number, height: number): number {
  return Math.min(height - 4, Math.max(10, value))
}
