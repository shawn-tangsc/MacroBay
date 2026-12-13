import type { LeadChart } from './capitalLeadReadings'

/**
 * 「外部资金条件」的两张小折线（用户 2026-12-13 方案 C）。
 *
 * 只画有 ≥2 个点的序列；点不成线时不画线、不画点、不画空框（由调用方决定不渲染）。
 * 栅格与卡内其它图同缘：容器宽度就是内容区宽度（卡边 +12 到 −12），绘图区左右各留 0；
 * 数值坐标用 `viewBox` 归一化，描边用 `vector-effect` 保持 1.5px，不会被横向拉伸变粗。
 */
export function CapitalLeadChart(props: Readonly<{
  chart: LeadChart
  /** 系列 → 那条线的可读名（读屏与图例用）。 */
  labelOf: (id: string) => string
  /** 纵轴两端刻度的写法（bp 差 / 百万美元）。 */
  formatTick: (value: number) => string
}>): React.ReactElement {
  const points = props.chart.series.flatMap((series) => series.points.map((point) => point.value))
  const maximum = Math.max(...points)
  const minimum = Math.min(...points)
  // 全平（差值为 0）：给一根居中的直线，刻度标 0——不是「没有数据」。
  const top = maximum === minimum ? maximum + 1 : maximum
  const bottom = maximum === minimum ? minimum - 1 : minimum
  const span = top - bottom
  const xOf = (index: number, count: number): number => (count <= 1 ? 0 : (index / (count - 1)) * 1000)
  const yOf = (value: number): number => ((top - value) / span) * 100
  const dates = props.chart.series[0]?.points.map((point) => point.date) ?? []
  const firstDate = dates[0] ?? ''
  const lastDate = dates[dates.length - 1] ?? ''
  return <div className="mi-capital-conditions__lead-chart">
    <svg className="mi-capital-conditions__lead-chart-svg" viewBox="0 0 1000 100" preserveAspectRatio="none"
      role="img" aria-label={props.chart.series.map((series) => props.labelOf(series.id)).join(' / ')}>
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
    <span className="mi-capital-conditions__lead-chart-date" data-date="first">{firstDate.slice(5)}</span>
    <span className="mi-capital-conditions__lead-chart-date" data-date="last">{lastDate.slice(5)}</span>
  </div>
}
