/**
 * 产品详情页的 token 计数读法（B2b-2b：随业务详情页留在产品；壳殿那份在 `shell/agent-hall/usage`）。
 * `formatTokenCount`：`<1000` 整数、`≥1000` 用 `k` 保留一位小数。
 */
export function formatTokenCount(value: number): string {
  if (!Number.isFinite(value) || value < 0) return ''
  return value < 1000 ? String(Math.round(value)) : `${(value / 1000).toFixed(1)}k`
}
