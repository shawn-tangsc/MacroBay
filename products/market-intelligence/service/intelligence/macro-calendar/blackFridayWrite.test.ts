import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { ensureCalendarStandardTables } from './marketCalendarStandardTable'
import { writeMarketStructureSchedule } from './marketStructureWrite'

/**
 * **黑色星期五不被半日市去重吞掉**（用户 2026-11-30）：来源在 11-27 给了 `early-close`，
 * 而黑五既是半日市、也是仓位变化日——两件事。去重只该作用于半日市标记本身，
 * 把黑五塞进去重集就会让它整条不写，月格只剩红框、没有左缘。
 */
describe('黑五：来源给了半日市，结构日照样写', () => {
  it('writes evt.black-friday even when the source already marked that day early-close', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    // 休市标记表来自迁移（`macroCalendarSchema`）：按真实形状建，只填这条用例要的列。
    database.exec(`create table if not exists mi_calendar_day_notes (day text not null, scope_kind text not null,
      scope_code text not null, note_kind text not null, holiday_key text, holiday_name text, day_type text,
      status text, close_local text, open_local text, source_provider_id text not null, observed_at text not null,
      primary key (day, scope_kind, scope_code, note_kind))`)
    database.prepare(`insert or ignore into mi_calendar_day_notes
      (day, scope_kind, scope_code, note_kind, close_local, source_provider_id, observed_at)
      values (?, 'exchange', 'XNYS', 'early-close', '13:00', 'macro-calendar-narwhal-holidays', '2026-11-01T00:00:00.000Z')`)
      .run('2026-11-27')

    writeMarketStructureSchedule(database, { now: '2026-11-30T00:00:00.000Z', lookbackDays: 60 })
    const rows = database.prepare("select metric_key from mi_calendar_events where scheduled_date = ? and metric_key = ?")
      .all('2026-11-27', 'evt.black-friday') as any[]
    expect(rows).toHaveLength(1)
  })
})
