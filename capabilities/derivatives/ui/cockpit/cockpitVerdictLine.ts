import type { CockpitExtraState, CockpitLiquidationOrderView } from './cockpitExtraData'
import type { CockpitDrawerText } from './cockpitText'

/**
 * 强平判定那一行（2026-12-09 定，2026-12-10 从独立段挪进抽屉页头）：
 * `近 24 小时：N 次 · 最大单笔 $X` —— 未命中写 `0 次`，读不到写「未接」，不写 0 次冒充。
 *
 * 次数与最大单笔都从最近 100 条爆仓样本（`liquidationOrders`）按 24 小时窗口真算。
 * 唯一实现在 `cockpitVerdictCounts`；这里只把结果拼成句子，详情页顶栏直接读结构化结果。
 */
export type CockpitVerdictCounts =
  | Readonly<{ state: 'unreadable' }>
  | Readonly<{ state: 'zero' }>
  | Readonly<{ state: 'hit'; count: number; maxUsd: number }>

export function cockpitVerdictCounts(
  orders: CockpitExtraState<readonly CockpitLiquidationOrderView[]> | undefined,
  nowMs: number = Date.now()
): CockpitVerdictCounts {
  if (orders === undefined) return { state: 'unreadable' }
  if (orders.state === 'empty') return { state: 'zero' }
  // 读不到与「确实没有」是两件事：前者写未接，后者写 0 次。
  if (orders.state !== 'available') return { state: 'unreadable' }
  const since = nowMs - 24 * 60 * 60 * 1000
  const rows = orders.value.filter((row) => {
    const at = Date.parse(row.createdAt)
    return Number.isFinite(at) && at >= since
  })
  if (rows.length === 0) return { state: 'zero' }
  const maxUsd = Math.max(...rows.map((row) => row.volUsd))
  return { state: 'hit', count: rows.length, maxUsd }
}

export function cockpitVerdictLine(
  orders: CockpitExtraState<readonly CockpitLiquidationOrderView[]> | undefined,
  text: CockpitDrawerText,
  nowMs: number = Date.now()
): string | undefined {
  if (orders === undefined) return undefined
  const counts = cockpitVerdictCounts(orders, nowMs)
  if (counts.state === 'unreadable') return text.notConnected
  if (counts.state === 'zero') return text.verdictZero
  return text.verdictHit
    .replace('{count}', String(counts.count))
    .replace('{max}', `$${counts.maxUsd >= 1e6 ? `${(counts.maxUsd / 1e6).toFixed(1)}M` : `${(counts.maxUsd / 1e3).toFixed(1)}K`}`)
}
