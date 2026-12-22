import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { calendarEventKeyOfIdentity } from '../../schema/marketCalendarEventIdentity'
import { readCalendarInterpretation } from './calendarEventInterpretationStore'
import {
  isEventKeyUuidShaped, legacyInterpretationIdentityOf, legacyInterpretationRowsOf,
  migrateLegacyInterpretationKeys
} from './calendarInterpretationKeyMigration'

/**
 * **旧键形状的解读行 → 标准表 UUID**（用户 2026-12-13「该修的去修啊」）。
 * 旧代码按 revision 形状写（`US.CPI.SA.MOM.RELEASE.2026-M10`），读侧按 UUID 查 → 永远查不到 →
 * 失败提示与重试按钮都不出现。这一组用例钉：迁移后能按 UUID 读到、幂等、冲突不丢正文。
 */
const openDatabase = (): DatabaseSync => {
  const database = new DatabaseSync(':memory:')
  database.exec(`create table if not exists mi_calendar_events (
    country_code text not null, metric_key text not null, period_key text not null,
    scheduled_date text not null, first_scheduled_date text not null,
    primary key (country_code, metric_key, period_key, first_scheduled_date))`)
  database.exec(`create table if not exists mi_macro_calendar_event_interpretation (
    event_key text not null, data_key text not null, locale text not null,
    generation integer not null default 1, state text not null,
    text text, model_ref text, generated_at text not null, snapshot_hash text not null,
    evidence_scope_json text not null, failure_code text, delivered_json text,
    primary key (event_key, data_key, locale, generation))`)
  return database
}

const seedEvent = (database: DatabaseSync, input: Readonly<{ metricKey: string; periodKey: string
  firstScheduledDate: string }>): string => {
  database.prepare(`insert into mi_calendar_events
    (country_code, metric_key, period_key, scheduled_date, first_scheduled_date) values ('US',?,?,?,?)`)
    .run(input.metricKey, input.periodKey, input.firstScheduledDate, input.firstScheduledDate)
  return calendarEventKeyOfIdentity({ countryCode: 'US', metricKey: input.metricKey,
    periodKey: input.periodKey, firstScheduledDate: input.firstScheduledDate })
}

const insertRow = (database: DatabaseSync, input: Readonly<{ eventKey: string; dataKey: string
  state: 'ready' | 'failed'; text?: string; generatedAt: string; failureCode?: string }>): void => {
  database.prepare(`insert into mi_macro_calendar_event_interpretation
    (event_key, data_key, locale, state, text, generated_at, snapshot_hash, evidence_scope_json, failure_code)
    values (?,?,'zh-CN',?,?,?,'hash','[]',?)`)
    .run(input.eventKey, input.dataKey, input.state, input.text ?? null, input.generatedAt,
      input.failureCode ?? null)
}

const legacyKey = 'US.CPI.SA.MOM.RELEASE.2026-M10'

describe('解读旧键迁移：UUID 化、幂等、冲突不丢正文', () => {
  it('判据：旧键能解析成稳定身份；UUID 形状不靠 LIKE 猜', () => {
    expect(legacyInterpretationIdentityOf(legacyKey)).toEqual({
      countryCode: 'US', metricKey: 'US.CPI.SA.MOM', periodKey: '2026-10' })
    expect(legacyInterpretationIdentityOf('不是旧键')).toBeUndefined()
    expect(isEventKeyUuidShaped('29d9c8bc-3367-4022-89f5-27bd13dc139a')).toBe(true)
    expect(isEventKeyUuidShaped(legacyKey)).toBe(false)
  })

  it('① 旧键行迁移后能按 UUID 读到：state / 正文 / 失败码都在（一个字不动）', () => {
    const database = openDatabase()
    const uuid = seedEvent(database, { metricKey: 'US.CPI.SA.MOM', periodKey: '2026-10',
      firstScheduledDate: '2026-10-13' })
    insertRow(database, { eventKey: legacyKey, dataKey: 'hash-a', state: 'ready',
      text: '正文原文不许多一个字少一个字', generatedAt: '2026-12-10T20:40:02.138Z' })
    const outcome = migrateLegacyInterpretationKeys(database)
    expect(outcome).toMatchObject({ legacy: 1, migrated: 1, merged: 0, skipped: [] })
    expect(legacyInterpretationRowsOf(database)).toHaveLength(0)

    const row = readCalendarInterpretation(database, { eventKey: uuid, dataKey: 'hash-a', locale: 'zh-CN' })
    expect(row).toMatchObject({ state: 'ready', text: '正文原文不许多一个字少一个字' })
    database.close()
  })

  it('② 幂等：第二次跑扫描到 0 条旧键，不产生任何改动', () => {
    const database = openDatabase()
    seedEvent(database, { metricKey: 'US.CPI.SA.MOM', periodKey: '2026-10', firstScheduledDate: '2026-10-13' })
    insertRow(database, { eventKey: legacyKey, dataKey: 'hash-a', state: 'failed',
      generatedAt: '2026-12-10T20:40:02.138Z', failureCode: 'provider-error' })
    expect(migrateLegacyInterpretationKeys(database)).toMatchObject({ legacy: 1, migrated: 1 })
    expect(migrateLegacyInterpretationKeys(database), '第二次一条都不该再改')
      .toMatchObject({ legacy: 0, migrated: 0, merged: 0 })
    database.close()
  })

  it('③ 冲突：目标 UUID 行已存在 → 留较新的一行；旧行有正文而目标没有时把正文搬过去', () => {
    const database = openDatabase()
    const uuid = seedEvent(database, { metricKey: 'US.CPI.SA.MOM', periodKey: '2026-10',
      firstScheduledDate: '2026-10-13' })
    // 目标行：较旧、且没有正文（只有一条失败标记）。
    insertRow(database, { eventKey: uuid, dataKey: 'hash-b', state: 'failed',
      generatedAt: '2026-12-09T00:00:00.000Z', failureCode: 'provider-error' })
    // 旧键行：较新、有正文 → 正文不能被静默丢掉。
    insertRow(database, { eventKey: legacyKey, dataKey: 'hash-b', state: 'ready',
      text: '这一份正文是唯一一份', generatedAt: '2026-12-10T20:40:02.138Z' })

    const outcome = migrateLegacyInterpretationKeys(database)
    expect(outcome).toMatchObject({ legacy: 1, merged: 1, migrated: 0 })
    const row = readCalendarInterpretation(database, { eventKey: uuid, dataKey: 'hash-b', locale: 'zh-CN' })
    expect(row, '正文没有丢').toMatchObject({ state: 'ready', text: '这一份正文是唯一一份' })
    database.close()
  })
})
