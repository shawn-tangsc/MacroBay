/** 看板金额的统一格式化：十亿以上两位小数的 $xB，否则取整的 $xM。无法表示的数值不编造，返回空串。 */
export function formatDashboardNotional(value: number): string {
  if (!Number.isFinite(value)) return ''
  const billion = value / 1e9
  return billion >= 1 ? `$${billion.toFixed(2)}B` : `$${(value / 1e6).toFixed(0)}M`
}
