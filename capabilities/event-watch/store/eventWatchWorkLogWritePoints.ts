import type { WorkRecordInput } from '@platform/agent-hall'
import { appendWorkLogStreamLine, recordLateWork } from '@platform/agent-hall'

import { CALENDAR_PRODUCT_ID } from '../application/eventWatchIdentity'
import { eventWatchActorDeclaration } from '../contracts/workLogActorDeclaration'
import { webBackfillObjectOf, webBackfillSummaryOf, type InterpretationInput, type WebBackfillInput } from './workLogLateRows'

/**
 * W5 / W7 / W8 能力侧写点端口（§9.6 / §4.1.15）：内容与 actor `zodiac-ox` 归 event-watch，
 * 版本、幂等、冲突重试、跨库事后补由平台 `@platform/agent-hall` 公共 API 负责。
 *
 * - `eventWatchWorkLogWritePoints.broadcastSaved`：W5 播报只写 ZSH 流水，不进工作记录/任务列表（用户
 *   2026-12-25：播报不经过 AI）；`backfillBusinessRows('broadcast', …)` 不再补记（ZSH 流水是进程内存）；
 * - `webBackfillRecorded`：W7 上网取证；
 * - `interpretationRecorded`：W8 发布解读出稿。
 *
 * 旧 `writeWebBackfillRow` / `writeInterpretationRow` 仍保留兼容（产品 `workLogWritePoints` 当前按旧
 * deps 调用，待殿开发装配批改传本端口）。
 */
export type CalendarBroadcastWorkLogEntry = Readonly<{
  batchId: string
  occurredAt: string
  failureCode?: string
  titleParams?: Readonly<Record<string, string | number>>
  payload?: Readonly<Record<string, unknown>>
}>

export type CalendarBroadcastBackfillEntry = Readonly<{
  key: string
  occurredAt: string
  failureCode?: string
  content?: Readonly<{
    titleParams?: Readonly<Record<string, string | number>>
    payload?: Readonly<Record<string, unknown>>
  }>
}>

export type CalendarBroadcastBackfillWindow = Readonly<{
  limit: number
  scanned: number
  oldestAt?: string | null
}>

function titleKeyOf(suffix: string): string | undefined {
  return eventWatchActorDeclaration.titleKeys.find(key => key.endsWith(suffix))
}

function failureMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** W5 播报（实时那一跳）：返回平台公共写点入参，不含任何机械字段。 */
export function buildEventWatchBroadcastWorkRecord(
  entry: CalendarBroadcastWorkLogEntry
): WorkRecordInput | undefined {
  const titleKey = titleKeyOf('.calendarBroadcast')
  if (titleKey === undefined) return undefined
  return Object.freeze({
    workKey: `broadcast:${entry.batchId}`,
    actorId: eventWatchActorDeclaration.actorKey,
    event: entry.failureCode === undefined ? 'finish' : 'fail',
    occurredAt: entry.occurredAt,
    titleKey,
    ...(entry.titleParams === undefined ? {} : { titleParams: entry.titleParams }),
    ...(entry.payload === undefined ? {} : { payload: entry.payload }),
    detailRef: Object.freeze({
      broadcast: entry.batchId,
      ...(entry.failureCode === undefined ? {} : { failureCode: entry.failureCode })
    }),
    moduleId: CALENDAR_PRODUCT_ID
  })
}

/** W7 上网取证（一次尝试一行）。 */
export function buildEventWatchWebBackfillWorkRecord(input: WebBackfillInput): WorkRecordInput | undefined {
  const titleKey = titleKeyOf('.webBackfill')
  if (titleKey === undefined) return undefined
  const summary = webBackfillSummaryOf(input)
  const object = webBackfillObjectOf(input.objectKey)
  return Object.freeze({
    workKey: `web-backfill:${input.action}:${input.objectKey}`,
    actorId: eventWatchActorDeclaration.actorKey,
    // 没取到值（数据本身还缺）不是失败：记成 skipped（stop + terminal），失败只留给真出错或被拒。
    event: input.state === 'done' ? 'finish' : input.state === 'skipped' ? 'stop' : 'fail',
    ...(input.state === 'skipped' ? { terminal: 'skipped' as const } : {}),
    occurredAt: input.occurredAt,
    titleKey,
    ...(object === undefined ? {} : { titleParams: Object.freeze({ object }) }),
    payload: summary === '' ? Object.freeze({}) : Object.freeze({ summary }),
    detailRef: Object.freeze({
      action: input.action,
      objectKey: input.objectKey,
      ...(input.reasonCode === undefined ? {} : { reasonCode: input.reasonCode }),
      ...(input.domain === undefined ? {} : { domain: input.domain }),
      ...(input.measure === undefined ? {} : { measure: input.measure }),
      ...(input.value === undefined ? {} : { value: input.value }),
      ...(input.push === undefined ? {} : {
        push: Object.freeze({
          state: input.push.state,
          ...(input.push.decision === undefined ? {} : { decision: input.push.decision })
        })
      })
    }),
    moduleId: CALENDAR_PRODUCT_ID
  })
}

/** W8 发布解读出稿（只留指针，正文在解读表）。 */
export function buildEventWatchInterpretationWorkRecord(input: InterpretationInput): WorkRecordInput | undefined {
  const objectText = input.object?.trim() ?? ''
  const titleKey = titleKeyOf(objectText === '' ? '.interpretationNoObject' : '.interpretation')
  if (titleKey === undefined) return undefined
  return Object.freeze({
    workKey: `interpretation:${input.eventKey}`,
    actorId: eventWatchActorDeclaration.actorKey,
    event: 'finish',
    occurredAt: input.occurredAt,
    titleKey,
    ...(objectText === '' ? {} : { titleParams: Object.freeze({ object: objectText }) }),
    detailRef: Object.freeze({
      table: 'mi_macro_calendar_event_interpretation',
      interpretationEventKey: input.eventKey,
      dataKey: input.dataKey
    }),
    moduleId: CALENDAR_PRODUCT_ID
  })
}

function writeLateRecord(input: WorkRecordInput | undefined): boolean {
  if (input === undefined) return false
  try {
    return recordLateWork(input).state === 'written'
  } catch (error) {
    console.warn('MI_WORK_LOG_APPEND_FAILED', { workKey: input.workKey, message: failureMessageOf(error) })
    return false
  }
}

export type EventWatchWorkLogWritePoints = Readonly<{
  broadcastSaved: (entry: CalendarBroadcastWorkLogEntry) => boolean
  backfillBusinessRows: (
    kind: 'broadcast',
    entries: readonly CalendarBroadcastBackfillEntry[],
    window?: CalendarBroadcastBackfillWindow
  ) => number
  webBackfillRecorded: (input: WebBackfillInput) => boolean
  interpretationRecorded: (input: InterpretationInput) => boolean
}>

export const eventWatchWorkLogWritePoints: EventWatchWorkLogWritePoints = Object.freeze({
  /**
   * 日历播报不经过 AI：**只写 ZSH 流水一行，不写殿的工作记录/任务列表**（用户 2026-12-25）。
   * 播报本身照旧先落 `mi_calendar_broadcast_log`；这里只把给人看的那一行送进 zsh 流水。
   */
  broadcastSaved: (entry) => {
    const input = buildEventWatchBroadcastWorkRecord(entry)
    if (input === undefined) return false
    try {
      appendWorkLogStreamLine({
        actorKey: input.actorId,
        titleKey: input.titleKey,
        ...(input.titleParams === undefined ? {} : { titleParams: input.titleParams }),
        status: entry.failureCode === undefined ? 'succeeded' : 'failed'
      })
      return true
    } catch (error) {
      console.warn('MI_WORK_LOG_APPEND_FAILED', { workKey: input.workKey, message: failureMessageOf(error) })
      return false
    }
  },
  /** ZSH 流水只在进程内保存，启动不需要也不该把历史播报重新灌进流水（会重复刷屏）。 */
  backfillBusinessRows: () => 0,
  webBackfillRecorded: (input) => writeLateRecord(buildEventWatchWebBackfillWorkRecord(input)),
  interpretationRecorded: (input) => writeLateRecord(buildEventWatchInterpretationWorkRecord(input))
})
