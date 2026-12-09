import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { calendarBroadcastReadout, calendarBroadcastSlotOf, createCalendarBroadcastLog } from './calendarBroadcastLog'

/**
 * 播报记录行（用户 2026-12-04）：殿上那一栏的唯一来源。
 * **读不到 ≠ 没有**：空数组才是「没有播报」，读失败要抛（调用方走错误态）。
 *
 * 2026-12-09「记录先修」三条判据（用户点的）：
 * ① 档位只许固定枚举——不再写 `1440/120/60/10` 这种分钟数（殿上闭集认不出，全落成 other）；
 * ② 提交失败也要落一行、带失败码——「没播」与「播了没发出去」必须分得开；
 * ③ 记录里存对象名，不再只有一个条数。
 */
const row = (over: Partial<Parameters<ReturnType<typeof createCalendarBroadcastLog>['record']>[0]> = {}) => ({
  id: 'auto:calendar-broadcast:US:2026-12-04T13:30:00.000Z:120',
  trigger: 'auto' as const,
  slot: '2h' as const,
  scheduledAt: '2026-12-04T13:30:00.000Z',
  countryCode: 'US',
  items: ['ADP 就业人数', '非农就业人口', '失业率'],
  summary: '3 条 · 还有 120 分钟',
  submit: { state: 'submitted' as const },
  submittedAt: '2026-12-04T11:30:00.000Z',
  ...over
})

describe('播报档位只有一个来源', () => {
  it('提前分钟数 → 档位名（1440/120/60/10），未知提前量落 other 而不是编一个档', () => {
    expect(calendarBroadcastSlotOf(1440)).toBe('24h')
    expect(calendarBroadcastSlotOf(120)).toBe('2h')
    expect(calendarBroadcastSlotOf(60)).toBe('1h')
    expect(calendarBroadcastSlotOf(10)).toBe('10min')
    expect(calendarBroadcastSlotOf(30)).toBe('other')
  })
})

describe('播报记录行', () => {
  it('写一行、按提交时刻倒序读回；同一批同一档同一状态重复写只留一行', () => {
    const log = createCalendarBroadcastLog(new DatabaseSync(':memory:'))
    log.record(row())
    log.record(row())
    log.record(row({ id: 'manual:x', trigger: 'manual', slot: 'manual', submittedAt: '2026-12-04T12:00:00.000Z' }))
    const rows = log.list()
    expect(rows).toHaveLength(2)
    expect(rows[0]!.trigger).toBe('manual')
    expect(rows[1]).toMatchObject({ trigger: 'auto', slot: '2h', itemCount: 3, countryCode: 'US' })
  })

  it('对象名逐条进记录，条数由对象数给（不再由调用方另报一个数）', () => {
    const log = createCalendarBroadcastLog(new DatabaseSync(':memory:'))
    log.record(row())
    const [saved] = log.list()
    expect(saved!.items).toEqual(['ADP 就业人数', '非农就业人口', '失业率'])
    expect(saved!.itemCount).toBe(3)
  })

  it('提交失败也落一行、带失败码；殿上的名单里没有它，复盘读得到', () => {
    const log = createCalendarBroadcastLog(new DatabaseSync(':memory:'))
    log.record(row({ id: 'auto:failed-one', submit: { state: 'failed', failureCode: 'channel-rejected' } }))
    // 殿上那一栏只代表真发到手机了：一条没发出去的行不许冒出来。
    expect(log.list()).toEqual([])
    const attempts = log.listAttempts()
    expect(attempts).toHaveLength(1)
    expect(attempts[0]).toMatchObject({ submitState: 'failed', failureCode: 'channel-rejected', itemCount: 3 })
  })

  it('失败过又发成功：两条都在复盘里，殿上只有成功那条', () => {
    const log = createCalendarBroadcastLog(new DatabaseSync(':memory:'))
    log.record(row({ submit: { state: 'failed', failureCode: 'not-delivered' } }))
    log.record(row({ submittedAt: '2026-12-04T11:35:00.000Z' }))
    expect(log.list()).toHaveLength(1)
    expect(log.list()[0]!.submitState).toBe('submitted')
    expect(log.listAttempts()).toHaveLength(2)
  })

  it('读口一次交两把：已发布与全部尝试；少交 listAttempts，殿上就看不到失败那一场', () => {
    const log = createCalendarBroadcastLog(new DatabaseSync(':memory:'))
    log.record(row({ submit: { state: 'failed', failureCode: 'channel-rejected' } }))
    const readout = calendarBroadcastReadout(log)
    // 已发布那一栏没有它（没发出去），但复盘读得到失败码。
    expect(readout.list()).toEqual([])
    expect(readout.listAttempts()).toHaveLength(1)
    expect(readout.listAttempts()[0]).toMatchObject({ submitState: 'failed', failureCode: 'channel-rejected' })
  })

  /**
   * **单档错过落一行 `skipped`**（用户 2026-12-09）：它进复盘（`listAttempts`），
   * 但**不许进已发布栏**——那一栏只代表真发到手机了。
   */
  it('错过的单档：落一行 skipped 带 missed-window，殿上名单里没有它', () => {
    const log = createCalendarBroadcastLog(new DatabaseSync(':memory:'))
    log.record(row({
      id: 'auto:calendar-broadcast:US:2026-12-07T19:00:00.000Z:60',
      submit: { state: 'skipped', failureCode: 'missed-window' }
    }))
    expect(log.list()).toEqual([])
    const attempts = log.listAttempts()
    expect(attempts).toHaveLength(1)
    expect(attempts[0]).toMatchObject({ submitState: 'skipped', failureCode: 'missed-window' })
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

describe('老库（发布过的版本）打开后', () => {
  /** 上一版的表：没有 objects / submit_state / failure_code，档位存的是分钟数。 */
  const legacyTable = (database: DatabaseSync): void => {
    database.exec(`create table mi_calendar_broadcast_log (
      id text primary key,
      trigger text not null check(trigger in ('manual','auto')),
      slot text not null,
      scheduled_at text not null,
      country_code text,
      item_count integer not null,
      summary text not null,
      submitted_at text not null
    )`)
    database.prepare(`insert into mi_calendar_broadcast_log
      (id, trigger, slot, scheduled_at, country_code, item_count, summary, submitted_at)
      values (?, ?, ?, ?, ?, ?, ?, ?)`).run(
      'auto:calendar-broadcast:US:2026-12-04T13:30:00.000Z:120', 'auto', '120',
      '2026-12-04T13:30:00.000Z', 'US', 3, '3 条 · 还有 120 分钟', '2026-12-04T11:30:00.000Z')
  }

  it('档位从分钟数修成档位名，老行算「已送达」，不改条数', () => {
    const database = new DatabaseSync(':memory:')
    legacyTable(database)
    const [saved] = createCalendarBroadcastLog(database).list()
    expect(saved).toMatchObject({ slot: '2h', itemCount: 3, submitState: 'submitted' })
    expect(saved!.items).toEqual([])
  })

  it('补列幂等：重复打开不重建不加列，新行照常写进去', () => {
    const database = new DatabaseSync(':memory:')
    legacyTable(database)
    createCalendarBroadcastLog(database)
    const log = createCalendarBroadcastLog(database)
    expect(() => log.record(row({ id: 'auto:after-upgrade' }))).not.toThrow()
    expect(log.list()).toHaveLength(2)
    expect(log.list().map((entry) => entry.id)).toContain('auto:after-upgrade:submitted')
  })
})

/**
 * 2026-12-09 用户：丑牛的工作记录要能回答「对象 / 档位 / 条数 / 提交结果」，并且
 * **0 条**要分清「窗口内确实没有」与「我们读不到」。四项判据，每条都能红。
 */
describe('丑牛的工作记录：档位、对象、结果、0 条的两种事实', () => {
  it('① 同窗口重发：两行、retry_of 指向第一次、attempt 递增，原行一字不动', () => {
    const log = createCalendarBroadcastLog(new DatabaseSync(':memory:'))
    const first = row({ id: 'auto:resend', submit: { state: 'failed', failureCode: 'channel-rejected' } })
    log.record(first)
    log.record({ ...first, attempt: 2, retryOf: 'auto:resend:failed', submit: { state: 'submitted' } })

    const all = log.listAttempts()
    expect(all).toHaveLength(2)
    const byId = new Map(all.map((entry) => [entry.id, entry]))
    expect(byId.get('auto:resend:failed')!.submitState).toBe('failed')
    expect(byId.get('auto:resend:failed')!.retryOf).toBeUndefined()
    // 重发是**新行**：id 带 attempt、retry_of 指向第一次；原行没被覆盖。
    expect(byId.get('auto:resend:submitted#2')).toMatchObject({ retryOf: 'auto:resend:failed', attempt: 2, submitState: 'submitted' })
  })

  it('② 老行（四列全空）读出来是「没记」，不许当 failed', () => {
    const database = new DatabaseSync(':memory:')
    database.exec(`create table mi_calendar_broadcast_log (
      id text primary key, trigger text not null, slot text not null, scheduled_at text not null,
      country_code text, item_count integer not null, summary text not null, submitted_at text not null)`)
    database.prepare(`insert into mi_calendar_broadcast_log values (?,?,?,?,?,?,?,?)`).run(
      'auto:legacy', 'auto', '60', '2026-12-04T13:30:00.000Z', 'US', 3, '3 条', '2026-12-04T12:30:00.000Z')
    const [saved] = createCalendarBroadcastLog(database).list()
    expect(saved!.submitState).toBe('submitted')
    // 新六列：没记就是缺省，读侧不许补一个看起来像结论的值。
    expect(saved!.importanceTier).toBeUndefined()
    expect(saved!.itemKeys).toBeUndefined()
    expect(saved!.deliveryRefs).toBeUndefined()
    expect(saved!.gapCode).toBeUndefined()
    expect(saved!.retryOf).toBeUndefined()
    expect(saved!.attempt).toBeUndefined()
  })

  it('③ 0 条的两种事实在查询里分得开', () => {
    const log = createCalendarBroadcastLog(new DatabaseSync(':memory:'))
    log.record(row({ id: 'auto:quiet', items: [], summary: '窗口内没有事件' }))
    log.record(row({ id: 'auto:unreadable', items: [], summary: '日历读不到', gapCode: 'calendar-unavailable' }))
    const byId = new Map(log.listAttempts().map((entry) => [entry.id, entry]))
    expect(byId.get('auto:quiet:submitted')!.gapCode).toBeUndefined()
    expect(byId.get('auto:quiet:submitted')!.itemCount).toBe(0)
    expect(byId.get('auto:unreadable:submitted')!.gapCode).toBe('calendar-unavailable')
  })

  it('④ 档位、对象键、通道回执都落得下来（殿上能按它们读）', () => {
    const log = createCalendarBroadcastLog(new DatabaseSync(':memory:'))
    log.record(row({
      id: 'auto:rich', importanceTier: 'high',
      itemKeys: ['US.CPI|2026-11', 'US.NONFARM|2026-11'],
      deliveryRefs: [{ channel: 'push', ref: 'msg-1', at: '2026-12-09T01:30:05.000Z' }]
    }))
    const [saved] = log.list()
    expect(saved).toMatchObject({
      importanceTier: 'high',
      itemKeys: ['US.CPI|2026-11', 'US.NONFARM|2026-11'],
      deliveryRefs: [{ channel: 'push', ref: 'msg-1', at: '2026-12-09T01:30:05.000Z' }]
    })
  })
})
