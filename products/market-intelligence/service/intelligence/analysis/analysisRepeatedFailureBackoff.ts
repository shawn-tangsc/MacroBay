import type { AnalysisRun } from '../../../contracts/marketAnalysisContracts'

/**
 * 同一条规则连续失败 → 停下来（用户 2026-12-08：「不许这样刷」）。
 *
 * 现场：`signal.market-state.range-break-nasdaq` 从 21:5x 到 00:14 每 15 分钟失败一次，连续 8 条，
 * 失败明细上是一整屏「模型调用超时」。那不是模型在变好，是同一个坏运行被定时重放。
 *
 * 判据（纯函数，只在**入队前**问一次）：同一 `triggerKey` 最近 3 次运行的终态全是
 * `failed` / `invalid-output` / `cancelled`（没有一次成功），就不许再自动入队；
 * 读者手动点不受这条限制——手动是人的决定，不是定时器。
 *
 * 退避不是永久的：下一次**任何**成功（或人工处理后）自然满足不了这三条，自动恢复。
 */
const FAILED_STATUSES: ReadonlySet<string> = new Set(['failed', 'invalid-output', 'cancelled'])
const CONSECUTIVE = 3

export function repeatedFailureBackoffOf(
  runs: readonly Pick<AnalysisRun, 'triggerKey' | 'status' | 'queuedAt'>[],
  triggerKey: string
): boolean {
  const recent = runs
    .filter(run => run.triggerKey === triggerKey)
    .sort((left, right) => right.queuedAt.localeCompare(left.queuedAt))
    .slice(0, CONSECUTIVE)
  if (recent.length < CONSECUTIVE) return false
  return recent.every(run => FAILED_STATUSES.has(run.status))
}

/** 账本上的具名原因（读者可见文案在 `productText` 的 triggerStatus.reasons 里同键）。 */
export const REPEATED_FAILURE_BACKOFF_REASON = 'signal-repeated-failure-backoff'
