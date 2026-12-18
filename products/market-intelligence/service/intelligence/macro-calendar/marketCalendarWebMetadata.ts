import type { DatabaseSync } from 'node:sqlite'

import type { MacroCalendarReleaseTimeOverrideStore } from './macroCalendarReleaseTimeOverrideStore'
import { releaseTimeBackfillDurations } from '@capabilities/event-watch/browser'

/**
 * **事件属性的网上补齐队列表**（Chief 契约 §3/§6.2，用户 2026-12-10）。
 *
 * 值回补（`mi_calendar_web_backfill`）的身份是「国家|码|期次」——一次读数；
 * 这张表的身份是**事件**（这条发布几点发、官网在哪），主键 `(event_key, field)`。
 * 两种生命周期不同，硬塞进一张表会让「一次读数」和「一条事件的属性」共用一个状态机。
 *
 * 四条纪律：
 * 1. **只补缺**：时间只在 `time_precision='date'` 时查（源已给时刻的一律不查）。
 * 2. **永不覆盖手填**：写覆盖层时带 `source='web-backfill'`，存储侧见到 `user-edited` 直接不落。
 * 3. **查不到就保持原样**：不写就是「会期（无公布时刻）」，不许编一个整点。
 * 4. **原因闭集**：`not-found` / `no-public-page` / `source-error` / `no-means` 四条不合并——
 *    「没有」与「拿不到」是两件事，`no-means`（没有检索手段）更不能记成 `not-found`。
 */
export const webMetadataPolicy = Object.freeze({
  table: 'mi_calendar_web_metadata',
  /** 入队提前量：太早查到也可能改期。 */
  leadMs: releaseTimeBackfillDurations.leadMs,
  /** 重试间隔（每小时）。 */
  retryIntervalMs: releaseTimeBackfillDurations.intervalMs,
  /** 每次任务最多试几次（时长表：6 次）。 */
  maximumAttempts: releaseTimeBackfillDurations.maximumAttempts,
  /** 入队后最多试多久。 */
  giveUpAfterMs: releaseTimeBackfillDurations.giveUpAfterEnqueueMs
})

export const webMetadataFields = ['release-time', 'official-source'] as const
export type WebMetadataField = typeof webMetadataFields[number]

export const webMetadataStatuses = ['pending', 'running', 'found', 'unavailable', 'expired'] as const
export type WebMetadataStatus = typeof webMetadataStatuses[number]

export const webMetadataResults = ['found', 'not-found', 'no-public-page', 'source-error', 'no-means'] as const
export type WebMetadataResult = typeof webMetadataResults[number]

export type WebMetadataRow = Readonly<{
  eventKey: string
  field: WebMetadataField
  metricKey: string
  status: WebMetadataStatus
  attempts: number
  nextAttemptAt: string
  enqueuedAt: string
}>

export const webMetadataSkipReasons = ['not-date-only', 'not-due', 'expired'] as const
export type WebMetadataSkipReason = typeof webMetadataSkipReasons[number]

export type WebMetadataEligibility =
  | Readonly<{ kind: 'enqueue'; dueAt: string }>
  | Readonly<{ kind: 'skip'; reason: WebMetadataSkipReason }>

/** 表 + 索引（幂等）。队列表很小：一条事件一行。 */
export function ensureWebMetadataTable(database: DatabaseSync): void {
  database.exec(`create table if not exists ${webMetadataPolicy.table} (
    event_key text not null,
    field text not null check (field in ('release-time','official-source')),
    metric_key text not null,
    status text not null check (status in ('pending','running','found','unavailable','expired')),
    attempts integer not null default 0,
    next_attempt_at text not null,
    last_attempt_at text,
    last_result text,
    last_domain text,
    source_url text,
    fetched_at text,
    snippet text,
    enqueued_at text not null,
    primary key (event_key, field))`)
}

/**
 * **时间补齐该不该排一次**（判据只此一处）。
 *
 * 窗口：事件日期前 7 天开始；放弃点 = `min(入队时刻 + 24h, 事件日期次日 00:00Z)`
 * ——事件过后再写时刻既没用也可能写错。
 */
export function timeBackfillEligibility(input: Readonly<{
  timePrecision: 'minute' | 'date'
  /** 事件自己的日历日 `YYYY-MM-DD`（日期型按它归日，不随时区换算）。 */
  eventDate: string
  nowMs: number
  /** 首次判定的时刻（重试时传入队列里的那一行，保证放弃点稳定）。 */
  enqueuedAtMs?: number
}>): WebMetadataEligibility {
  // 源已给具体时刻：这一条不查（用户第 ③ 句：只在缺时刻时查）。
  if (input.timePrecision !== 'date') return { kind: 'skip', reason: 'not-date-only' }
  const eventDayMs = Date.parse(`${input.eventDate}T00:00:00.000Z`)
  if (!Number.isFinite(eventDayMs)) return { kind: 'skip', reason: 'not-due' }
  const dayMs = 24 * 60 * 60 * 1_000
  const windowStartMs = eventDayMs - webMetadataPolicy.leadMs
  const enqueuedAtMs = input.enqueuedAtMs ?? input.nowMs
  const giveUpMs = Math.min(enqueuedAtMs + webMetadataPolicy.giveUpAfterMs, eventDayMs + dayMs)
  if (input.nowMs < windowStartMs) return { kind: 'skip', reason: 'not-due' }
  if (input.nowMs >= giveUpMs) return { kind: 'skip', reason: 'expired' }
  return { kind: 'enqueue', dueAt: new Date(Math.max(windowStartMs, input.nowMs)).toISOString() }
}

/** 入队：同一 `(事件, 字段)` 只排一次；已在队里的不动（改 due 等于改历史）。 */
export function enqueueWebMetadata(database: DatabaseSync, rows: readonly WebMetadataRow[]): number {
  ensureWebMetadataTable(database)
  const insert = database.prepare(`insert or ignore into ${webMetadataPolicy.table}
    (event_key, field, metric_key, status, attempts, next_attempt_at, enqueued_at) values (?,?,?,'pending',0,?,?)`)
  let written = 0
  for (const row of rows) {
    written += Number(insert.run(row.eventKey, row.field, row.metricKey, row.nextAttemptAt, row.enqueuedAt).changes)
  }
  return written
}

/** 到点该跑的行（与值回补同一套状态词）。 */
export function dueWebMetadata(database: DatabaseSync, nowMs: number): readonly WebMetadataRow[] {
  ensureWebMetadataTable(database)
  const now = new Date(nowMs).toISOString()
  return (database.prepare(`select event_key, field, metric_key, status, attempts, next_attempt_at, enqueued_at
    from ${webMetadataPolicy.table} where status = 'pending' and next_attempt_at <= ?
    order by next_attempt_at asc`).all(now) as Record<string, unknown>[]).map((row) => Object.freeze({
    eventKey: String(row.event_key), field: String(row.field) as WebMetadataField,
    metricKey: String(row.metric_key), status: String(row.status) as WebMetadataStatus,
    attempts: Number(row.attempts), nextAttemptAt: String(row.next_attempt_at), enqueuedAt: String(row.enqueued_at)
  }))
}

/** 一次尝试落库：`no-means` 不重试（等到截止即 expired），其余按小时重排。 */
export function recordWebMetadataAttempt(database: DatabaseSync, input: Readonly<{
  eventKey: string; field: WebMetadataField; attemptedAt: string
  result: WebMetadataResult; domain?: string; sourceUrl?: string; snippet?: string; fetchedAt?: string
  /**
   * `last_result` 写成这一句（缺省＝`result`）：`no-means` 要把细分原因带进来
   * （没接线 / 开关关 / 没授权 / 供应商没就绪），否则队列里只看得到一个笼统的 `no-means`。
   */
  detail?: string
}>): void {
  ensureWebMetadataTable(database)
  /**
   * **次数用完即停**（Chief 2026-12-10 时长表）：`found` 收工、`no-means` 停手（不占次数），
   * 其余失败按小时重排，但用满 `maximumAttempts` 之后不再排——标 `unavailable` + `attempts-exhausted`。
   */
  const current = (database.prepare(`select attempts from ${webMetadataPolicy.table}
    where event_key = ? and field = ?`).get(input.eventKey, input.field) as { attempts?: number } | undefined)?.attempts ?? 0
  /**
   * **「没手段」不占次数、也不落终态**（2026-12-10）：以前 `no-means` 直接写 `unavailable`，
   * 手段修好后这些行再也不会被派（真库 6~8 条卡死）。现在它保持 `pending`、一小时后重试，
   * `attempts` 不加——一次请求都没发，不算一次尝试。
   */
  if (input.result === 'no-means') {
    const nextAttemptAt = new Date(Date.parse(input.attemptedAt) + webMetadataPolicy.retryIntervalMs).toISOString()
    database.prepare(`update ${webMetadataPolicy.table} set status = 'pending', last_attempt_at = ?,
        last_result = ?, next_attempt_at = ?
      where event_key = ? and field = ?`)
      .run(input.attemptedAt, input.detail ?? input.result, nextAttemptAt, input.eventKey, input.field)
    return
  }
  const triesAfterThis = Number(current) + 1
  const exhausted = triesAfterThis >= webMetadataPolicy.maximumAttempts
  const stops = input.result === 'found' ? 'found' : exhausted ? 'unavailable' : 'pending'
  const nextAttemptAt = input.result === 'found' || exhausted
    ? input.attemptedAt
    : new Date(Date.parse(input.attemptedAt) + webMetadataPolicy.retryIntervalMs).toISOString()
  database.prepare(`update ${webMetadataPolicy.table} set status = ?, attempts = attempts + 1,
      last_attempt_at = ?, last_result = ?, last_domain = coalesce(?, last_domain),
      source_url = coalesce(?, source_url), fetched_at = coalesce(?, fetched_at),
      snippet = coalesce(?, snippet), next_attempt_at = ?
    where event_key = ? and field = ?`)
    .run(stops, input.attemptedAt, exhausted ? 'attempts-exhausted' : (input.detail ?? input.result),
      input.domain ?? null, input.sourceUrl ?? null,
      input.fetchedAt ?? null, input.snippet ?? null, nextAttemptAt, input.eventKey, input.field)
}

export type WebBackfillReleaseTimeWriteResult =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; reason: 'invalid-instant' | 'date-disagrees' | 'user-edited-present' }>

/**
 * **网上补录的发布时刻写进覆盖层**（契约 §3.3）。
 *
 * 三条：瞬时必须是规范 UTC、日期与瞬时同一天；**读者手填过就不写**（存储侧也会挡一次，
 * 这里先判一次是为了给出可判定的原因）；查不到就**不调用这个函数**——不写就是「会期（无公布时刻）」。
 */
export async function writeWebBackfillReleaseTime(
  store: Pick<MacroCalendarReleaseTimeOverrideStore, 'set' | 'get'>,
  input: Readonly<{ eventKey: string; scheduledAt: string; scheduledDate: string; domain?: string
    updatedAt: string }>
): Promise<WebBackfillReleaseTimeWriteResult> {
  const canonical = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(input.scheduledAt)
  if (!canonical || !Number.isFinite(Date.parse(input.scheduledAt))) return { ok: false, reason: 'invalid-instant' }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.scheduledDate) || !input.scheduledAt.startsWith(`${input.scheduledDate}T`)) {
    return { ok: false, reason: 'date-disagrees' }
  }
  const existing = await store.get(input.eventKey)
  if (existing !== undefined && (existing.source ?? 'user-edited') === 'user-edited') {
    return { ok: false, reason: 'user-edited-present' }
  }
  const saved = await store.set({ eventKey: input.eventKey, scheduledAt: input.scheduledAt,
    scheduledDate: input.scheduledDate, updatedAt: input.updatedAt, source: 'web-backfill',
    ...(input.domain === undefined ? {} : { domain: input.domain }) })
  return saved === undefined ? { ok: false, reason: 'user-edited-present' } : { ok: true }
}
