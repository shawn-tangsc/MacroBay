import type { DatabaseSync } from 'node:sqlite'

import { calendarImportanceGradeForRow } from './calendarEventImportance'
import { calendarStandardTablePolicy } from './marketCalendarStandardPolicy'
import { sourceLabelsForWrite } from './marketCalendarSameIdentityWrite'
import { normalCalendarScheduledAt } from './marketCalendarStandardTable'
import type { CalendarStandardValuePlan } from './calendarStandardValueMerge'
import type { CalendarValueField } from './marketCalendarValueRevisionAudit'

/**
 * **「库里这一行现在长什么样」的一次读取**，以及「把这一笔写下去会不会改变任何内容」的判据（2026-12-14）。
 *
 * 为什么单独一个模块：双写 `marketCalendarStandardDualWrite` 已经贴着 500 行门禁，而这两件事
 * （读旧行 + 判等）本来就是「写入口的对照物」——它们必须与 `upsertCalendarStandardRow` 的
 * `on conflict … do update` **逐列对齐**，放在一起才看得住。
 *
 * 判据只有一条纪律：**说不准就写**。「多写一次」只是慢一次 fsync，「少写一次」是丢数据，
 * 两者代价不对称——所以凡是这一份看不准的（JSON 解不开、列是空的、来源要换、身份要动），
 * 一律返回「有变化」，让写入路径照旧跑。
 */

const VALUE_FIELDS = ['actual', 'previous', 'consensus'] as const

export type StoredStandardRow = Readonly<{
  /**
   * 库里那一行已落的值；`values_json` 解不开时为 `undefined`。
   *
   * `undefined` 与 `{}` 是两件事：前者是「读不准」，调用方必须当成会变、照写；后者是「确实还没有值」。
   */
  values: Readonly<Partial<Record<CalendarValueField, string>>> | undefined
  valueState: string | null
  scheduledDate: string | null
  scheduledAt: string | null
  timePrecision: string | null
  importanceGrade: string | null
  sourceLabel: string | null
  sourceLabelEn: string | null
  sourceProviderId: string | null
  sourceEventId: string | null
  sourceReleaseId: string | null
  parserVersion: string | null
  observedAt: string | null
  dataObservedAt: string | null
  numericJson: string | null
  valueSourceProviders: string | null
}>

const textOrNull = (value: unknown): string | null =>
  value === null || value === undefined ? null : String(value)

function parseStoredValues(raw: unknown): StoredStandardRow['values'] {
  if (raw === null || raw === undefined) return {}
  if (typeof raw !== 'string') return undefined
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
    const record = parsed as Record<string, unknown>
    const read = (field: CalendarValueField): string | undefined =>
      typeof record[field] === 'string' ? record[field] as string : undefined
    return {
      ...(read('actual') === undefined ? {} : { actual: read('actual') }),
      ...(read('previous') === undefined ? {} : { previous: read('previous') }),
      ...(read('consensus') === undefined ? {} : { consensus: read('consensus') })
    }
  } catch {
    return undefined
  }
}

/** 按**目标身份**读一行（审计的旧值、合并判据、跳写判据都用这一份，不各读一份）。 */
export function readStoredStandardRow(
  database: DatabaseSync,
  identity: Readonly<{ countryCode: string; metricKey: string; periodKey: string; firstScheduledDate: string }>
): StoredStandardRow | undefined {
  const row = database.prepare(`select values_json, value_state, scheduled_date, scheduled_at, time_precision,
      importance_grade, source_label, source_label_en, source_provider_id, source_event_id, source_release_id,
      parser_version, observed_at, data_observed_at, numeric_json, value_source_providers
    from ${calendarStandardTablePolicy.eventsTable}
    where country_code = ? and metric_key = ? and period_key = ? and first_scheduled_date = ? limit 1`)
    .get(identity.countryCode, identity.metricKey, identity.periodKey, identity.firstScheduledDate) as
    Record<string, unknown> | undefined
  if (row === undefined) return undefined
  return {
    values: parseStoredValues(row.values_json),
    valueState: textOrNull(row.value_state),
    scheduledDate: textOrNull(row.scheduled_date),
    scheduledAt: textOrNull(row.scheduled_at),
    timePrecision: textOrNull(row.time_precision),
    importanceGrade: textOrNull(row.importance_grade),
    sourceLabel: textOrNull(row.source_label),
    sourceLabelEn: textOrNull(row.source_label_en),
    sourceProviderId: textOrNull(row.source_provider_id),
    sourceEventId: textOrNull(row.source_event_id),
    sourceReleaseId: textOrNull(row.source_release_id),
    parserVersion: textOrNull(row.parser_version),
    observedAt: textOrNull(row.observed_at),
    dataObservedAt: textOrNull(row.data_observed_at),
    numericJson: textOrNull(row.numeric_json),
    valueSourceProviders: textOrNull(row.value_source_providers)
  }
}

/**
 * 只推 `observed_at`（写入时刻）。新鲜度判定只读 `max(observed_at)`（用户 2026-11-16 定死），
 * 内容没变、整行跳过时必须单独推这一列，否则「刚确认过的日历」会被判成过期。
 *
 * 只往前推：并发或时钟回拨时不许把这一列改早。
 */
export function touchCalendarStandardRowSeen(
  database: DatabaseSync,
  identity: Readonly<{ countryCode: string; metricKey: string; periodKey: string; firstScheduledDate: string }>,
  observedAt: string
): void {
  database.prepare(`update ${calendarStandardTablePolicy.eventsTable}
    set observed_at = case when observed_at is null or observed_at < ? then ? else observed_at end
    where country_code = ? and metric_key = ? and period_key = ? and first_scheduled_date = ?`)
    .run(observedAt, observedAt, identity.countryCode, identity.metricKey, identity.periodKey,
      identity.firstScheduledDate)
}

export type ContentUnchangedInput = Readonly<{
  stored: StoredStandardRow
  row: Readonly<{
    scheduledDate: string
    scheduledAt?: string
    sourceEventId: string
    sourceLabel?: string
    sourceReleaseId?: string
    numericJson?: string
    preserveProvenance?: boolean
  }>
  plan: CalendarStandardValuePlan
  providerId: string
  parserVersion: string
  identity: Readonly<{ countryCode: string; metricKey: string; periodKey: string; firstScheduledDate: string }>
  /** 与写入口同一判据算出来的精度（`upsertCalendarStandardRow` 里那一份）。 */
  timePrecision: 'minute' | 'date'
  /** 数据自身的观测时刻（`row.dataObservedAt ?? observedAt`），覆盖门按它比。 */
  dataObservedAt: string
}>

/**
 * 把这一笔写下去，库里那一行会**没有任何内容变化**吗？
 *
 * 逐列对照 `upsertCalendarStandardRow` 的 `on conflict … do update`：那里会重写的列，这里必须比到；
 * 那里**不重写**的列（`row_kind` / `status` / `identity_kind` / `series_id` / `first_published_*` /
 * `event_type` / `family_key` / `phase` / `day_timing` / `date_basis` / `web_backfill_json` /
 * `first_seen_at`）比较了也没有意义——写入根本不动它们。
 */
export function contentUnchanged(input: ContentUnchangedInput): boolean {
  const { stored, row, plan, identity } = input
  const storedValues = stored.values
  // 读不准就写：少写一次是丢数据，多写一次只是慢。
  if (storedValues === undefined) return false
  // 值：**合并后**要落的那几个字段与库里一字不差；没带（`keep:*`）的字段写入不动它，也不算变化。
  for (const field of VALUE_FIELDS) {
    const next = plan.values[field]
    if (next === undefined) continue
    if (storedValues[field] !== next) return false
  }
  // 值区状态：`present` 不可被降级，`missing` 只在旧值也为空时才算同一个事实。
  if (stored.valueState !== plan.valueState) return false
  // 显示日期（排期）：write 时整列覆盖。
  if (stored.scheduledDate !== row.scheduledDate) return false
  // 时刻：写的是 `coalesce(excluded, 已有)`，所以「没给」不会抹掉已有值；给了就必须与库里同一时刻。
  const scheduledAt = normalCalendarScheduledAt(row.scheduledAt)
  const storedScheduledAt = stored.scheduledAt === null || stored.scheduledAt.trim() === ''
    ? undefined
    : stored.scheduledAt
  if (scheduledAt === undefined) {
    if (storedScheduledAt !== undefined) return false
  } else if (scheduledAt !== storedScheduledAt) return false
  // 精度只从 `date` 升到 `minute`，不反向降；库里已是 minute 时这一列不变。
  if (input.timePrecision === 'minute' && stored.timePrecision !== 'minute') return false
  // 档每次重写都按身份重判（Chief 2026-11-24）：判出来与库里不同就是变化。
  const importanceGrade = calendarImportanceGradeForRow({
    countryCode: identity.countryCode, metricKey: identity.metricKey
  }) ?? null
  if (stored.importanceGrade !== importanceGrade) return false
  // 数据时刻：只有「更新或同等」才会覆盖（旧数据不许盖新数据）。
  const storedDataAt = stored.dataObservedAt ?? stored.observedAt
  if (storedDataAt !== null && input.dataObservedAt > storedDataAt) return false
  // 来源两列：不带 `preserveProvenance` 时是 last-write-wins，换来源就是内容变化。
  if (row.preserveProvenance !== true) {
    if (stored.sourceProviderId !== input.providerId) return false
    if (stored.sourceEventId !== row.sourceEventId) return false
  }
  // 值来源集合是 append-only 并集：本次来源已在集合里才不算变化（解不开就写）。
  if (!hasSourceProvider(stored.valueSourceProviders, input.providerId)) return false
  // `parser_version` 随每次写入前进：版本变了就是变化（这一列能回答「这些数是谁解析的」）。
  if (stored.parserVersion !== input.parserVersion) return false
  // 数值列：没带就保留；带了要一字不差（合并逻辑可能重排，宁可写一次）。
  if (row.numericJson !== undefined && stored.numericJson !== row.numericJson) return false
  // 两个名字：只填空值，但**换了名字**是内容变化——用写入口同一个函数算「要写什么」再比。
  if (row.sourceLabel !== undefined && row.sourceLabel.trim() !== '') {
    const next = sourceLabelsForWrite({
      metricKey: identity.metricKey, periodKey: identity.periodKey,
      firstScheduledDate: identity.firstScheduledDate,
      sourceLabel: stored.sourceLabel, sourceLabelEn: stored.sourceLabelEn
    }, row.sourceLabel)
    if (next.sourceLabel !== stored.sourceLabel) return false
    if (next.sourceLabelEn !== stored.sourceLabelEn) return false
  }
  // 判别器：写的是 `coalesce(已有, 新的)`，已有值为空而这一笔能补上就是内容变化。
  if (stored.sourceReleaseId === null && row.sourceReleaseId !== undefined) return false
  return true
}

function hasSourceProvider(raw: string | null, providerId: string): boolean {
  if (raw === null) return false
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) && parsed.some((entry) => entry === providerId)
  } catch {
    return false
  }
}
