import type { DatabaseSync } from 'node:sqlite'

import { setWebBackfillGroupName } from '@capabilities/event-watch/browser'
import type { EvidenceTaskRecorder } from '../store/calendarEvidenceTaskRecord'
import type { AskOtherResult } from '@platform/ai/agent/capabilities/askBot'
import { GROUP_HOST_BOT } from '@platform/ai/agent/capabilities/group'
import { requestEvidenceGroup, type EvidenceGroupRequest } from './calendarEvidenceGroup'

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
  (input: Readonly<{ eventName?: string; periodKey?: string; nowMs: number }>) => Promise<EvidenceGroupRequest>

/** 日志口：与后台作业同一个形状（没接就静默——本来也只有旁路会写）。 */
export type ManualBackfillLogFn = (level: 'info' | 'warn', event: string, fields?: Record<string, unknown>) => void

/** 这一单派出去的条目（只取建群要用的三段：派什么、哪条事件、显示名）。 */
export type EvidenceGroupQueuedRow = Readonly<{
  item: 'consensus' | 'release-time' | 'official-source'
  countryCode: string
  metricKey: string
  periodKey: string
  /** 这一条的任务身份（`oxDivisionTaskKeyOf`）：任务链也用它，重放落回同一串。 */
  taskKey: string
  /** 那一行源给的显示名（群名用它，读者在侧栏看到的是这一串）。 */
  eventName?: string
}>

/** 一条任务要建的一个群：值是它自己那一行的身份，名字是它自己那条事件的显示名。 */
export type EvidenceGroupTask =
  Readonly<{ requestKey: string; valueKey: string; eventName?: string; periodKey?: string }>


/**
 * 平台那一侧的产品入口 → 这里的三态（Chief 2026-12-12 定，照 `a9045e6c7` 给的形状接，不许另造）：
 *
 * `askOtherBot({ botName, goal })` 的目标是**主 Bot**（`GROUP_HOST_BOT`「小道童一卦」，不写字面量）；
 * `GROUP:` 回执解析、群名约束、成员推导仍在 `calendarEvidenceGroup` 一处，这里只做一层包装。
 *
 * 平台拿不到实例时回 `{ ok: false, code: 'ask-bot-unavailable' }`——这里原样落到三态的 `reason`，
 * 由调用方按旁路记日志，取证照常（不把「建不了群」当失败）。
 */
export function evidenceGroupPortFromAskBot(
  askOtherBot: (goal: Readonly<{ botName: string; goal: string }>) => Promise<AskOtherResult>
): ManualEvidenceGroupPort {
  return async (input) => {
    const reply = await requestEvidenceGroup({
      askBot: (request) => askOtherBot({ botName: GROUP_HOST_BOT, goal: request.goal }),
      ...(input.eventName === undefined ? {} : { eventName: input.eventName }),
      ...(input.periodKey === undefined ? {} : { periodKey: input.periodKey }),
      nowMs: input.nowMs
    })
    return reply
  }
}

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
/** 这一行已经落库的群名（重放复用它；没有就返回 undefined）。 */
function existingGroupNameOf(database: DatabaseSync, valueKey: string): string | undefined {
  const row = database.prepare(`select group_name from mi_calendar_web_backfill
    where value_key = ? and measure = 'consensus'`).get(valueKey) as { group_name: string | null } | undefined
  const name = (row?.group_name ?? '').trim()
  return name === '' ? undefined : name
}

export async function attachEvidenceGroups(
  database: DatabaseSync,
  tasks: readonly EvidenceGroupTask[],
  input: AttachEvidenceGroupInput
): Promise<readonly EvidenceGroupRequest[]> {
  if (input.requestGroup === undefined) return Object.freeze([])
  const results: EvidenceGroupRequest[] = []
  for (const task of tasks) {
    /**
     * **重放不新建群**（标准 §2 P1：群名落库那一刻定死，之后不重算）：这一行已经有群名就复用，
     * 不再请主 Bot 建第二个。同一任务连按两次只该有一个群；名字按库里那个，不按新算的。
     */
    const existing = existingGroupNameOf(database, task.valueKey)
    if (existing !== undefined) {
      input.log?.('info', 'macro-calendar.evidence-group.reused', {
        groupName: existing, objectKey: task.valueKey })
      continue
    }
    const outcome = await input.requestGroup({
      ...(task.eventName === undefined ? {} : { eventName: task.eventName }),
      ...(task.periodKey === undefined ? {} : { periodKey: task.periodKey }),
      nowMs: input.now.getTime() })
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

/**
 * 建群 + 任务链的**同一步**（Chief 2026-12-12）：先记 `accepted`（读者按下了、已经在队里），
 * 再按条建群，每条之后记 `working`（有群名就带上；没建成只是缺这一格，不改状态）。
 * 两步都在入队成功之后——入队没成的那条根本不进任务链。
 */
export async function recordEvidenceTaskSteps(
  database: DatabaseSync,
  tasks: readonly EvidenceGroupTask[],
  input: AttachEvidenceGroupInput & Readonly<{ evidenceTask?: EvidenceTaskRecorder }>
): Promise<void> {
  if (tasks.length === 0) return
  const occurredAt = input.now.toISOString()
  for (const task of tasks) {
    input.evidenceTask?.({ requestKey: task.requestKey, status: 'running', step: 'accepted',
      occurredAt, objectKey: task.valueKey })
  }
  const outcomes = await attachEvidenceGroups(database, tasks, input)
  for (const [index, task] of tasks.entries()) {
    const created = outcomes[index]
    input.evidenceTask?.({ requestKey: task.requestKey, status: 'running', step: 'working', occurredAt,
      objectKey: task.valueKey,
      ...(created !== undefined && created.state === 'created' ? { groupName: created.groupName } : {}) })
  }
}
