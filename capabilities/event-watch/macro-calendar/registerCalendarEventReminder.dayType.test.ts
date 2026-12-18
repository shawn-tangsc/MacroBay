import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import { registerCalendarNotificationAuthorPort, resetCalendarPortsForTest } from '../application/calendarPorts'
import { DEFAULT_CALENDAR_REMINDER_SETTINGS } from '../contracts/calendarEventReminder'
import type { MarketCalendarPage } from '../contracts/marketCalendarQueryContracts'
import type { JobHandler } from '@platform/jobs'
import { registerCalendarEventReminder } from './registerCalendarEventReminder'
import type { CalendarReminderSettingsStore } from './calendarEventReminderSettingsStore'

beforeEach(() => registerCalendarNotificationAuthorPort({ author: () => 'test-agent' }))
afterEach(() => resetCalendarPortsForTest())

/**
 * **日期类播报的装配级端到端**（Chief 2026-12-04）：
 * 纯函数绿不代表线上会发——这条用例走的是**真实注册函数 + 真实作业**，中间没有 mock 作业，
 * 所以「接线掉了」它会红。
 *
 * 反向判据（同一条链）：不传 `database`（＝装配处没接线）→ 一拍都不发。
 * 另有一条源码守卫：`calendarReadings` 装配处必须把 `database` 交给提醒注册函数。
 */
const TARGET_DAY = '2026-12-18'   // 2026-12 第三个周五 = 四巫日

function page(month: string): MarketCalendarPage {
  return { state: 'available', month, locale: 'zh', asOf: '2026-12-17T00:00:00.000Z', events: [], sources: [] }
}

function settingsStore(): CalendarReminderSettingsStore {
  const settings = { ...DEFAULT_CALENDAR_REMINDER_SETTINGS, enabled: true }
  return {
    read: () => settings, write: () => settings,
    readWithStatus: () => ({ state: 'readable', settings }),
    writeWithStatus: () => ({ state: 'readable', settings })
  } as unknown as CalendarReminderSettingsStore
}

function databaseWithEarlyClose(day: string): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  db.exec(`create table if not exists mi_calendar_day_notes (day text not null, scope_kind text not null,
    scope_code text not null, note_kind text not null, holiday_key text, holiday_name text, day_type text,
    status text, close_local text, open_local text, source_provider_id text not null, observed_at text not null,
    primary key (day, scope_kind, scope_code, note_kind))`)
  db.exec(`create table if not exists mi_calendar_day_note_fetch (year integer not null, scope_kind text not null,
    scope_code text not null, state text not null, failure_code text, fetched_at text not null,
    primary key (year, scope_kind, scope_code, fetched_at))`)
  const year = Number(day.slice(0, 4))
  for (const scope of ['country', 'exchange']) {
    db.prepare(`insert into mi_calendar_day_note_fetch values (?, ?, ?, 'ok', null, ?)`)
      .run(year, scope, scope === 'country' ? 'USA' : 'XNYS', '2026-01-05T00:00:00.000Z')
  }
  db.prepare(`insert into mi_calendar_day_notes
    (day, scope_kind, scope_code, note_kind, holiday_key, holiday_name, day_type, status, close_local, open_local,
     source_provider_id, observed_at) values (?, 'exchange', 'XNYS', 'early-close', null, '圣诞夜',
     'early-close', 'confirmed', '13:00', null, 'macro-calendar-narwhal-holidays', '2026-01-05T00:00:00.000Z')`)
    .run(day)
  return db
}

/** 真实作业：注册时把 handler 抓出来，由用例在「20:00」那一拍手动跑一次。 */
function handlerOf(input: Readonly<{
  database?: DatabaseSync
  readOptionExpiryDayList?: Parameters<typeof registerCalendarEventReminder>[0]['readOptionExpiryDayList']
}>): JobHandler {
  let handler: JobHandler | undefined
  registerCalendarEventReminder({
    jobRuntime: {
      registerHandler: (_id: string, value: JobHandler) => { handler = value },
      setSchedule: () => undefined,
      removeSchedule: () => undefined
    } as never,
    settings: settingsStore(),
    queryMonth: (query) => page(query.month),
    submit: async () => ({ kind: 'accepted' }) as never,
    timeZone: () => 'Asia/Shanghai',
    now: () => '2026-12-17T12:00:00.000Z',
    ...(input.database === undefined ? {} : { database: input.database }),
    ...(input.readOptionExpiryDayList === undefined ? {} : { readOptionExpiryDayList: input.readOptionExpiryDayList })
  })
  if (handler === undefined) throw new Error('reminder handler not registered')
  return handler
}

describe('日期类播报：装配级端到端', () => {
  it('真实注册 + 真实作业：20:00 那一拍只出一条，四巫日/半日市/期权到期三项都在', async () => {
    const submit = vi.fn(async (_request: NotificationSubmitRequest) => ({ kind: 'accepted' }))
    let handler: JobHandler | undefined
    registerCalendarEventReminder({
      jobRuntime: {
        registerHandler: (_id: string, value: JobHandler) => { handler = value },
        setSchedule: () => undefined, removeSchedule: () => undefined
      } as never,
      settings: settingsStore(),
      queryMonth: (query) => page(query.month),
      submit: submit as never,
      timeZone: () => 'Asia/Shanghai',
      now: () => '2026-12-17T12:00:00.000Z',
      database: databaseWithEarlyClose(TARGET_DAY),
      readOptionExpiryDayList: () => ({ state: 'listed' as const, label: { 'zh-CN': '期权到期', 'en-US': 'Options expiry' } })
    })
    await handler!({}, { log: async () => undefined } as never)
    expect(submit).toHaveBeenCalledTimes(1)
    const body = submit.mock.calls[0]![0].rendered!['zh-CN']!.body
    expect(body).toContain('四巫日')
    expect(body).toContain('半日市')
    expect(body).toContain('期权到期')
  })

  it('不传 database（装配处没接线）→ 一拍都不发', async () => {
    const submit = vi.fn(async (_request: NotificationSubmitRequest) => ({ kind: 'accepted' }))
    let handler: JobHandler | undefined
    registerCalendarEventReminder({
      jobRuntime: {
        registerHandler: (_id: string, value: JobHandler) => { handler = value },
        setSchedule: () => undefined, removeSchedule: () => undefined
      } as never,
      settings: settingsStore(),
      queryMonth: (query) => page(query.month),
      submit: submit as never,
      timeZone: () => 'Asia/Shanghai',
      now: () => '2026-12-17T12:00:00.000Z'
    })
    await handler!({}, { log: async () => undefined } as never)
    expect(submit).not.toHaveBeenCalled()
  })

  it('装配处（calendarReadings）必须把 database 交给提醒注册函数，否则线上永不发', () => {
    const source = readFileSync('products/market-intelligence/service/wiring/calendarReadings.ts', 'utf8')
    // 只截这一次调用本身（截到下一个顶层 `const`/空行为止），不许让文件里别处的
    // `database: input.database` 把这条守卫喂成假绿。
    const start = source.indexOf('registerCalendarEventReminder({')
    // 这一次调用在装配处是 `... })` 收尾，且紧接着下一行是注释：截到那一行末即可。
    const end = source.indexOf('\n', source.indexOf('isHolidaySourceEnabled', start))
    const call = source.slice(start, end === -1 ? source.length : end)
    expect(start).toBeGreaterThan(-1)
    expect(call).toContain('database: input.database')
  })

describe('期权那一路：未接线不发，接线后三项齐全', () => {
  it('装配处不传期权读口 → 一拍都不发（具名原因 option-expiry-not-wired）', async () => {
    const submit = vi.fn(async (_request: NotificationSubmitRequest) => ({ kind: 'accepted' }))
    let handler: JobHandler | undefined
    registerCalendarEventReminder({
      jobRuntime: {
        registerHandler: (_id: string, value: JobHandler) => { handler = value },
        setSchedule: () => undefined, removeSchedule: () => undefined
      } as never,
      settings: settingsStore(), queryMonth: (query) => page(query.month),
      submit: submit as never, timeZone: () => 'Asia/Shanghai', now: () => '2026-12-17T12:00:00.000Z',
      database: databaseWithEarlyClose(TARGET_DAY)
      // 故意不传 readOptionExpiryDayList
    })
    await handler!({}, { log: async () => undefined } as never)
    expect(submit).not.toHaveBeenCalled()
  })
})
})
