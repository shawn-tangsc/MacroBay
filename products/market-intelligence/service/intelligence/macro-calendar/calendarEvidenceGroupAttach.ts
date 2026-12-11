import type { DatabaseSync } from 'node:sqlite'

import { setWebBackfillGroupName } from './marketCalendarWebBackfill'
import type { EvidenceGroupRequest } from './calendarEvidenceGroup'

/**
 * **读者手动派单才建群，且一任务一群**（用户 2026-12-12：群是一任务一群，不是一批一群）。
 *
 * 从 `marketCalendarManualBackfill` 抽出来（那个文件已过 500 行、不许再长）：
 * 入队成功之后**每条值各建一个群**，群名写进各自那一行。
 *
 * 三条边界（验收会盯）：
 * 1. **旁路**：某一条建群失败/回执解析不出 → 只记一行具名日志（带原因），
 *    那条任务照常取数落库，绝不许把一次已经入队的取证判成失败；其余几条照常建。
 * 2. 只给共识行写 `group_name`：「值在群里」说的是值，时刻/官网进的是另一张表。
 * 3. 后台自动每 10 分钟那一拍**不建群**（开关在 `calendarEvidenceGroupPolicy` 一处）。
 */

/** 「请主 Bot 建群」的入口。三态与 `GROUP:` 回执解析在 `calendarEvidenceGroup` 那一处（协议不另造）。 */
export type ManualEvidenceGroupPort =
  (input: Readonly<{ eventName?: string; nowMs: number }>) => Promise<EvidenceGroupRequest>

/** 日志口：与后台作业同一个形状（没接就静默——本来也只有旁路会写）。 */
export type ManualBackfillLogFn = (level: 'info' | 'warn', event: string, fields?: Record<string, unknown>) => void

/** 这一单派出去的条目（只取建群要用的三段：派什么、哪条事件、显示名）。 */
export type EvidenceGroupQueuedRow = Readonly<{
  item: 'consensus' | 'release-time' | 'official-source'
  countryCode: string
  metricKey: string
  periodKey: string
  /** 那一行源给的显示名（群名用它，读者在侧栏看到的是这一串）。 */
  eventName?: string
}>

/** 一条任务要建的一个群：值是它自己那一行的身份，名字是它自己那条事件的显示名。 */
export type EvidenceGroupTask = Readonly<{ valueKey: string; eventName?: string }>

export type AttachEvidenceGroupInput = Readonly<{
  requestGroup?: ManualEvidenceGroupPort
  log?: ManualBackfillLogFn
  now: Date
}>

/**
 * 一条任务一个群：对每一条值各请一次建群，成功就把**它自己的**群名写进它那一行。
 *
 * 没接入口 → 空数组（`not-requested` 的语义：装配处没接线不算失败，也不建群）。
 * 这一单一条值都没派（只查时刻/官网）→ 也不建群：群里没人在等一个值。
 */
export async function attachEvidenceGroups(
  database: DatabaseSync,
  tasks: readonly EvidenceGroupTask[],
  input: AttachEvidenceGroupInput
): Promise<readonly EvidenceGroupRequest[]> {
  if (input.requestGroup === undefined) return Object.freeze([])
  const results: EvidenceGroupRequest[] = []
  for (const task of tasks) {
    const outcome = await input.requestGroup({
      ...(task.eventName === undefined ? {} : { eventName: task.eventName }), nowMs: input.now.getTime() })
    results.push(outcome)
    if (outcome.state === 'created') {
      setWebBackfillGroupName(database, { valueKey: task.valueKey, measure: 'consensus', groupName: outcome.groupName })
      input.log?.('info', 'macro-calendar.evidence-group.created', {
        groupName: outcome.groupName, objectKey: task.valueKey })
      continue
    }
    // 旁路失败：一行日志说清原因，这一条取证照常跑（队列行在入队那一步已经写好了）。
    input.log?.('warn', 'macro-calendar.evidence-group.unavailable', {
      reason: outcome.state === 'unavailable' ? outcome.reason : 'not-requested', objectKey: task.valueKey })
  }
  return Object.freeze(results)
}
