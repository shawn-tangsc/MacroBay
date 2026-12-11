import type { DatabaseSync } from 'node:sqlite'

import { setWebBackfillGroupName } from './marketCalendarWebBackfill'
import type { EvidenceGroupRequest } from './calendarEvidenceGroup'

/**
 * **手动派单才建群**（用户 2026-12-11「一件事一个群」；架构师定的落点）。
 *
 * 从 `marketCalendarManualBackfill` 抽出来（那个文件已过 500 行、不许再长）：
 * 入队成功之后请主 Bot 建群，成功就把群名写到**这次派出的共识行**上。
 *
 * 三条边界（验收会盯）：
 * 1. **旁路**：建群失败/回执解析不出 → 只记一行具名日志（带原因），任务照常取数落库，
 *    绝不许把一次已经入队的取证判成失败；
 * 2. 只给共识行写 `group_name`：「值在群里」说的是值，时刻/官网进的是另一张表；
 * 3. 一次派单只建一个群（「补今天缺的」那一批也只一个），不许按行建——否则一小时能积出几十个群。
 */

/** 「请主 Bot 建群」的入口。三态与 `GROUP:` 回执解析在 `calendarEvidenceGroup` 那一处（协议不另造）。 */
export type ManualEvidenceGroupPort =
  (input: Readonly<{ eventName?: string; nowMs: number }>) => Promise<EvidenceGroupRequest>

/** 日志口：与后台作业同一个形状（没接就静默——本来也只有旁路会写）。 */
export type ManualBackfillLogFn = (level: 'info' | 'warn', event: string, fields?: Record<string, unknown>) => void

/** 这一单派出去的条目（只取建群要用的三段：派什么、哪条事件）。 */
export type EvidenceGroupQueuedRow = Readonly<{
  item: 'consensus' | 'release-time' | 'official-source'
  countryCode: string
  metricKey: string
  periodKey: string
}>

export type AttachEvidenceGroupInput = Readonly<{
  requestGroup?: ManualEvidenceGroupPort
  log?: ManualBackfillLogFn
  now: Date
  /** 群名用的显示名（那一行源给的标题）；拿不到就走时分兜底，不拿 `metricKey` 拼给读者看。 */
  eventName?: string
}>

/**
 * 请主 Bot 建群并把群名写进这一单的共识行。
 *
 * 没接入口 → `undefined`（`not-requested` 的语义：装配处没接线不算失败，也不建群）。
 * 这一单一条值都没派（只查时刻/官网）→ 也不建群：群里没人在等一个值。
 */
export async function attachEvidenceGroup(
  database: DatabaseSync,
  queued: readonly EvidenceGroupQueuedRow[],
  input: AttachEvidenceGroupInput
): Promise<EvidenceGroupRequest | undefined> {
  if (input.requestGroup === undefined) return undefined
  const consensusKeys = queued.filter((entry) => entry.item === 'consensus')
    .map((entry) => `${entry.countryCode}|${entry.metricKey}|${entry.periodKey}`)
  if (consensusKeys.length === 0) return undefined
  const outcome = await input.requestGroup({
    ...(input.eventName === undefined ? {} : { eventName: input.eventName }), nowMs: input.now.getTime() })
  if (outcome.state === 'created') {
    for (const valueKey of consensusKeys) {
      setWebBackfillGroupName(database, { valueKey, measure: 'consensus', groupName: outcome.groupName })
    }
    input.log?.('info', 'macro-calendar.evidence-group.created', {
      groupName: outcome.groupName, rows: consensusKeys.length })
    return outcome
  }
  // 旁路失败：一行日志说清原因，取证照常跑（队列行在上一句已经入队了）。
  input.log?.('warn', 'macro-calendar.evidence-group.unavailable', {
    reason: outcome.state === 'unavailable' ? outcome.reason : 'not-requested', rows: consensusKeys.length })
  return outcome
}
