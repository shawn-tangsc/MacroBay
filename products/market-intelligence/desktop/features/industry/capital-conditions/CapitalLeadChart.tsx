import { useRef, useState } from 'react'

import { fillLabelParams } from '@platform/ui/components/textKeyParams'
import { placeFlowTooltip } from './capitalFlowTooltip'
import type { LeadChart } from './capitalLeadReadings'

/**
 * 「外部资金条件」的两张小折线（用户 2026-12-13 方案 C；同日用户提「鼠标移上去不能交互」）。
 *
 * 悬停交互与右列资金流图**同一套实现**：
 * - 定位复用 `placeFlowTooltip`（`@platform/ui/chart/tooltipPlacement` 那条横向翻边规则）；
 * - 浮层与十字线复用同一组类名（`__chart-tooltip` / `__chart-crosshair`），外观只有一处定义；
 * - 资金流图不支持键盘逐点移动（它的键盘可达版本是「查看逐日数据」那张表），这里保持一致不加，
 *   免得同一张卡里一个能按一个不能。
 *
 * 只有 ≥2 个点的序列才画；点不成线时不画线、不画点、不画空框。悬停浮层是绝对定位，
 * 出现与消失都不改变布局。
 */
export function CapitalLeadChart(props: Readonly<{
  chart: LeadChart
  /** 系列 → 那条线的可读名（读屏与浮层用）。 */
  labelOf: (id: string) => string
  /** 纵轴两端刻度的写法（bp 差 / 百万美元）。 */
  formatTick: (value: number) => string
  /** 浮层里那个值的写法（带单位），与刻度同一套数。 */
  formatValue: (value: number) => string
  /** 读屏摘要模板：`{from}` `{to}` 是窗口首末日，`{series}` 是每条线的「首值 → 末值」。 */
  summary: string
}>): React.ReactElement {
  const boxRef = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const [hover, setHover] = useState<Readonly<{ index: number; x: number; y: number; tooltipLeft: number; tooltipTop: number }> | null>(null)

  const points = props.chart.series.flatMap((series) => series.points.map((point) => point.value))
  const maximum = Math.max(...points)
  const minimum = Math.min(...points)
  const top = maximum === minimum ? maximum + 1 : maximum
  const bottom = maximum === minimum ? minimum - 1 : minimum
  const span = top - bottom
  const yOf = (value: number): number => ((top - value) / span) * 100
  const xOf = (index: number, count: number): number => (count <= 1 ? 0 : (index / (count - 1)) * 1000)
  // 两段序列可能各缺一天：日期取并集并按时间排，浮层对每条线各自查当天的值。
  const dates = [...new Set(props.chart.series.flatMap((series) => series.points.map((point) => point.date)))].sort()
  const valueAt = (series: LeadChart['series'][number], date: string): number | undefined =>
    series.points.find((point) => point.date === date)?.value

  const updateHover = (event: React.MouseEvent<HTMLElement>): void => {
    const box = boxRef.current?.getBoundingClientRect()
    // 绘图区从刻度槽之后开始：量 svg 自己的盒子，不去解析 CSS 变量。
    const plot = svgRef.current?.getBoundingClientRect()
    if (!box || !plot || plot.width <= 0 || dates.length === 0) return
    const xInPlot = Math.min(plot.width, Math.max(0, event.clientX - plot.left))
    const index = dates.length <= 1 ? 0 : Math.round((xInPlot / plot.width) * (dates.length - 1))
    const x = event.clientX - box.left
    const y = event.clientY - box.top
    setHover({ index, x, y, ...placeFlowTooltip({ x, y, boxWidth: box.width, boxHeight: box.height }) })
  }

  const hoveredDate = hover === undefined || hover === null ? undefined : dates[hover.index]

  /**
   * 读屏名（用户/Chief 2026-12-13）：这张图原先只念两条线的名字，窗口与首末值都没有；
   * 本卡其它图都带「从…到…、首值…末值」。摘要模板由文案表给，参数在这里填。
   */
  const ariaLabel = fillLabelParams(props.summary, {
    from: dates[0] ?? '',
    to: dates[dates.length - 1] ?? '',
    series: props.chart.series.map((series) => {
      const first = series.points[0]
      const last = series.points[series.points.length - 1]
      return `${props.labelOf(series.id)} ${first === undefined ? '—' : props.formatValue(first.value)} → ${last === undefined ? '—' : props.formatValue(last.value)}`
    }).join('；')
  })

  return <div className="mi-capital-conditions__lead-chart" ref={boxRef}
    onMouseMove={updateHover} onMouseLeave={() => setHover(null)}>
    <svg className="mi-capital-conditions__lead-chart-svg" ref={svgRef} viewBox="0 0 1000 100" preserveAspectRatio="none"
      role="img" aria-label={ariaLabel}>
      <line className="mi-capital-conditions__lead-chart-axis" x1="0" y1="0" x2="1000" y2="0" vectorEffect="non-scaling-stroke" />
      <line className="mi-capital-conditions__lead-chart-axis" x1="0" y1="100" x2="1000" y2="100" vectorEffect="non-scaling-stroke" />
      {props.chart.series.map((series, index) => <polyline key={series.id}
        className="mi-capital-conditions__lead-chart-line"
        data-series={series.id}
        data-tone={index === 0 ? 'primary' : 'secondary'}
        points={series.points.map((point, pointIndex) => `${String(xOf(pointIndex, series.points.length))},${String(yOf(point.value))}`).join(' ')}
        fill="none" vectorEffect="non-scaling-stroke" />)}
    </svg>
    <span className="mi-capital-conditions__lead-chart-tick" data-tick="top">{props.formatTick(maximum)}</span>
    <span className="mi-capital-conditions__lead-chart-tick" data-tick="bottom">{props.formatTick(minimum)}</span>
    <span className="mi-capital-conditions__lead-chart-date" data-date="first">{dates[0]?.slice(5) ?? ''}</span>
    <span className="mi-capital-conditions__lead-chart-date" data-date="last">{dates[dates.length - 1]?.slice(5) ?? ''}</span>
    {hover === null ? null : <>
      <div className="mi-capital-conditions__chart-crosshair" data-flow-crosshair="vertical" style={{ left: hover.x }} />
      <div className="mi-capital-conditions__chart-crosshair" data-flow-crosshair="horizontal" style={{ top: hover.y }} />
      <div className="mi-capital-conditions__chart-tooltip" data-flow-tooltip style={{ left: hover.tooltipLeft, top: hover.tooltipTop }}>
        <strong>{hoveredDate ?? ''}</strong>
        {props.chart.series.map((series) => {
          const value = hoveredDate === undefined ? undefined : valueAt(series, hoveredDate)
          return <span key={series.id}>
            <i data-series={series.id} />{props.labelOf(series.id)}
            <b>{value === undefined ? '—' : props.formatValue(value)}</b>
          </span>
        })}
      </div>
    </>}
  </div>
}
