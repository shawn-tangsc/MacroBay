import type { WorkLogMonitor } from '../../../../service/intelligence/store/workLogReader'

/**
 * 殿读**兜底监看**（`payload.monitor`，用户 2026-12-14）的三处投影，一处实现：
 *
 * | 位置 | 取什么 | 没有 monitor 时 |
 * | --- | --- | --- |
 * | 列表 / 详情药丸 | `stalled` →「停住了」、`active`→「进行中」 | 沿用记录终态（一个像素都不变） |
 * | 列表第二行原因 | `monitor.reason` 原文（完整、不截断） | 保持现在的显示 |
 * | 详情「最后进展」 | 仅 `running` 的行：`lastProgressAt` + `active` 时那句「为什么算进展」 | 整行不出现 |
 *
 * 三条边界：
 * 1. **只对还在跑的行读监看**：记录已是终态时，上一轮写回的 `active` 是旧快照，不许把
 *    「已完成」盖成「进行中」，也不许在「已完成」下面说「有人在写」——收口路径会把 running
 *    期间写下的 monitor 整块复制进终态记录（界面设计 2026-12-14 指出的真形状）；
 *    药丸与「最后进展」用同一个 `itemStatus === 'running'` 判断；
 * 2. `settled` 不另造词，一律退回记录终态——殿上不出现第三种「已完成感」；
 * 3. 平台没写 `progressReason`：`active` 时 `monitor.reason` 就是那句解释；`stalled` 时
 *    `monitor.reason` 讲的是「为什么算停住」，不是进展解释，所以那一行只给时刻，不硬塞。
 */
export type MonitorPillState = 'active' | 'stalled'

export function monitorPillStateOf(input: Readonly<{
  /** 这一行记录自己的状态（`running` 才允许被监看改写）。 */
  itemStatus: string
  monitor?: WorkLogMonitor
}>): MonitorPillState | undefined {
  if (input.itemStatus !== 'running' || input.monitor === undefined) return undefined
  if (input.monitor.state === 'stalled') return 'stalled'
  if (input.monitor.state === 'active') return 'active'
  return undefined
}

/**
 * 列表第二行的那句原因：只给「停住」的行，取 `monitor.reason` **原文**。
 * 不截断、不转述——放不下时由 `hallSecondLineOf` 压对象，原因永远完整。
 */
export function monitorReasonOf(input: Readonly<{
  itemStatus: string
  monitor?: WorkLogMonitor
}>): string {
  if (monitorPillStateOf(input) !== 'stalled') return ''
  return input.monitor?.reason.trim() ?? ''
}

/**
 * 详情「最后进展」：时刻必有，解释只在 `active` 时给（`monitor.reason` 就是「为什么算进展」）。
 * `lastProgressAt` 缺失或解析不出 → 整行不出现，不写「暂无」、不拿别的时刻顶替。
 */
export function lastProgressOf(input: Readonly<{
  /** 这一行记录自己的状态（只对 `running` 的行给这一行，终态保持原有显示）。 */
  itemStatus: string
  monitor?: WorkLogMonitor
}>): Readonly<{ at: string; reason: string }> | undefined {
  if (input.itemStatus !== 'running') return undefined
  const at = input.monitor?.lastProgressAt.trim() ?? ''
  if (at === '') return undefined
  const reason = input.monitor?.state === 'active' ? input.monitor.reason.trim() : ''
  return Object.freeze({ at, reason })
}
