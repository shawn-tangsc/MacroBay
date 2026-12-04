import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createCalendarBroadcastLog } from './calendarBroadcastLog'

/**
 * 播报记录行（用户 2026-12-04）：殿上那一栏的唯一来源。
 * **读不到 ≠ 没有**：空数组才是「没有播报」，读失败要抛（调用方走错误态）。
 */
const row = (over: Partial<Parameters<ReturnType<typeof createCalendarBroadcastLog>['record']>[0]> = {}) => ({
  id: 'auto:calendar-broadcast:US:2026-12-04T13:30:00.000Z:120',
  trigger: 'auto' as const, slot: '120', scheduledAt: '2026-12-04T13:30:00.000Z',
  countryCode: 'US', itemCount: 3, summary: '3 条 · 还有 120 分钟',
  submittedAt: '2026-12-04T11:30:00.000Z', ...over
})

describe('播报记录行', () => {
  it('写一行、按提交时刻倒序读回；同一批同一档重复写只留一行', () => {
    const log = createCalendarBroadcastLog(new DatabaseSync(':memory:'))
    log.record(row())
    log.record(row())
    log.record(row({ id: 'manual:x', trigger: 'manual', slot: 'manual', submittedAt: '2026-12-04T12:00:00.000Z' }))
    const rows = log.list()
    expect(rows).toHaveLength(2)
    expect(rows[0]!.trigger).toBe('manual')
    expect(rows[1]).toMatchObject({ trigger: 'auto', slot: '120', itemCount: 3, countryCode: 'US' })
  })

  it('没有播报过 → 空数组（确实没有）', () => {
    expect(createCalendarBroadcastLog(new DatabaseSync(':memory:')).list()).toEqual([])
  })

  it('表读不了 → 抛错（调用方据此走错误态，不许画成「没有播报」）', () => {
    const database = new DatabaseSync(':memory:')
    const log = createCalendarBroadcastLog(database)
    // 先写过一行（表已建、语句已备），再把表删掉模拟「读不了」。
    log.record(row())
    database.exec('drop table mi_calendar_broadcast_log')
    // 表被删后再读：准备语句失败 → 抛错，不是空数组。
    expect(() => (log as unknown as { list: () => unknown }).list()).toThrow()
  })
})
