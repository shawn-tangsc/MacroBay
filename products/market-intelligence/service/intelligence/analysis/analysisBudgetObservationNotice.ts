import { budgetObservation } from './analysisBudgetPolicy'

/**
 * 启动时那条明证：**额度观察窗开着，到哪一刻自动恢复**。
 *
 * 为什么要这一句：额度在观察期内被放开，不是新的默认行为；日志里没有它，下一个人会以为
 * 「分析不计额度」是设计如此（2026-12-09 用户要求观察真实调用量）。
 *
 * **只写真实存在的东西**：`budgetObservation` 的起止时刻。此前这里指向过一个环境变量
 * `ANALYSIS_BUDGET_MODE=enforce`，而那个开关已经没有任何额度决定在读——照它恢复不了，
 * 比没有更糟（Chief 2026-12-08 裁定）。
 *
 * 从 `analysisBudgetPolicy` 只**读**常量，不改它（那个文件归市场状态单写者）。
 */
export function budgetObservationNotice(): string {
  if (!budgetObservation.enabled) return 'analysis budget quotas enforced (no observation window)'
  return `analysis budget observation window ${budgetObservation.startsAtUtc} → ${budgetObservation.endsAtUtc}`
    + ` (numeric caps bypassed inside the window; dedupe, backoff and content checks unchanged;`
    + ` daily breaker ${budgetObservation.dailyBreaker})`
}
