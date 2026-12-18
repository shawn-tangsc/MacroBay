import type { CockpitExtraState, CockpitLiquidationOrderView } from './cockpitExtraData'
import type { CockpitDrawerText } from './cockpitText'

/**
 * 强平判定那一行（2026-12-09 定，2026-12-10 从独立段挪进抽屉页头）：
 * `近 24 小时：N 次 · 最大单笔 $X` —— 未命中写 `0 次`，读不到写「未接」，不写 0 次冒充。
 *
 * 次数与最大单笔都从最近 100 条爆仓样本（`liquidationOrders`）按 24 小时窗口真算。
 * 独立成文件是因为它现在只有一个调用点（抽屉页头），但仍是**唯一实现**：
 * 段里、页头里各写一段判据，就会对同一批样本给出两个结论。
 */
export function cockpitVerdictLine(
  orders: CockpitExtraState<readonly CockpitLiquidationOrderView[]> | undefined,
  text: CockpitDrawerText,
  nowMs: number = Date.now()
): string | undefined {
  if (orders === undefined) return undefined
  if (orders.state === 'empty') return text.verdictZero
  // 读不到与「确实没有」是两件事：前者写未接，后者写 0 次。
  if (orders.state !== 'available') return text.notConnected
  const since = nowMs - 24 * 60 * 60 * 1000
  const rows = orders.value.filter((row) => {
    const at = Date.parse(row.createdAt)
    return Number.isFinite(at) && at >= since
  })
  if (rows.length === 0) return text.verdictZero
  const max = Math.max(...rows.map((row) => row.volUsd))
  return text.verdictHit
    .replace('{count}', String(rows.length))
    .replace('{max}', `$${max >= 1e6 ? `${(max / 1e6).toFixed(1)}M` : `${(max / 1e3).toFixed(1)}K`}`)
}
