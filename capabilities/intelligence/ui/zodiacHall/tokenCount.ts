/**
 * 产品详情页的 token 计数读法（B2b-2b：随业务详情页留在产品；壳殿那份在 `shell/agent-hall/usage`）。
 * `formatTokenCount`：`<1000` 整数，之后按 1000 进位 `k` / `M` / `B`，保留两位小数。
 */
export function formatTokenCount(value: number): string {
  if (!Number.isFinite(value) || value < 0) return ''
  const rounded = Math.round(value)
  if (rounded < 1000) return String(rounded)
  const units = ['k', 'M', 'B'] as const
  let unitIndex = 0
  let scaled = value / 1000
  while (unitIndex < units.length - 1 && Number(scaled.toFixed(2)) >= 1000) {
    scaled /= 1000
    unitIndex++
  }
  return `${scaled.toFixed(2)}${units[unitIndex]}`
}
