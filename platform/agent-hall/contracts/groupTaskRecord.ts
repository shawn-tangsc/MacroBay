/**
 * 群任务在殿上的记录契约（设计 §9.13）：一次群任务一条链，`workKey` 统一 `group:<群名或任务 id>`。
 *
 * 三件事都不另造一套：
 * - 每一棒一行：谁、交给谁、多久 → 走统一 `handoff`（`handoff.to` 列）；
 * - 接手一行：`start` 带 `acceptedFrom` + `parentRevision`（与交棒同一套字段）；
 * - 收口一行：`finish` / `fail` / `stop`，原因放 `reasonKey`。
 *
 * 这里只定义形状与「一行写入封装」；内容（标题键、参数、payload）由业务给。
 * 不接 frameworks：群任务机制在框架提供方，经 `platform/ai/agent/capabilities/groupTask` 门面调用。
 */
import { recordWork, type WorkRecordInputWithoutMechanics, type WorkRecordResult } from '../runtime/records'

export const GROUP_TASK_WORK_KEY_PREFIX = 'group:' as const

export type GroupTaskCloseOutcome = 'succeeded' | 'failed' | 'stopped'

type GroupTaskRowBase = Readonly<{
  workKey: string
  actorKey: string
  occurredAt: string
  titleKey: string
  titleParams?: Readonly<Record<string, string | number | boolean | null>>
  detailRef?: Readonly<Record<string, unknown>>
  payload?: Readonly<Record<string, unknown>>
}>

/** 发起：群任务的第一步，只有一个发起人，不携带 handoff/acceptedFrom。 */
export type GroupTaskStartRow = GroupTaskRowBase & Readonly<{
  kind: 'start'
}>

/** 一棒：`actorKey` 把这一棒交给 `to`，`durationMs` 是这一棒实际用掉的时间（拿不到就不传）。 */
export type GroupTaskLegRow = GroupTaskRowBase & Readonly<{
  kind: 'leg'
  to: string
  durationMs?: number
}>

/** 接手：下一棒从 `acceptedFrom` 手里接下（配套 `parentRevision`，与交棒同一条链）。 */
export type GroupTaskAcceptRow = GroupTaskRowBase & Readonly<{
  kind: 'accept'
  acceptedFrom: string
  parentRevision: number
}>

/** 收口：成功、失败或停止，原因用键（不存句子）。 */
export type GroupTaskCloseRow = GroupTaskRowBase & Readonly<{
  kind: 'close'
  outcome: GroupTaskCloseOutcome
  reasonKey?: string
}>

export type GroupTaskRecordRow = GroupTaskStartRow | GroupTaskLegRow | GroupTaskAcceptRow | GroupTaskCloseRow

const nonEmpty = (value: string, field: string): string => {
  const trimmed = value.trim()
  if (trimmed === '') throw new Error(`agent-hall: group task record requires a non-empty ${field}`)
  return trimmed
}

/** 一次群任务的 `workKey`：统一 `group:<群名或任务 id>`，不许调用方自己拼前缀。 */
export function groupTaskWorkKey(id: string): string {
  return `${GROUP_TASK_WORK_KEY_PREFIX}${nonEmpty(id, 'group id')}`
}

export function isGroupTaskWorkKey(workKey: string): boolean {
  return workKey.startsWith(GROUP_TASK_WORK_KEY_PREFIX) && workKey.length > GROUP_TASK_WORK_KEY_PREFIX.length
}

function payloadOf(row: GroupTaskRecordRow): Readonly<Record<string, unknown>> | undefined {
  const extra = row.kind === 'leg' && row.durationMs !== undefined
    ? { durationMs: row.durationMs }
    : undefined
  if (row.payload === undefined && extra === undefined) return undefined
  return { ...(row.payload ?? {}), ...(extra ?? {}) }
}

/** 一行记录 → 统一写入形状（纯函数；可由用例直接断言，不触库）。 */
export function groupTaskRowInputOf(row: GroupTaskRecordRow): WorkRecordInputWithoutMechanics {
  const id = isGroupTaskWorkKey(row.workKey) ? row.workKey.slice(GROUP_TASK_WORK_KEY_PREFIX.length) : row.workKey
  const workKey = groupTaskWorkKey(id)
  const actorId = nonEmpty(row.actorKey, 'actor key')
  const base = {
    workKey,
    actorId,
    occurredAt: row.occurredAt,
    titleKey: row.titleKey,
    ...(row.titleParams === undefined ? {} : { titleParams: row.titleParams }),
    ...(row.detailRef === undefined ? {} : { detailRef: row.detailRef }),
    ...(payloadOf(row) === undefined ? {} : { payload: payloadOf(row) })
  } as const
  if (row.kind === 'start') {
    return { ...base, event: 'start' }
  }
  if (row.kind === 'leg') {
    const to = nonEmpty(row.to, 'handoff target')
    return { ...base, event: 'handoff', handoff: { to } }
  }
  if (row.kind === 'accept') {
    return {
      ...base,
      event: 'start',
      acceptedFrom: nonEmpty(row.acceptedFrom, 'acceptedFrom'),
      parentRevision: row.parentRevision
    }
  }
  const event = row.outcome === 'succeeded' ? 'finish' : row.outcome === 'failed' ? 'fail' : 'stop'
  return {
    ...base,
    event,
    ...(row.reasonKey === undefined ? {} : { reasonKey: row.reasonKey })
  }
}

/** 一行写入封装：与其它工作记录同一个统一入口，不自己拼 SQL、不另算版本。 */
export function recordGroupTaskRow(row: GroupTaskRecordRow): WorkRecordResult {
  return recordWork(groupTaskRowInputOf(row))
}
