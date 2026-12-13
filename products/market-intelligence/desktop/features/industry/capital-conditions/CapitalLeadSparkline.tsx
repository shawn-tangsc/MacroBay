import type { LeadPoint } from './capitalLeadReadings'

/**
 * 行内迷你走势（用户 2026-12-13 选方案 A，按界面设计原型 a-*）：96×22 的无轴折线，
 * 90 天窗口、末点 = 该行「截至」那天。
 *
 * 三条口径写在结构里，不靠样式兜：
 * 1. **各行走势独立缩放**（每行自己取 min/max）：只比形状（往上还是往下），不跨行比高低；
 * 2. **只有 ≥2 个点才画**：点不成线时不画线、不画点、不画空框（调用方那一格留空）；
 * 3. **末点日期跟着数据走**：日元这类滞后几天的行，末点就是行内写的那天，不是「今天」。
 *
 * 高度 22 与行高 32 同一行，不撑高卡片；SVG 绝对不参与布局。
 */
export function CapitalLeadSparkline(props: Readonly<{
  points: readonly LeadPoint[]
  /** 读屏名：这一行 + 「近 90 天走势」。 */
  ariaLabel: string
}>): React.ReactElement | null {
  const points = props.points
  if (points.length < 2) return null
  const values = points.map((point) => point.value)
  let low = Math.min(...values)
  let high = Math.max(...values)
  // 一条水平线也要落在中间：上下各让 0.5，免得贴顶/贴底。
  if (high === low) {
    high += 0.5
    low -= 0.5
  }
  const width = 100
  const height = 24
  const pad = 2.5
  const coords = points.map((point, index) => {
    const x = (index / (points.length - 1)) * width
    const y = pad + ((high - point.value) / (high - low)) * (height - pad * 2)
    return `${x.toFixed(2)},${y.toFixed(2)}`
  })
  const last = coords[coords.length - 1]!.split(',')
  return <svg className="mi-capital-conditions__lead-row-trend-svg" viewBox={`0 0 ${String(width)} ${String(height)}`}
    preserveAspectRatio="none" role="img" aria-label={props.ariaLabel}>
    <polyline points={coords.join(' ')} fill="none" stroke="var(--mi-dashboard-chart-dxy)" strokeWidth={1.5}
      strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    <circle cx={last[0]} cy={last[1]} r={1.4} fill="var(--mi-dashboard-chart-dxy)" />
  </svg>
}
