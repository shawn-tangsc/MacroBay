/**
 * 信号唤起的**兜底去重窗**（用户 2026-12-10 选的方案 3，Chief 2026-12-10 派）。
 *
 * 主判据是市场状态那条线的**状态机**（一次突破只报一次、回区间内再出来才算下一次）；
 * 这一层只防「反复进出但幅度很小」那种抖动：**同一规则、同一资产 60 分钟内只唤起一次分析**。
 *
 * 三条边界（Chief 定）：
 * 1. 只管「要不要唤起分析」——**不动**已有的 2 小时通知合并窗，**不动**账本唯一键；
 * 2. 被挡的那次**不跑分析**，但要在触发台账留具名原因 `market-state-cooldown`（可查、不推送）；
 * 3. 窗口从**上一次真的唤起**算起（`queued` 行），被挡的行不刷新窗口——否则一直抖动就永远不唤起。
 */
export const signalWakeCooldownPolicy = Object.freeze({
  /** 同一规则同一资产的唤起窗口。 */
  windowMs: 60 * 60 * 1000,
  reasonCode: 'market-state-cooldown'
})

export type SignalWakeLedgerRow = Readonly<{
  triggerKey: string
  decision: string
  createdAt: string
}>

/**
 * 这一刻该不该唤起。`rows` 是同一事件组里这条触发键的账本行（顺序不限）。
 *
 * 只认 `queued`（真的唤起过）的行；`skipped`/`refused` 不算——被挡的那次没花出分析，
 * 不该把窗口往后推。
 */
export function decideSignalWake(input: Readonly<{
  triggerKey: string
  now: string
  rows: readonly SignalWakeLedgerRow[]
}>): Readonly<{ wake: true }> | Readonly<{ wake: false; reasonCode: string; lastWakeAt: string }> {
  const nowMs = Date.parse(input.now)
  let last: string | undefined
  for (const row of input.rows) {
    if (row.triggerKey !== input.triggerKey || row.decision !== 'queued') continue
    if (last === undefined || Date.parse(row.createdAt) > Date.parse(last)) last = row.createdAt
  }
  if (last === undefined) return { wake: true }
  // 时钟回拨/坏时间：按「没有可用上一次」处理，宁可多叫一次也不永久静默。
  if (!Number.isFinite(nowMs) || !Number.isFinite(Date.parse(last))) return { wake: true }
  if (nowMs - Date.parse(last) < signalWakeCooldownPolicy.windowMs) {
    return { wake: false, reasonCode: signalWakeCooldownPolicy.reasonCode, lastWakeAt: last }
  }
  return { wake: true }
}
