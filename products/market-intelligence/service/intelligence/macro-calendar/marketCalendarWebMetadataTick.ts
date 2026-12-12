import type { DatabaseSync } from 'node:sqlite'

import type { MacroCalendarReleaseTimeOverrideStore } from './macroCalendarReleaseTimeOverrideStore'
import { recordWebBackfillHallEntry } from './webBackfillHallEntry'
import type { ZodiacHallWriter } from './zodiacHallIndex'
import type { WorkLogWritePoints } from '../store/workLogWritePoints'
import { oxDivisionMemberIdOf, type OxDivisionMemberStore } from './oxDivisionMemberStore'
import { calendarEventKeyOfIdentity } from './marketCalendarStandardEventAdapter'
import type { CalendarWebBackfillMeasure } from './macroCalendarWebBackfillValues'
import {
  dueWebMetadata, ensureWebMetadataTable, enqueueWebMetadata, recordWebMetadataAttempt,
  timeBackfillEligibility, webMetadataPolicy, writeWebBackfillReleaseTime, type WebMetadataField, type WebMetadataRow
} from './marketCalendarWebMetadata'

/**
 * **时间补齐的作业本体**（Chief 2026-12-10：先接 B 的作业）。
 *
 * 复用同一张队列与同一条判据（`timeBackfillEligibility`），不另写扫描：
 * 扫描 → 入队 → 每拍派**一条** → 调检索口 → 拿到时刻就写覆盖层（`source='web-backfill'`），
 * 拿不到就记原因并按小时重排。四条与判据对齐：
 * - 只扫 `time_precision='date'` 的事件（源已给时刻的由判据挡掉，不由扫描再筛一遍）；
 * - 一次只派 `maximumPerTick` 条（与值回补同一个开关，调大就是并发轰炸）；
 * - 失败按小时重试；`no-means` 不重试（等开关/授权，不空转）；放弃点见判据；
 * - **查不到不写**：覆盖层里没有这一条，界面保持「会期（无公布时刻）」。
 */
export const webMetadataTickPolicy = Object.freeze({
  maximumPerTick: 1,
  timeoutMs: 60_000
})

export type WebMetadataAnalystRequest = Readonly<{
  eventKey: string
  metricKey: string
  /** 事件自己的日历日（日期型：不随时区换算）。 */
  eventDate: string
}>

export type WebMetadataAnalystReply =
  | Readonly<{ kind: 'found'; scheduledAt: string; scheduledDate: string; sourceUrl: string
    fetchedAt: string; snippet: string }>
  | Readonly<{ kind: 'not-found' }>
  | Readonly<{ kind: 'no-public-page' }>
  | Readonly<{ kind: 'no-means'; reason: string }>
  | Readonly<{ kind: 'failed'; failureCode?: string }>

export type WebMetadataAnalyst = (request: WebMetadataAnalystRequest, signal: AbortSignal) => Promise<WebMetadataAnalystReply>

export type WebMetadataTickOutcome = Readonly<{
  enqueued: number
  expired: number
  dispatched?: Readonly<{ eventKey: string; result: 'found' | 'not-found' | 'no-public-page' | 'source-error' | 'no-means' | 'timeout' | 'user-edited-present' }>
}>

const EVENTS = webMetadataPolicy.table

/**
 * 候选：`time_precision='date'`、事件日落在「今天起往后 7 天」（再往前一天，容当天刚过）。
 *
 * 不入队的情形交给判据：它自己判窗口与是否已有时刻；这里只负责把行翻成它的输入。
 */
function candidatesOf(database: DatabaseSync, nowMs: number): readonly WebMetadataRow[] {
  ensureWebMetadataTable(database)
  const dayMs = 24 * 60 * 60 * 1_000
  const today = new Date(Math.floor(nowMs / dayMs) * dayMs).toISOString().slice(0, 10)
  const from = new Date(Date.parse(`${today}T00:00:00.000Z`) - dayMs).toISOString().slice(0, 10)
  const to = new Date(Date.parse(`${today}T00:00:00.000Z`) + 7 * dayMs).toISOString().slice(0, 10)
  const rows = database.prepare(`select country_code, metric_key, period_key, scheduled_date, source_event_id,
      first_scheduled_date, identity_kind
    from mi_calendar_events
    where time_precision = 'date' and row_kind = 'release'
      and scheduled_date between ? and ? and country_code = 'US'
    order by scheduled_date asc`).all(from, to) as Record<string, unknown>[]
  const out: WebMetadataRow[] = []
  for (const row of rows) {
    const metricKey = String(row.metric_key)
    // 事件键与发布时刻覆盖层同一身份：`eventKeyForIdentity` 那一处派生（稳定、跨改期）。
    const eventKey = `${String(row.country_code)}|${metricKey}|${String(row.period_key)}|${String(row.first_scheduled_date)}`
    const verdict = timeBackfillEligibility({ timePrecision: 'date', eventDate: String(row.scheduled_date),
      nowMs })
    if (verdict.kind !== 'enqueue') continue
    out.push(Object.freeze({
      eventKey, field: 'release-time' as WebMetadataField, metricKey, status: 'pending' as const,
      attempts: 0, nextAttemptAt: verdict.dueAt, enqueuedAt: new Date(nowMs).toISOString()
    }))
  }
  return Object.freeze(out)
}

/** 放弃点已过的行标 `expired`：不再调用检索。返回条数，供日志。 */
export function expireWebMetadata(database: DatabaseSync, nowMs: number): number {
  ensureWebMetadataTable(database)
  const due = dueWebMetadata(database, nowMs)
  let expired = 0
  for (const row of due) {
    const eventDate = eventDateOf(row.eventKey)
    const verdict = timeBackfillEligibility({ timePrecision: 'date', eventDate,
      nowMs, enqueuedAtMs: Date.parse(row.enqueuedAt) })
    if (verdict.kind !== 'skip' || verdict.reason !== 'expired') continue
    const changes = database.prepare(`update ${EVENTS} set status = 'expired', last_result = 'expired'
      where event_key = ? and field = ? and status = 'pending'`).run(row.eventKey, row.field).changes
    expired += Number(changes)
  }
  return expired
}

/**
 * **一个 tick**：扫描入队 → 收尾超期 → 派一条。与值回补同一个形状，作业侧调用方式一致。
 */
export async function runWebMetadataTick(
  database: DatabaseSync,
  input: Readonly<{ now: () => Date; askAnalyst: WebMetadataAnalyst; timeoutMs?: number
    store: Pick<MacroCalendarReleaseTimeOverrideStore, 'set' | 'get'>
    /** 殿上那一行：一次尝试一行，`no-means` 不写（用户 2026-12-10）。 */
    hall?: ZodiacHallWriter
    /** 工作日志那一点（殿页面读的 feed）：与殿索引各记一行，两边都看得到。 */
    workLog?: Pick<WorkLogWritePoints, 'webBackfillRecorded'>
    /**
     * **小弟实体**（Chief 2026-12-10 最后一处接线）：派任务前 `ensureTask` 拿/建小弟、
     * `claimDue` 判能不能跑（并发 2、6 次上限、按小时重排都由实体管），跑完 `settle`。
     * 队列只管「还缺什么、下次何时」；**小弟状态以实体为准**，两边不各写一遍。
     */
    members?: OxDivisionMemberStore
    log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void }>
): Promise<WebMetadataTickOutcome> {
  ensureWebMetadataTable(database)
  const nowMs = input.now().getTime()
  const candidates = candidatesOf(database, nowMs)
  const enqueued = candidates.length === 0 ? 0 : enqueueWebMetadata(database, candidates)
  const expired = expireWebMetadata(database, nowMs)
  const dispatched = await dispatchOne(database, nowMs, input)
  return Object.freeze({ enqueued, expired, ...(dispatched === undefined ? {} : { dispatched }) })
}

async function dispatchOne(
  database: DatabaseSync,
  nowMs: number,
  input: Readonly<{ now: () => Date; askAnalyst: WebMetadataAnalyst; timeoutMs?: number
    store: Pick<MacroCalendarReleaseTimeOverrideStore, 'set' | 'get'>
    hall?: ZodiacHallWriter
    /** 工作日志那一点（殿页面读的 feed）：与殿索引各记一行，两边都看得到。 */
    workLog?: Pick<WorkLogWritePoints, 'webBackfillRecorded'>
    /** 小弟实体：派前 ensure/claim、跑完 settle（状态以它为准）。 */
    members?: OxDivisionMemberStore
    log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void }>
): Promise<NonNullable<WebMetadataTickOutcome['dispatched']> | undefined> {
  const due = dueWebMetadata(database, nowMs).slice(0, webMetadataTickPolicy.maximumPerTick)
  let first: NonNullable<WebMetadataTickOutcome['dispatched']> | undefined
  for (const row of due) {
    const outcome = await dispatchRow(database, row, nowMs, input)
    if (outcome !== undefined && first === undefined) first = outcome
  }
  return first
}

async function dispatchRow(
  database: DatabaseSync,
  row: WebMetadataRow,
  nowMs: number,
  input: Readonly<{ now: () => Date; askAnalyst: WebMetadataAnalyst; timeoutMs?: number
    store: Pick<MacroCalendarReleaseTimeOverrideStore, 'set' | 'get'>
    /** 殿上那一行：一次尝试一行，`no-means` 不写（用户 2026-12-10）。 */
    hall?: ZodiacHallWriter
    /** 工作日志那一点（殿页面读的 feed）：与殿索引各记一行，两边都看得到。 */
    workLog?: Pick<WorkLogWritePoints, 'webBackfillRecorded'>
    /** 小弟实体：派前 ensure/claim、跑完 settle（状态以它为准）。 */
    members?: OxDivisionMemberStore
    log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void }>
): Promise<NonNullable<WebMetadataTickOutcome['dispatched']> | undefined> {
  const attemptedAt = new Date(nowMs).toISOString()
  /**
   * **小弟这一拍先报到**（Chief 2026-12-10）：同一条任务复用同一个小弟（`ensureTask`），
   * 能不能跑由 `claimDue` 判——并发 2、6 次上限、按小时重排都在实体那一处；
   * 没抢到就这一拍不派（排队），不是报错。
   */
  const taskKey = oxDivisionTaskKeyOf({ field: row.field, eventKey: row.eventKey })
  const member = input.members === undefined ? undefined
    : await input.members.ensureTask({ taskKey, name: row.metricKey, duty: `补${row.field}` }, nowMs)
  if (input.members !== undefined && member !== undefined) {
    const claimable = await input.members.claimDue(nowMs)
    if (!claimable.some((entry) => entry.memberId === member.memberId)) {
      input.log?.('info', 'macro-calendar.web-metadata.member-queued', { face: oxDivisionMemberIdOf(taskKey) })
      return undefined
    }
  }
  /** 结局回实体（成功 / 失败 / 超时），次数与「已放弃」只在 `settle` 一处算。 */
  const settleMember = async (outcome: 'done' | 'failed' | 'timeout'): Promise<void> => {
    if (input.members === undefined || member === undefined) return
    await input.members.settle({ memberId: member.memberId, outcome,
      ...(taskKey === undefined ? {} : { taskKey }) }, nowMs)
  }

  /**
   * 认领只改状态、**不加次数**（2026-12-10，与值回补那条一致）：真正调用分析师之后由
   * `recordWebMetadataAttempt` 加一次。以前两处都加，一次尝试记成两次——「上限 6 次」
   * 实际上第 3 次就停手了。
   */
  const claimed = database.prepare(`update ${EVENTS} set status = 'running', last_attempt_at = ?
    where event_key = ? and field = ? and status = 'pending'`)
    .run(attemptedAt, row.eventKey, row.field).changes
  if (Number(claimed) !== 1) return undefined

  /**
   * 覆盖层的键**不是队列键**（`国家|码|期间|首发布日` 明文），而是页面读的那个 UUID：
   * 读者手填与网上补录共用一个键，两端必须同一个派生（`calendarEventKeyOfIdentity`）。
   * 以前这里拿队列键去写，页面按 UUID 去查——存上了、界面上永远看不到。
   */
  const storeEventKey = storeEventKeyOf(row.eventKey)
  // 已有读者手填：这一条不必去查（查到了也不能覆盖，白花一次联网）。
  const existing = await input.store.get(storeEventKey)
  if (existing !== undefined && (existing.source ?? 'user-edited') === 'user-edited') {
    database.prepare(`update ${EVENTS} set status = 'unavailable', last_result = 'user-edited-present'
      where event_key = ? and field = ?`).run(row.eventKey, row.field)
    return Object.freeze({ eventKey: row.eventKey, result: 'user-edited-present' as const })
  }

  /**
   * 殿上那一行（用户 2026-12-10 判据）：**一次尝试一行**；`no-means` 与「这一拍没轮到」不写。
   * 写不进去不许拖垮取证——`recordWebBackfillHallEntry` 自己兜住。
   */
  const recordHall = (outcome: Parameters<typeof recordWebBackfillHallEntry>[0]['outcome']): void => {
    recordWebBackfillHallEntry({ writer: input.hall, action: 'release-time', objectKey: row.eventKey,
      attemptedAt, outcome, detailTable: webMetadataPolicy.table, detailId: row.eventKey })
    // 殿页面读的是工作日志：同一件事两边都记一行（幂等按 work_key + occurredAt，重复补记不追加）。
    input.workLog?.webBackfillRecorded({
      action: 'release-time', objectKey: row.eventKey, occurredAt: attemptedAt,
      state: outcome.state,
      ...(outcome.state === 'failed' ? { reasonCode: outcome.reasonCode } : {}),
      ...(outcome.state === 'done' && outcome.domain !== undefined ? { domain: outcome.domain } : {})
    })
  }

  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<'timeout'>(resolve => {
    timer = setTimeout(() => { controller.abort(); resolve('timeout') }, input.timeoutMs ?? webMetadataTickPolicy.timeoutMs)
    timer.unref?.()
  })
  let reply: WebMetadataAnalystReply | 'timeout'
  try {
    reply = await Promise.race([input.askAnalyst({
      eventKey: row.eventKey, metricKey: row.metricKey, eventDate: eventDateOf(row.eventKey)
    }, controller.signal), timeout])
  } catch { reply = { kind: 'failed' } } finally { if (timer !== undefined) clearTimeout(timer) }

  if (reply === 'timeout') {
    recordWebMetadataAttempt(database, { eventKey: row.eventKey, field: row.field, attemptedAt, result: 'source-error' })
    recordHall({ state: 'failed', reasonCode: 'timeout' })
    await settleMember('timeout')
    return Object.freeze({ eventKey: row.eventKey, result: 'timeout' as const })
  }
  if (reply.kind === 'no-means') {
    // 没有可用手段：不按小时重试，等开关/授权；记成 unavailable 而不是「查不到」。
    // `no-means` 不落殿：那不是一次取证（用户 2026-12-10 判据⑤）。
    // `no-means` 也带细分原因（2026-12-10）：没接线 / 开关关 / 没授权 / 供应商没就绪，四档分开记。
    recordWebMetadataAttempt(database, { eventKey: row.eventKey, field: row.field, attemptedAt,
      result: 'no-means', detail: reply.reason })
    // 没有检索手段：队列停手（unavailable），实体记一次失败（它确实跑了一趟没成）。
    await settleMember('failed')
    return Object.freeze({ eventKey: row.eventKey, result: 'no-means' as const })
  }
  if (reply.kind === 'failed') {
    recordWebMetadataAttempt(database, { eventKey: row.eventKey, field: row.field, attemptedAt, result: 'source-error' })
    recordHall({ state: 'failed', reasonCode: 'source-error' })
    await settleMember('failed')
    return Object.freeze({ eventKey: row.eventKey, result: 'source-error' as const })
  }
  if (reply.kind === 'not-found' || reply.kind === 'no-public-page') {
    recordWebMetadataAttempt(database, { eventKey: row.eventKey, field: row.field, attemptedAt, result: reply.kind })
    recordHall({ state: 'failed', reasonCode: reply.kind })
    await settleMember('failed')
    return Object.freeze({ eventKey: row.eventKey, result: reply.kind })
  }

  /**
   * **丑牛这一侧先校验，再落库**（Chief 2026-12-10 定稿架构）：任务只取证，写库只在这边一处。
   * 四项不合格就退回重试，不许硬写：时刻是规范瞬时、日期与瞬时同一天、URL 可解析且 https、
   * 片段非空（它是这一条的证据凭据，不是装饰）。
   */
  const invalid = validateTimeEvidence(reply)
  if (invalid !== undefined) {
    recordWebMetadataAttempt(database, { eventKey: row.eventKey, field: row.field, attemptedAt, result: 'source-error' })
    input.log?.('warn', 'macro-calendar.web-metadata.evidence-rejected', { reason: invalid })
    recordHall({ state: 'failed', reasonCode: 'rejected' })
    await settleMember('failed')
    return Object.freeze({ eventKey: row.eventKey, result: 'source-error' as const })
  }
  const written = await writeWebBackfillReleaseTime(input.store, {
    eventKey: storeEventKey, scheduledAt: reply.scheduledAt, scheduledDate: reply.scheduledDate,
    ...(domainOf(reply.sourceUrl) === undefined ? {} : { domain: domainOf(reply.sourceUrl)! }),
    updatedAt: attemptedAt
  })
  if (!written.ok) {
    // 读者这一刻刚好手填了：网上补录让位，记一行原因，不写。
    recordWebMetadataAttempt(database, { eventKey: row.eventKey, field: row.field, attemptedAt,
      result: written.reason === 'user-edited-present' ? 'no-means' : 'source-error' })
    await settleMember('failed')
    return Object.freeze({ eventKey: row.eventKey, result: 'source-error' as const })
  }
  /**
   * 队列里**只留状态**（Chief 2026-12-10 判据⑤）：片段与网址是这一条的证据，写进覆盖层/日志，
   * 不往「这一条派过几次」这种状态行里塞内容——否则队列会变成第二份明细，迟早跟真迹对不上。
   */
  recordWebMetadataAttempt(database, { eventKey: row.eventKey, field: row.field, attemptedAt, result: 'found',
    ...(domainOf(reply.sourceUrl) === undefined ? {} : { domain: domainOf(reply.sourceUrl)! }) })
  input.log?.('info', 'macro-calendar.web-metadata.time-found', { field: row.field })
  recordHall({ state: 'done', ...(domainOf(reply.sourceUrl) === undefined ? {} : { domain: domainOf(reply.sourceUrl)! }) })
  await settleMember('done')
  return Object.freeze({ eventKey: row.eventKey, result: 'found' as const })
}

/**
 * **任务键**（Chief 2026-12-10：与实体派生 id 的口径一致，别自己拼第二种）：
 * `补什么|事件键`——「补公布时刻」对哪一条事件。同一事件同一件事永远得同一个键，
 * 小弟 id 由它 sha256 派生，重启/重建存储后仍落回同一个小弟。
 */
export function oxDivisionTaskKeyOf(input: Readonly<{
  /** 「补什么」：事件属性（时刻/官网）或读数测度（共识）。同一事件同一件事永远同一个键。 */
  field: WebMetadataField | CalendarWebBackfillMeasure
  eventKey: string
}>): string {
  return `${input.field}|${input.eventKey}`
}

/**
 * 队列键（`国家|码|期次|首次排期`）→ 覆盖层的键（UUID）。四段不全时原样返回：
 * 那种行不是扫描出来的（历史行），宁可按原样写，不改集群。
 */
export function storeEventKeyOf(queueEventKey: string): string {
  const [countryCode, metricKey, periodKey, firstScheduledDate] = queueEventKey.split('|')
  if (countryCode === undefined || metricKey === undefined || periodKey === undefined || firstScheduledDate === undefined) {
    return queueEventKey
  }
  return calendarEventKeyOfIdentity({ countryCode, metricKey, periodKey, firstScheduledDate })
}

/** 事件键的最后一段就是事件自己的日历日（`国家|码|期次|首次排期`）。 */
function eventDateOf(eventKey: string): string {
  const parts = eventKey.split('|')
  return parts[3] ?? parts[2] ?? ''
}

/** 域名由 URL 派生（只存域名，契约 §3.3）；取不到就没有。 */
function domainOf(url: string): string | undefined {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:') return undefined
    return parsed.hostname === '' ? undefined : parsed.hostname
  } catch { return undefined }
}

/**
 * 找到时刻时的四项校验（不合格就不能写）：
 * ① `scheduledAt` 是规范 UTC 瞬时；② 与 `scheduledDate` 同一天；③ URL 可解析且 https；
 * ④ 片段非空（这条证据的凭据）。返回第一个不合格的原因，全部通过返回 `undefined`。
 */
export function validateTimeEvidence(reply: Readonly<{ scheduledAt: string; scheduledDate: string
  sourceUrl: string; fetchedAt: string; snippet: string }>): 'invalid-instant' | 'date-disagrees' | 'invalid-url' | 'missing-snippet' | undefined {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(reply.scheduledAt) ||
    !Number.isFinite(Date.parse(reply.scheduledAt))) return 'invalid-instant'
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reply.scheduledDate) || !reply.scheduledAt.startsWith(`${reply.scheduledDate}T`)) {
    return 'date-disagrees'
  }
  let parsed: URL
  try { parsed = new URL(reply.sourceUrl) } catch { return 'invalid-url' }
  if (parsed.protocol !== 'https:') return 'invalid-url'
  if (reply.snippet.trim() === '') return 'missing-snippet'
  return undefined
}
