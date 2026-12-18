import type { DatabaseSync } from 'node:sqlite'

import { calendarStandardTablePolicy } from '../marketCalendarStandardPolicy'
import { calendarEventKeyOfIdentity } from '../../schema/marketCalendarEventIdentity'

/**
 * **旧键形状的解读行 → 标准表 UUID**（用户 2026-12-13：「该修的去修啊」）。
 *
 * 背景：读侧只按标准表事件身份的 UUID 查（`calendarEventKeyOfIdentity`），而库里还留着按旧
 * revision 形状写的行（`US.REAL_AHE.NONE.MOM.RELEASE.2026-M11`）。按 UUID 查不到 → 读侧当成
 * 「不适用」→ 失败提示与重试按钮永远不出现。这是「身份只留一种」那条口径的残余。
 *
 * 三条规矩：
 * 1. **只改 `event_key`**：`text` / `state` / `failure_code` / `generated_at` 一个字不动；
 * 2. **幂等**：第二次跑扫描到 0 条旧键就结束，不产生任何写入；
 * 3. **冲突不丢正文**：目标 `(uuid, dataKey, locale)` 已有行时，留 `generated_at` 较新的一行；
 *    若被留的那行没有正文而另一行有，就把正文搬过去再删并——绝不静默丢掉唯一一份正文。
 */
export type InterpretationKeyMigrationOutcome = Readonly<{
  /** 表里一共扫到多少行。 */
  scanned: number
  /** 旧键形状的行（需要处理的）。 */
  legacy: number
  /** 改写了几条 `event_key`。 */
  migrated: number
  /** 与已有 UUID 行并成一条的。 */
  merged: number
  /** 处理不了的（附原因，供报告与日志）。 */
  skipped: readonly Readonly<{ eventKey: string; reason: string }>[]
}>

export type LegacyInterpretationRow = Readonly<{
  eventKey: string
  dataKey: string
  locale: string
  state: string
  text: string | null
  generatedAt: string
  failureCode: string | null
}>

/** UUID 形状判据（**不用 LIKE 猜**：连字符位置对不上就不是）。 */
export function isEventKeyUuidShaped(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(value)
}

/**
 * 旧 revision 形状 → 稳定身份：把 `.RELEASE.` 之前那一段指标码与之后那段期次拆开
 * （例：`<国家>.<测度>.<口径>.<量纲>.RELEASE.<期次>` → `{ countryCode, metricKey, periodKey }`）。
 * 认不出就返回 undefined（不猜、不硬改）。
 */
export function legacyInterpretationIdentityOf(eventKey: string): Readonly<{
  countryCode: string; metricKey: string; periodKey: string
}> | undefined {
  const marker = eventKey.indexOf('.RELEASE.')
  if (marker <= 0) return undefined
  const metricKey = eventKey.slice(0, marker)
  const periodToken = eventKey.slice(marker + '.RELEASE.'.length).trim()
  const countryCode = metricKey.split('.')[0] ?? ''
  if (countryCode === '' || !metricKey.startsWith(`${countryCode}.`)) return undefined
  // `2026-M10` → `2026-10`；已经是 `2026-11` 这种就不动。
  const periodKey = /^\d{4}-M(\d{2})$/u.test(periodToken)
    ? periodToken.replace(/^(\d{4})-M(\d{2})$/u, '$1-$2')
    : periodToken
  if (!/^\d{4}-(?:\d{2}|M\d{2})$/u.test(periodKey)) return undefined
  return Object.freeze({ countryCode, metricKey, periodKey })
}

/** 表里所有旧键形状的行（迁移与备份都只认这一份判据）。 */
export function legacyInterpretationRowsOf(database: DatabaseSync): readonly LegacyInterpretationRow[] {
  const rows = database.prepare(`select event_key, data_key, locale, state, text, generated_at, failure_code
    from mi_macro_calendar_event_interpretation`).all() as Array<Record<string, unknown>>
  const legacy: LegacyInterpretationRow[] = []
  for (const row of rows) {
    const eventKey = String(row.event_key)
    if (isEventKeyUuidShaped(eventKey)) continue
    legacy.push(Object.freeze({
      eventKey, dataKey: String(row.data_key), locale: String(row.locale),
      state: String(row.state), text: row.text === null ? null : String(row.text),
      generatedAt: String(row.generated_at),
      failureCode: row.failure_code === null ? null : String(row.failure_code)
    }))
  }
  return Object.freeze(legacy)
}

/** 标准表里这一条事件的首发布日（UUID 派生需要它；没有就说明事件不在库里，不改）。 */
function firstScheduledDateOf(database: DatabaseSync, identity: Readonly<{
  countryCode: string; metricKey: string; periodKey: string
}>): string | undefined {
  const row = database.prepare(`select first_scheduled_date from ${calendarStandardTablePolicy.eventsTable}
    where country_code = ? and metric_key = ? and period_key = ?
    order by scheduled_date desc limit 1`)
    .get(identity.countryCode, identity.metricKey, identity.periodKey) as { first_scheduled_date?: string } | undefined
  const first = row?.first_scheduled_date
  return typeof first === 'string' && first.trim() !== '' ? first : undefined
}

export function migrateLegacyInterpretationKeys(database: DatabaseSync): InterpretationKeyMigrationOutcome {
  const legacy = legacyInterpretationRowsOf(database)
  const skipped: Array<Readonly<{ eventKey: string; reason: string }>> = []
  let migrated = 0
  let merged = 0
  for (const row of legacy) {
    const identity = legacyInterpretationIdentityOf(row.eventKey)
    if (identity === undefined) {
      skipped.push(Object.freeze({ eventKey: row.eventKey, reason: 'unparsable-legacy-key' }))
      continue
    }
    const firstScheduledDate = firstScheduledDateOf(database, identity)
    if (firstScheduledDate === undefined) {
      skipped.push(Object.freeze({ eventKey: row.eventKey, reason: 'event-not-found' }))
      continue
    }
    const uuid = calendarEventKeyOfIdentity({ ...identity, firstScheduledDate })
    if (uuid === row.eventKey) continue
    const existing = database.prepare(`select event_key, state, text, generated_at from mi_macro_calendar_event_interpretation
      where event_key = ? and data_key = ? and locale = ?`).get(uuid, row.dataKey, row.locale) as
      { event_key: string; state: string; text: string | null; generated_at: string } | undefined
    if (existing === undefined) {
      database.prepare(`update mi_macro_calendar_event_interpretation set event_key = ?
        where event_key = ? and data_key = ? and locale = ?`).run(uuid, row.eventKey, row.dataKey, row.locale)
      migrated += 1
      continue
    }
    // 冲突：留较新的一行；被留的那行没有正文而旧行有时，把正文搬过去（绝不丢唯一一份正文）。
    const legacyIsNewer = row.generatedAt > existing.generated_at
    if (legacyIsNewer && (existing.text === null || existing.text === '') && row.text !== null) {
      database.prepare(`update mi_macro_calendar_event_interpretation
        set state = ?, text = ?, failure_code = ?, generated_at = ?
        where event_key = ? and data_key = ? and locale = ?`)
        .run(row.state, row.text, row.failureCode, row.generatedAt, uuid, row.dataKey, row.locale)
    }
    database.prepare(`delete from mi_macro_calendar_event_interpretation
      where event_key = ? and data_key = ? and locale = ?`).run(row.eventKey, row.dataKey, row.locale)
    merged += 1
  }
  const scanned = Number((database.prepare('select count(*) as n from mi_macro_calendar_event_interpretation')
    .get() as { n: number }).n)
  return Object.freeze({ scanned, legacy: legacy.length, migrated, merged, skipped: Object.freeze(skipped) })
}
