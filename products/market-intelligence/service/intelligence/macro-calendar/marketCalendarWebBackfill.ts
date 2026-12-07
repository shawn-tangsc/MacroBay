import type { DatabaseSync } from 'node:sqlite'

/**
 * **网上回补待跑表**（用户 2026-12-07）。
 *
 * 一条发布到点后仍没有值，就让宏观事件分析师上网找：经济指标 **10 分钟**、央行活动/金融事件
 * **5 分钟**；没找到**每小时**再试一次；超过**24 小时**（从发布时刻算）放弃。
 *
 * 三条纪律写死在实现里：
 * 1. **范围只有两类**（用户 2026-12-08 收窄）：美国的一/二级经济指标，以及美国的央行活动、
 *    金融事件。其余（三级、未分级、未映射、非美国）**不进队、不重试、不调模型**。
 * 2. **判据只有一处**（`webBackfillEligibility`）：扫描、重试、回补三处都问它，不许各判一遍。
 * 3. **审计只记闭集**（`not-tiered` / `not-us` / `value-present` / `expired` / `not-due`），
 *    以后放范围时能看出被挡了多少；自由文本进不了这一列。
 */

export const webBackfillScope = Object.freeze({
  /** 只有美国进队（用户 2026-12-08）。 */
  countryCode: 'US',
  /** 经济指标首跳：发布 + 10 分钟。 */
  indicatorDelayMs: 10 * 60 * 1_000,
  /** 央行活动 / 金融事件首跳：发布 + 5 分钟。 */
  eventDelayMs: 5 * 60 * 1_000,
  /** 没找到就每小时再试。 */
  retryIntervalMs: 60 * 60 * 1_000,
  /** 超过 24 小时（从发布时刻算）放弃。 */
  cutoffMs: 24 * 60 * 60 * 1_000
})

/** 被挡的原因：**闭集**，只有这五个（写进 `last_result` / 审计，不用自由文本）。 */
export const webBackfillSkipReasons = ['not-us', 'not-tiered', 'value-present', 'expired', 'not-due'] as const
export type WebBackfillSkipReason = typeof webBackfillSkipReasons[number]

export type WebBackfillRelease = Readonly<{
  /** 稳定身份：`国家|指标码|期次`（与人工录入同一个拼法）。 */
  valueKey: string
  countryCode: string
  metricKey: string
  /** 事件类型；经济指标走分级，其余两类只要美国。 */
  eventType: 'economic-indicator' | 'central-bank-activity' | 'financial-event' | 'unknown'
  /** 发布时刻（UTC，canonical ISO）：**24 小时窗的锚**。 */
  releaseAt: string
  /** 该测度现在有没有值（`value_state === 'present'`）。 */
  hasValue: boolean
  /** 分级：一/二级才有资格（只对经济指标生效）。 */
  tier: 1 | 2 | 3 | undefined
  /** 时间精度：`date` 的行没有时刻，就没有「超时」可言——不进队。 */
  timePrecision: 'minute' | 'date'
}>

export type WebBackfillEligibility =
  | Readonly<{ kind: 'enqueue'; dueAt: string }>
  | Readonly<{ kind: 'skip'; reason: WebBackfillSkipReason }>

/**
 * **该不该为这条发布排一次网上回补**（判据只此一处）。
 *
 * 顺序就是「先挡范围、再挡时间」：范围不符的连审计原因都不用算时间，
 * 时间不符的也不必去看分级——两件事独立，顺序写死了才不会有人各判一遍。
 */
export function webBackfillEligibility(release: WebBackfillRelease, nowMs: number): WebBackfillEligibility {
  if (release.countryCode !== webBackfillScope.countryCode) return { kind: 'skip', reason: 'not-us' }
  // 经济指标要过分级；央行活动与金融事件没有分级，只要是美国就够（事件型永远不进名字位那套分级）。
  if (release.eventType === 'economic-indicator' && release.tier !== 1 && release.tier !== 2) {
    return { kind: 'skip', reason: 'not-tiered' }
  }
  // 未知事件类型不进队：连「该等多久」都判不出来，宁可不做（不猜）。
  if (release.eventType !== 'economic-indicator'
    && release.eventType !== 'central-bank-activity' && release.eventType !== 'financial-event') {
    return { kind: 'skip', reason: 'not-tiered' }
  }
  if (release.timePrecision === 'date') return { kind: 'skip', reason: 'not-due' }
  if (release.hasValue) return { kind: 'skip', reason: 'value-present' }
  const releaseMs = Date.parse(release.releaseAt)
  if (!Number.isFinite(releaseMs)) return { kind: 'skip', reason: 'not-due' }
  const delay = release.eventType === 'economic-indicator'
    ? webBackfillScope.indicatorDelayMs : webBackfillScope.eventDelayMs
  if (nowMs < releaseMs + delay) return { kind: 'skip', reason: 'not-due' }
  if (nowMs > releaseMs + webBackfillScope.cutoffMs) return { kind: 'skip', reason: 'expired' }
  return { kind: 'enqueue', dueAt: new Date(releaseMs + delay).toISOString() }
}

/** 下一次可重试时刻：`上一次 + 1 小时`（不提前、不堆积）。 */
export function nextWebBackfillAttemptAt(lastAttemptAt: string): string {
  return new Date(Date.parse(lastAttemptAt) + webBackfillScope.retryIntervalMs).toISOString()
}

export type WebBackfillRow = Readonly<{
  valueKey: string
  eventKey: string
  releaseAt: string
  measure: 'actual' | 'previous' | 'consensus'
  status: 'pending' | 'running' | 'found' | 'unavailable' | 'expired'
  attempts: number
  nextAttemptAt: string
}>

const EVENTS = 'mi_calendar_web_backfill'
const ATTEMPTS = 'mi_calendar_web_backfill_attempt'

/** 两件套（队列表 + 审计表）。幂等：重复调用不报错、不改已有数据。 */
export function ensureWebBackfillTables(database: DatabaseSync): void {
  database.exec(`create table if not exists ${EVENTS} (
    value_key text not null, measure text not null, event_key text not null, release_at text not null,
    status text not null check (status in ('pending','running','found','unavailable','expired')),
    attempts integer not null default 0, next_attempt_at text not null,
    last_attempt_at text, last_result text, last_domain text,
    source_url text, fetched_at text, snippet text,
    primary key (value_key, measure))`)
  database.exec(`create table if not exists ${ATTEMPTS} (
    value_key text not null, measure text not null, attempted_at text not null,
    result text not null, domain text, elapsed_ms integer not null,
    primary key (value_key, measure, attempted_at))`)
}

/**
 * 入队：**同一 (valueKey, measure) 只排一次**；已在队里的不动（`due_at` 改一次等于改历史）。
 * 返回真正新增的行数——扫描方据此打日志，不住在调用点自己算。
 */
export function enqueueWebBackfill(database: DatabaseSync, rows: readonly WebBackfillRow[]): number {
  ensureWebBackfillTables(database)
  const insert = database.prepare(`insert or ignore into ${EVENTS}
    (value_key, measure, event_key, release_at, status, attempts, next_attempt_at) values (?,?,?,?,'pending',0,?)`)
  let written = 0
  for (const row of rows) {
    // `node:sqlite` 的 `changes` 类型是 `number | bigint`（大整数计数）：显式收窄，别让 `+=` 推成联合类型。
    written += Number(insert.run(row.valueKey, row.measure, row.eventKey, row.releaseAt, row.nextAttemptAt).changes)
  }
  return written
}

/**
 * **到点该跑的行**：`status='pending'` 且 `next_attempt_at <= now` 且**未过期**（发布 + 24h 之前）。
 * 过期的不在这里出现——扫描方另有一条「到点判过期」的收尾，两件事不混一个查询。
 */
export function dueWebBackfill(database: DatabaseSync, nowMs: number): readonly WebBackfillRow[] {
  ensureWebBackfillTables(database)
  const now = new Date(nowMs).toISOString()
  const cutoff = new Date(nowMs - webBackfillScope.cutoffMs).toISOString()
  return database.prepare(`select value_key, event_key, release_at, measure, status, attempts, next_attempt_at
    from ${EVENTS} where status = 'pending' and next_attempt_at <= ? and release_at >= ?
    order by next_attempt_at asc`).all(now, cutoff) as unknown as readonly WebBackfillRow[]
}

/** 一次尝试的审计：**只记一行**，不刷日志（与 `onMissingSourceFeedId` 同一条教训）。 */
export function recordWebBackfillAttempt(database: DatabaseSync, input: Readonly<{
  valueKey: string; measure: WebBackfillRow['measure']; attemptedAt: string
  result: 'found' | 'not-found' | 'source-error' | 'no-page'; domain?: string; elapsedMs: number
}>): void {
  ensureWebBackfillTables(database)
  database.prepare(`insert or ignore into ${ATTEMPTS}
    (value_key, measure, attempted_at, result, domain, elapsed_ms) values (?,?,?,?,?,?)`)
    .run(input.valueKey, input.measure, input.attemptedAt, input.result,
      input.domain ?? null, input.elapsedMs)
}