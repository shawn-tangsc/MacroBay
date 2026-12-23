import type { DatabaseSync } from 'node:sqlite'

import { appendVersioned, type VersionedStorePort } from '@platform/agent-hall/runtime/versionedAppend'
import { WORK_LOG_UNIFIED_EVENT_KIND, unifiedWriteStatusOf, workLogPolicy, type WorkLogEntryInput } from '@platform/agent-hall/contracts/workLog'

import { eventWatchActorDeclaration } from '../contracts/workLogActorDeclaration'
import { readerPeriodLabelOf } from '../macro-calendar/calendarPeriodLabel'
import { nameForMetricKey } from '../macro-calendar/marketCalendarCodeNames'

/**
 * W7 上网取证 / W8 发布解读出稿（C6/B3 从产品 `workLogLateRows` 归 event-watch）。
 */
export type WebBackfillInput = Readonly<{
  action: 'consensus' | 'release-time' | 'official-source'
  objectKey: string
  occurredAt: string
  state: 'done' | 'skipped' | 'failed'
  reasonCode?: string
  domain?: string
  push?: Readonly<{ state: string; decision?: string; reason: string }>
  groupName?: string
  measure?: string
  value?: string
}>

export function webBackfillPushSummaryOf(push: NonNullable<WebBackfillInput['push']>): string {
  const head = push.state === 'submitted' ? '已推手机'
    : push.state === 'skip' ? '判断跳过'
      : push.state === 'push-failed' ? '推送失败'
        : push.state.startsWith('push-blocked:') ? `未推（硬闸 ${push.state.slice('push-blocked:'.length)}）`
          : '判断不可用 · 未推'
  return `${head} · ${push.reason}`
}

export function webBackfillSummaryOf(input: WebBackfillInput): string {
  const parts: string[] = []
  const period = readerPeriodLabelOf(webBackfillPeriodOf(input.objectKey))
  const what = WEB_BACKFILL_ACTION_WORDS[input.action]
  parts.push(period === undefined ? what : `${what} · ${period} 期`)
  const value = input.value?.trim()
  if (input.state === 'done' && value !== undefined && value !== '') {
    const measure = WEB_BACKFILL_MEASURE_WORDS[input.measure ?? '']
    parts.push(measure === undefined ? value : `${measure} ${value}`)
  }
  if (input.state === 'done' && input.domain !== undefined) parts.push(`来自 ${input.domain}`)
  if (input.push !== undefined) parts.push(webBackfillPushSummaryOf(input.push))
  return parts.join(' · ')
}

const WEB_BACKFILL_ACTION_WORDS: Readonly<Record<WebBackfillInput['action'], string>> = Object.freeze({
  consensus: '网上共识', 'release-time': '公布时刻', 'official-source': '官网'
})

const WEB_BACKFILL_MEASURE_WORDS: Readonly<Record<string, string>> = Object.freeze({
  actual: '实际', previous: '前值', consensus: '网上共识'
})

function webBackfillPeriodOf(objectKey: string): string | undefined {
  const parts = objectKey.split('|')
  return parts.length >= 3 ? parts[2] : undefined
}

export function webBackfillObjectOf(objectKey: string): string | undefined {
  const parts = objectKey.split('|')
  const code = parts.length >= 2 ? parts[1]?.trim() : undefined
  if (code === undefined || code === '') return undefined
  const named = nameForMetricKey(code)
  return named === undefined ? undefined : named.zhShort
}

function titleKeyOf(suffix: string): string | undefined {
  return eventWatchActorDeclaration.titleKeys.find((key) => key.endsWith(suffix))
}

export function writeWebBackfillRow(
  deps: Readonly<{
    database: DatabaseSync
    workLog: VersionedStorePort
    nextRevision: (workKey: string) => number
    moduleId?: string | null
  }>,
  input: WebBackfillInput
): boolean {
  const actorKey = 'zodiac-ox' as const
  const titleKey = titleKeyOf('.webBackfill')
  if (titleKey === undefined) return false
  const workKey = `web-backfill:${input.action}:${input.objectKey}`
  const summary = webBackfillSummaryOf(input)
  const object = webBackfillObjectOf(input.objectKey)
  const seen = deps.database.prepare(`select 1 as present from ${workLogPolicy.table} where work_key=? and occurred_at=? limit 1`)
    .get(workKey, input.occurredAt) !== undefined
  if (seen) return false
  try {
    const row = {
      workKey,
      revision: deps.nextRevision(workKey),
      actorKey,
      occurredAt: input.occurredAt,
      recordedAt: input.occurredAt,
      detailRef: { action: input.action, objectKey: input.objectKey,
        ...(input.reasonCode === undefined ? {} : { reasonCode: input.reasonCode }),
        ...(input.domain === undefined ? {} : { domain: input.domain }),
        ...(input.measure === undefined ? {} : { measure: input.measure }),
        ...(input.value === undefined ? {} : { value: input.value }),
        ...(input.push === undefined ? {} : { push: { state: input.push.state,
          ...(input.push.decision === undefined ? {} : { decision: input.push.decision }) } }) },
      moduleId: deps.moduleId ?? null,
      ...(object === undefined ? {} : { titleParams: { object } }),
      payload: summary === '' ? {} : { summary },
      eventKind: WORK_LOG_UNIFIED_EVENT_KIND,
      status: unifiedWriteStatusOf(input.state === 'done' ? 'succeeded' : input.state === 'skipped' ? 'skipped' : 'failed'),
      titleKey,
      triggerRuleId: null
    } satisfies WorkLogEntryInput
    appendVersioned(deps.workLog, row, () => row.payload, { throwOnFailure: true })
    return true
  } catch (error) {
    console.warn('MI_WORK_LOG_APPEND_FAILED', { workKey, message: error instanceof Error ? error.message : String(error) })
    return false
  }
}

export type InterpretationInput = Readonly<{
  eventKey: string
  dataKey: string
  occurredAt: string
  object?: string
}>

export type InterpretationAppendPort = (input: Readonly<{
  actorKey: 'zodiac-ox'
  status: 'succeeded'
  workKey: string
  occurredAt: string
  recordedAt: string
  detailRef: Readonly<Record<string, unknown>>
  titleParams?: Readonly<Record<string, string | number>>
  titleKeySuffix?: string
  moduleId?: string | null
}>) => boolean

export function writeInterpretationRow(
  deps: Readonly<{
    database: DatabaseSync
    nextRevision: (workKey: string) => number
    appendAction: InterpretationAppendPort
    moduleId?: string | null
  }>,
  input: InterpretationInput
): boolean {
  const workKey = `interpretation:${input.eventKey}`
  const seen = deps.database.prepare(`select 1 as present from ${workLogPolicy.table} where work_key=? and occurred_at=? limit 1`)
    .get(workKey, input.occurredAt) !== undefined
  if (seen) return false
  const objectText = input.object?.trim() ?? ''
  try {
    return deps.appendAction({
      actorKey: 'zodiac-ox' as const,
      status: 'succeeded',
      workKey,
      occurredAt: input.occurredAt,
      recordedAt: input.occurredAt,
      detailRef: {
        table: 'mi_macro_calendar_event_interpretation',
        interpretationEventKey: input.eventKey,
        dataKey: input.dataKey
      },
      ...(objectText === '' ? {} : { titleParams: { object: objectText } }),
      titleKeySuffix: objectText === '' ? '.interpretationNoObject' : '.interpretation',
      moduleId: deps.moduleId ?? null
    })
  } catch (error) {
    console.warn('MI_WORK_LOG_APPEND_FAILED', {
      workKey, message: error instanceof Error ? error.message : String(error)
    })
    return false
  }
}
