import type { DatabaseSync } from 'node:sqlite'

import { isWithinBackfillMaximumAge } from './marketCalendarBackfillAge'
import { macroCalendarValueOverridePolicy } from './macroCalendarValueKey'
import { isCalendarValueKey } from './macroCalendarValueKey'
import { parseWebBackfillJson } from './macroCalendarWebBackfillValues'
import type { CalendarWebBackfillByMeasure, CalendarWebBackfillMeasure } from './macroCalendarWebBackfillValues'
import { calendarStandardTablePolicy } from './marketCalendarStandardPolicy'
import { upsertCalendarStandardRow } from './marketCalendarStandardTable'
import {
  consensusBackfillDurations, nextConsensusAttemptAt, remainingAttempts, valueBackfillDurations
} from './calendarTaskDurations'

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

/**
 * 值/共识回补的**时间口径**：数值全部来自 `calendarTaskDurations`（唯一一处定义），
 * 这里只给「本任务用哪一段」，不再写死任何一个数。
 */
export const webBackfillScope = Object.freeze({
  /** 只有美国进队（用户 2026-12-08）。 */
  countryCode: 'US',
  /** 经济指标首跳：发布 + 10 分钟。 */
  indicatorDelayMs: valueBackfillDurations.indicatorStartAfterMs,
  /** 央行活动 / 金融事件首跳：发布 + 5 分钟。 */
  eventDelayMs: valueBackfillDurations.eventStartAfterMs,
  /** 没找到就每小时再试。 */
  retryIntervalMs: valueBackfillDurations.intervalMs,
  /** 最多 6 次尝试（Chief 2026-12-10）。 */
  maximumAttempts: valueBackfillDurations.maximumAttempts,
  /** 超过 24 小时（从发布时刻算）放弃。 */
  cutoffMs: valueBackfillDurations.deadlineAfterMs,
  /** 共识的窗口：发布前 24 小时起、发布后 10 分钟止。 */
  consensusLeadMs: consensusBackfillDurations.leadMs,
  consensusTailMs: consensusBackfillDurations.tailAfterReleaseMs
})

/** 被挡的原因：**闭集**，只有这五个（写进 `last_result` / 审计，不用自由文本）。 */
export const webBackfillSkipReasons = ['not-us', 'not-tiered', 'value-present', 'expired', 'not-due', 'too-old'] as const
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
  /**
   * **这次问的是哪个测度**（用户 2026-12-10 共识回补）：三个测度的窗口不同，
   * 判据必须知道自己被问的是哪一个，不能拿「这条发布有没有值」一把尺子量三件事。
   */
  measure: CalendarWebBackfillMeasure
  /**
   * **逐测度**有没有值（`actual` / `previous` / `consensus` 各一格）。
   *
   * 以前是一个 `hasValue`，读的是 `value_state === 'present'`——那是 `actual` 的存在性；
   * 用它判共识，会让「有实际值、没有预期」的发布永远不进共识队列（A2 那条红证）。
   * 共识有没有值要看它自己：标准行的 consensus，或已抓到的网上共识。
   */
  hasMeasure: Readonly<Record<'actual' | 'previous' | 'consensus', boolean>>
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
/**
 * **补值最多往回一个月**（用户 2026-12-15）——唯一判据，三条路（自动队列 / 手动补采 / 时刻官网补全）
 * 都不许各写一套窗口。
 *
 * 基准是**事件发布日**（`releaseAt` / `scheduledDate`）与「今天」相差 ≤ 30 天，不是写入时刻：
 * 补值补的是那一期发布缺的数，离发布越远越没有补的意义。解析不出日期时**放行**（不拿
 * 「读不到」当「过期」把真活挡掉），更紧的窗口（值回补 24 小时、手动只补今天）照旧生效。
 */
export function webBackfillEligibility(release: WebBackfillRelease, nowMs: number): WebBackfillEligibility {
  /**
   * **补值最多往回一个月**（用户 2026-12-15：「补值最多补往前一个月」）。
   * 判据只在这一处（`isWithinBackfillMaximumAge`），三条路共用；现有的更紧窗口照旧。
   */
  if (!isWithinBackfillMaximumAge(release.releaseAt, nowMs)) return { kind: 'skip', reason: 'too-old' }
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
  const releaseMs = Date.parse(release.releaseAt)
  /**
   * **共识走它自己的窗口**（用户 2026-12-10）：发布前 24 小时起、发布后 10 分钟止。
   * 日期型事件没有时刻、锚不住「前 24 小时」，取**当天 00:00Z** 做锚、窗口放到次日 +10 分钟——
   * 宁可多试几次，也不在发布前停手（这条只对共识生效，其余测度仍按「日期型不进队」）。
   */
  if (release.measure === 'consensus') {
    if (release.hasMeasure.consensus) return { kind: 'skip', reason: 'value-present' }
    if (!Number.isFinite(releaseMs)) return { kind: 'skip', reason: 'not-due' }
    const dayMs = 24 * 60 * 60 * 1_000
    const startMs = releaseMs - webBackfillScope.consensusLeadMs
    const endMs = release.timePrecision === 'date'
      ? releaseMs + dayMs + webBackfillScope.consensusTailMs
      : releaseMs + webBackfillScope.consensusTailMs
    if (nowMs < startMs) return { kind: 'skip', reason: 'not-due' }
    if (nowMs > endMs) return { kind: 'skip', reason: 'expired' }
    return { kind: 'enqueue', dueAt: new Date(startMs).toISOString() }
  }
  if (release.timePrecision === 'date') return { kind: 'skip', reason: 'not-due' }
  if (release.hasMeasure[release.measure]) return { kind: 'skip', reason: 'value-present' }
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
  /**
   * 读者手动派的那一条落在哪个群（用户 2026-12-11：一件事一个群）。
   * 自动每 10 分钟一拍**没有这个键**——`group_name` 保持 NULL，殿上也不会写「值在群里」。
   */
  groupName?: string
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
  /**
   * **替代值必须可追溯**（Chief 2026-12-10，§2.4）：以前只记「找到了」，不记「找到了几」。
   * 追加两列（幂等）：`value_display` 是那次抓到的数，`source_url` 是它的出处——
   * 「两源不一致」要并列 2–3 个数与各自域名，只能从这里读。
   */
  const columns = database.prepare(`select name from pragma_table_info('${ATTEMPTS}')`).all() as Array<{ name: string }>
  if (!columns.some((column) => column.name === 'value_display')) {
    database.exec(`alter table ${ATTEMPTS} add column value_display text`)
  }
  if (!columns.some((column) => column.name === 'source_url')) {
    database.exec(`alter table ${ATTEMPTS} add column source_url text`)
  }
  /**
   * **这一条是谁手动派出来的、值在哪个群**（用户 2026-12-11：一件事一个群）。
   * 只有读者手动派的那条写它；自动每 10 分钟一拍**一律 NULL**（否则侧栏一小时积六个群）。
   * 幂等 ADD COLUMN，可空——老行没有这个值就是「不是手动派的」。
   */
  const eventColumns = database.prepare(`select name from pragma_table_info('${EVENTS}')`).all() as Array<{ name: string }>
  if (!eventColumns.some((column) => column.name === 'group_name')) {
    database.exec(`alter table ${EVENTS} add column group_name text`)
  }
}

/** 把群名写到这一条任务上（手动派单才写；失败只记日志，不影响取证）。 */
export function setWebBackfillGroupName(database: DatabaseSync, input: Readonly<{
  valueKey: string; measure: string; groupName: string
}>): void {
  ensureWebBackfillTables(database)
  database.prepare(`update ${EVENTS} set group_name = ? where value_key = ? and measure = ?`)
    .run(input.groupName, input.valueKey, input.measure)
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
  // **列名到字段名的翻译只在这里**：直接 `as WebBackfillRow` 会拿到 snake_case 的键，
  // 上一版就是这么写的——调用方读 `row.valueKey` 得到 undefined，绑定 SQLite 参数当场抛错。
  return (database.prepare(`select value_key, event_key, release_at, measure, status, attempts, next_attempt_at, group_name
    from ${EVENTS} where status = 'pending' and next_attempt_at <= ? and release_at >= ? and attempts < ?
    order by release_at asc, next_attempt_at asc`).all(now, cutoff, webBackfillScope.maximumAttempts) as Record<string, unknown>[]).map((row) =>
    Object.freeze({
      valueKey: String(row.value_key), eventKey: String(row.event_key), releaseAt: String(row.release_at),
      measure: String(row.measure) as WebBackfillRow['measure'],
      status: String(row.status) as WebBackfillRow['status'],
      attempts: Number(row.attempts), nextAttemptAt: String(row.next_attempt_at),
      ...(row.group_name === null || row.group_name === undefined ? {} : { groupName: String(row.group_name) })
    }))
}

/** 一次尝试的审计：**只记一行**，不刷日志（与 `onMissingSourceFeedId` 同一条教训）。 */
export function recordWebBackfillAttempt(database: DatabaseSync, input: Readonly<{
  valueKey: string; measure: WebBackfillRow['measure']; attemptedAt: string
  result: WebBackfillAttemptResult; domain?: string; elapsedMs: number
  /** 抓到的那次数（替代值并列用）：没有值就不传，不写空串。 */
  valueDisplay?: string
  /** 抓到时的出处（替代值并列用）：只在该次真的找到时记。 */
  sourceUrl?: string
}>): void {
  ensureWebBackfillTables(database)
  database.prepare(`insert or ignore into ${ATTEMPTS}
    (value_key, measure, attempted_at, result, domain, elapsed_ms, value_display, source_url)
    values (?,?,?,?,?,?,?,?)`)
    .run(input.valueKey, input.measure, input.attemptedAt, input.result,
      input.domain ?? null, input.elapsedMs, input.valueDisplay ?? null, input.sourceUrl ?? null)
}
/** 一次尝试的结果闭集：四种「尝试结论」+ 写回被拒的每一种原因（拒写也要留一行审计）。 */
export const webBackfillWriteRejections = [
  'invalid-value-key', 'source-type-not-agent-web', 'missing-source-url', 'invalid-source-url',
  'missing-fetched-at', 'invalid-fetched-at', 'missing-snippet', 'snippet-too-long',
  'invalid-value', 'row-absent', 'row-ambiguous', 'value-present'
] as const
export type WebBackfillWriteRejection = typeof webBackfillWriteRejections[number]
export type WebBackfillAttemptResult =
  'found' | 'not-found' | 'source-error' | 'no-page' | 'no-means' | WebBackfillWriteRejection

/** 原文片段上限（用户口径 280 字）：不是给人读长文，是让人能一眼复核那个数。 */
export const webBackfillSnippetMaximum = 280
/** 网址上限：防止把整段搜索结果当 URL 塞进来。 */
const sourceUrlMaximum = 2_000

export type WebBackfillWriteResult =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; reason: WebBackfillWriteRejection }>

export type WebBackfillWriteInput = Readonly<{
  /** 值身份 `国家|指标码|期次`（与 `calendarValueKey` 同一拼法）。 */
  valueKey: string
  measure: CalendarWebBackfillMeasure
  /** 发布时刻（UTC，canonical ISO）：用来在标准表里定位那一次发布。 */
  releaseAt: string
  value: string
  /** 来源类型：闭集只有 `agent-web`（分析师上网取证）。 */
  sourceType: string
  sourceUrl: string
  fetchedAt: string
  snippet: string
  /**
   * 这一次尝试的时刻（默认取现在）。审计行以它做主键的一段，同一毫秒内两次尝试会被
   * `insert or ignore` 静默吞掉第二行——派单方传自己那一拍的时刻，两次抓取也能分开记。
   */
  attemptedAt?: string
}>

/** 域名由 URL 派生（同一条事实不写两遍）；host 取不到就没有域名。 */
export function domainOfSourceUrl(sourceUrl: string): string | undefined {
  try {
    const parsed = new URL(sourceUrl)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined
    return parsed.hostname === '' ? undefined : parsed.hostname
  } catch { return undefined }
}

/**
 * **写回一个网上找来的值**（Chief 2026-12-07：写回只走 `upsertCalendarStandardRow`，分析师不拼 SQL）。
 *
 * 五条纪律：
 * 1. 四项来源信息（类型 / URL / 抓取时刻 / 片段）缺一项就**拒写**，并记一行审计说明原因；
 * 2. 只补**没有源值**的那个测度：已有源值就拒写（`value-present`），不覆盖；
 * 3. 官方值到达后让位是**读侧**的事：这一列不删、官方值写进 `values_json` 后回补值自然不再被采用；
 * 4. 回补值**不触发偏离通知**（只认官方/源值），但参与显示与预期差；
 * 5. 每次尝试只记一行审计，找不到目标行也记（`row-absent` / `row-ambiguous`），不猜。
 */
export function writeWebBackfillValue(database: DatabaseSync, input: WebBackfillWriteInput): WebBackfillWriteResult {
  ensureWebBackfillTables(database)
  const attemptedAt = input.attemptedAt ?? new Date().toISOString()
  const reject = (reason: WebBackfillWriteRejection, domain?: string, foundValue?: string): WebBackfillWriteResult => {
    /**
     * 拒写也留一行审计：不记的话「为什么这个值没写进去」只剩调用方的日志，库里查不到。
     * **拒的那次也要记下抓到的数**（Chief 2026-12-10 §2.4）：`value-present` 不是「没找到」，
     * 是「找到了另一个数」——它就是冲突并列里的那一条替代值。
     */
    recordWebBackfillAttempt(database, {
      valueKey: input.valueKey, measure: input.measure, attemptedAt, result: reason,
      ...(domain === undefined ? {} : { domain }), elapsedMs: 0,
      ...(reason === 'value-present' && input.value.trim() !== ''
        ? { valueDisplay: input.value.trim(), sourceUrl: input.sourceUrl.trim() } : {})
    })
    markWebBackfillAttempt(database, {
      valueKey: input.valueKey, measure: input.measure, attemptedAt, result: reason,
      ...(domain === undefined ? {} : { domain })
    })
    return Object.freeze({ ok: false, reason })
  }

  if (!isCalendarValueKey(input.valueKey)) return reject('invalid-value-key')
  if (input.sourceType !== 'agent-web') return reject('source-type-not-agent-web')
  const sourceUrl = input.sourceUrl.trim()
  if (sourceUrl === '') return reject('missing-source-url')
  const domain = sourceUrl.length > sourceUrlMaximum ? undefined : domainOfSourceUrl(sourceUrl)
  if (sourceUrl.length > sourceUrlMaximum || domain === undefined) return reject('invalid-source-url', domain)
  if (input.fetchedAt.trim() === '') return reject('missing-fetched-at', domain)
  if (!macroCalendarValueOverridePolicy.canonicalUtcPattern.test(input.fetchedAt)) {
    return reject('invalid-fetched-at', domain)
  }
  const snippet = input.snippet.trim()
  if (snippet === '') return reject('missing-snippet', domain)
  if (snippet.length > webBackfillSnippetMaximum) return reject('snippet-too-long', domain)
  const value = input.value.trim()
  if (value === '' || value.length > macroCalendarValueOverridePolicy.displayValueMaxLength
    || !macroCalendarValueOverridePolicy.allowedDisplayValue.test(value)) {
    return reject('invalid-value', domain)
  }

  const [countryCode, metricKey, periodKey] = input.valueKey.split('|') as [string, string, string]
  // 目标行由「身份三段 + 这次发布」定位：同期的修订会有多行，按发布时刻挑那一次；挑了多条就停下，不猜。
  const candidates = database.prepare(`select country_code, metric_key, period_key, first_scheduled_date,
      scheduled_date, scheduled_at, time_precision, row_kind, status, identity_kind, source_label,
      source_label_en, series_id, importance, values_json, numeric_json, source_provider_id,
      source_event_id, parser_version, observed_at, first_seen_at, data_observed_at, event_type,
      web_backfill_json
    from ${calendarStandardTablePolicy.eventsTable}
    where country_code = ? and metric_key = ? and period_key = ?`).all(countryCode, metricKey, periodKey) as
    Record<string, unknown>[]
  const releaseDay = input.releaseAt.slice(0, 10)
  const matched = candidates.filter((row) => row.scheduled_at === input.releaseAt || row.scheduled_date === releaseDay)
  if (matched.length === 0) return reject('row-absent', domain)
  if (matched.length > 1) return reject('row-ambiguous', domain)
  const row = matched[0]!
  const current = readValuesOf(row.values_json)[input.measure]
  if (current !== undefined && current.trim() !== '') return reject('value-present', domain)

  const backfill: CalendarWebBackfillByMeasure = Object.freeze({
    ...parseWebBackfillJson(row.web_backfill_json),
    [input.measure]: Object.freeze({
      value, provider: 'agent-web' as const, sourceUrl, fetchedAt: input.fetchedAt, snippet, domain
    })
  })
  upsertCalendarStandardRow(database, {
    countryCode: String(row.country_code), metricKey: String(row.metric_key),
    periodKey: String(row.period_key), scheduledDate: String(row.scheduled_date),
    firstScheduledDate: String(row.first_scheduled_date),
    ...(row.scheduled_at === null || row.scheduled_at === undefined ? {} : { scheduledAt: String(row.scheduled_at) }),
    timePrecision: String(row.time_precision) === 'minute' ? 'minute' : 'date',
    rowKind: String(row.row_kind) === 'estimate' ? 'estimate' : 'release',
    status: String(row.status) as never,
    identityKind: String(row.identity_kind) === 'source' ? 'source' : 'code',
    ...(row.source_label === null ? {} : { sourceLabel: String(row.source_label) }),
    ...(row.source_label_en === null || row.source_label_en === undefined
      ? {} : { sourceLabelEn: String(row.source_label_en) }),
    ...(row.series_id === null || row.series_id === undefined ? {} : { seriesId: String(row.series_id) }),
    ...(row.importance === null ? {} : { importance: String(row.importance) as never }),
    // **值一个字不动**：`values_json` 传空对象 = 这一列保持原样（upsert 的 `excluded.values_json = '{}'` 分支）。
    valuesJson: '{}',
    ...(row.numeric_json === null || row.numeric_json === undefined ? {} : { numericJson: String(row.numeric_json) }),
    webBackfillJson: JSON.stringify(backfill),
    // 来源两列**不改**：这一行的值是谁给的仍然按 values_json 那部分回答（回补值有自己的列）。
    preserveProvenance: true,
    ...(row.event_type === null ? {} : { eventType: String(row.event_type) as never }),
    sourceProviderId: String(row.source_provider_id),
    sourceEventId: String(row.source_event_id),
    parserVersion: String(row.parser_version),
    // 观测时刻沿用源那一份：回补不改变「这一行是什么时候被看到的」，只多了一列回补值。
    observedAt: String(row.observed_at),
    firstSeenAt: String(row.first_seen_at),
    ...(row.data_observed_at === null || row.data_observed_at === undefined
      ? {} : { dataObservedAt: String(row.data_observed_at) })
  })

  database.prepare(`update ${EVENTS} set status = 'found', attempts = attempts + 1,
      last_attempt_at = ?, last_result = 'found', last_domain = ?, source_url = ?, fetched_at = ?, snippet = ?
    where value_key = ? and measure = ?`)
    .run(attemptedAt, domain, sourceUrl, input.fetchedAt, snippet, input.valueKey, input.measure)
  recordWebBackfillAttempt(database, {
    valueKey: input.valueKey, measure: input.measure, attemptedAt, result: 'found', domain, elapsedMs: 0,
    valueDisplay: value, sourceUrl
  })
  return Object.freeze({ ok: true })
}

function readValuesOf(raw: unknown): Readonly<Record<string, string>> {
  if (typeof raw !== 'string') return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.freeze(Object.fromEntries(Object.entries(parsed as Record<string, unknown>)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string')))
  } catch { return {} }
}

/**
 * **冲突并列**（Chief 2026-12-10 §2.4）：同一格上「与有效值不同」的网上尝试。
 *
 * 有效值不变（先到的那次仍是显示值），新值不覆盖；新值**也不丢**——读者要能看到
 * 「两源不一致」时并排的两个数与各自域名。最多 3 条、按抓取时间倒序；
 * 与有效值相同的尝试不并列（那是同一条事实的重复抓到，不是冲突）。
 */
export function webBackfillAlternates(database: DatabaseSync, input: Readonly<{
  valueKey: string
  measure: CalendarWebBackfillMeasure
  /** 当前显示的那个值；没有就不列替代值（没有可比的「一致」）。 */
  effective?: string
}>): readonly Readonly<{ value: string; domain?: string; sourceUrl?: string; fetchedAt: string }>[] {
  ensureWebBackfillTables(database)
  if (input.effective === undefined) return Object.freeze([])
  const rows = database.prepare(`select value_display, domain, source_url, attempted_at
    from ${ATTEMPTS} where value_key = ? and measure = ? and value_display is not null
    order by attempted_at desc limit 12`).all(input.valueKey, input.measure) as Record<string, unknown>[]
  const seen = new Set<string>()
  const out: Array<Readonly<{ value: string; domain?: string; sourceUrl?: string; fetchedAt: string }>> = []
  for (const row of rows) {
    const value = String(row.value_display)
    if (value.trim() === '' || value === input.effective || seen.has(value)) continue
    seen.add(value)
    out.push(Object.freeze({
      value,
      ...(row.domain === null || row.domain === undefined ? {} : { domain: String(row.domain) }),
      ...(row.source_url === null || row.source_url === undefined ? {} : { sourceUrl: String(row.source_url) }),
      fetchedAt: String(row.attempted_at)
    }))
    if (out.length === 3) break
  }
  return Object.freeze(out)
}

/** 一次失败的尝试落到队列行上（时间 + 结果 + 域名）；行不在也不报错——审计已单独记了一行。 */
function markWebBackfillAttempt(database: DatabaseSync, input: Readonly<{
  valueKey: string; measure: WebBackfillRow['measure']; attemptedAt: string
  result: WebBackfillAttemptResult; domain?: string
}>): void {
  database.prepare(`update ${EVENTS} set attempts = attempts + 1, last_attempt_at = ?, last_result = ?,
      last_domain = ?, next_attempt_at = ?
    where value_key = ? and measure = ?`)
    .run(input.attemptedAt, input.result, input.domain ?? null, nextWebBackfillAttemptAt(input.attemptedAt),
      input.valueKey, input.measure)
}

/**
 * **通知侧的唯一判据**：网上回补的值不产生偏离通知（Chief 2026-12-07：通知只认官方/源值）。
 *
 * 放在这里而不是通知模块里，是因为它读的是**同一份来源标记**（`valueSources.actual`）：
 * 判据一分为二地方写，迟早出现「界面上标着网上回补、通知却按官方口径发了」。
 */
export function withoutWebBackfillActuals<Event extends Readonly<{ valueSources?: Readonly<{ actual?: string }> }>>(
  events: readonly Event[]
): readonly Event[] {
  return events.filter((event) => event.valueSources?.actual !== 'web-backfill')
}
