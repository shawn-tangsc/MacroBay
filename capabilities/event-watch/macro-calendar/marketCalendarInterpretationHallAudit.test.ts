import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'

import { auditInterpretationHall } from './marketCalendarInterpretationHallAudit'

/**
 * **「写对了但没人读」自检**（Chief 2026-12-11）：解读表在日历库、殿行在分析库。
 * W8 那 14 条一度只写进日历库，殿（分析库）里读不到，也没有任何失败日志——
 * 这条自检只报告、不改数据、不做门禁：两侧数量不一致就记一行，一致就不吭声。
 *
 * 红证：
 * - 把比较去掉、永远按「不一致」记 → ② 红（相等时也记）；
 * - 把「读不到」的兜底去掉（当成 0）→ ③ 红（表不存在时静默，或记成 diff 而不是 reason）；
 * - 把 diff 永远算成 0 → ① 红（不一致时没有日志）。
 */
function databases(input: Readonly<{ ready: number; hall: number; withInterpretationTable?: boolean }>) {
  const calendar = new DatabaseSync(':memory:')
  if (input.withInterpretationTable !== false) {
    calendar.exec(`create table mi_macro_calendar_event_interpretation (
      event_key text not null, data_key text not null, locale text not null, state text not null,
      text text, primary key (event_key, data_key, locale))`)
    for (let index = 0; index < input.ready; index += 1) {
      calendar.prepare(`insert into mi_macro_calendar_event_interpretation
        (event_key, data_key, locale, state, text) values (?,?,'zh-CN','ready','正文')`)
        .run(`evt-${index}`, `key-${index}`)
    }
    // 一条 failed 不该被数进去（只数 ready）。
    calendar.prepare(`insert into mi_macro_calendar_event_interpretation
      (event_key, data_key, locale, state, text) values ('evt-f','key-f','zh-CN','failed',null)`).run()
  }
  const hall = new DatabaseSync(':memory:')
  hall.exec(`create table agent_hall_work_log (work_key text not null, occurred_at text not null)`)
  for (let index = 0; index < input.hall; index += 1) {
    hall.prepare(`insert into agent_hall_work_log (work_key, occurred_at) values (?, '2026-12-11T00:00:00.000Z')`)
      .run(`interpretation:evt-${index}`)
  }
  return { calendar, hall }
}

describe('auditInterpretationHall: 解读 ready 条数 vs 殿里行数', () => {
  it('解读 3 条、殿 1 条 → 记一行 warn，带两个数与 diff=2', () => {
    const { calendar, hall } = databases({ ready: 3, hall: 1 })
    const log = vi.fn()
    const result = auditInterpretationHall({ calendarDatabase: calendar, hallDatabase: hall, log })
    expect(result).toMatchObject({ readyCount: 3, hallCount: 1, diff: 2 })
    expect(log).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledWith('warn', 'MI_WORK_LOG_MISMATCH', { readyCount: 3, hallCount: 1, diff: 2 })
    calendar.close(); hall.close()
  })

  it('两侧相等 → 不记（一致也记就是噪声）', () => {
    const { calendar, hall } = databases({ ready: 2, hall: 2 })
    const log = vi.fn()
    expect(auditInterpretationHall({ calendarDatabase: calendar, hallDatabase: hall, log }))
      .toMatchObject({ readyCount: 2, hallCount: 2, diff: 0 })
    expect(log).not.toHaveBeenCalled()
    calendar.close(); hall.close()
  })

  it('解读表读不到 → 记一条带 reason 的 warn，不静默当成 0 条', () => {
    const { calendar, hall } = databases({ ready: 0, hall: 0, withInterpretationTable: false })
    const log = vi.fn()
    expect(auditInterpretationHall({ calendarDatabase: calendar, hallDatabase: hall, log })).toBeUndefined()
    // 读不到的一侧给 `reason`；另一侧能读到的数照样带上（便于判断差在哪）。
    expect(log).toHaveBeenCalledWith('warn', 'MI_WORK_LOG_MISMATCH',
      expect.objectContaining({ reason: 'interpretation-table-unreadable' }))
    calendar.close(); hall.close()
  })

  it('殿表读不到 → 同样记带 reason 的 warn（不让自检自己假绿）', () => {
    const calendar = new DatabaseSync(':memory:')
    calendar.exec(`create table mi_macro_calendar_event_interpretation (event_key text not null,
      data_key text not null, locale text not null, state text not null, primary key (event_key, data_key, locale))`)
    const hall = new DatabaseSync(':memory:')
    const log = vi.fn()
    expect(auditInterpretationHall({ calendarDatabase: calendar, hallDatabase: hall, log })).toBeUndefined()
    expect(log).toHaveBeenCalledWith('warn', 'MI_WORK_LOG_MISMATCH',
      expect.objectContaining({ reason: 'work-log-table-unreadable' }))
    calendar.close(); hall.close()
  })
})
