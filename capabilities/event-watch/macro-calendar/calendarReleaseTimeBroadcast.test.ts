import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import type { JobHandler } from '@platform/jobs'
import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import { registerCalendarNotificationAuthorPort, resetCalendarPortsForTest } from '../application/calendarPorts'
import { DEFAULT_CALENDAR_REMINDER_SETTINGS } from '../contracts/calendarEventReminder'
import { createStandardMonthPageReader } from './marketCalendarStandardMonthPage'
import { ensureCalendarStandardTables } from './marketCalendarStandardSchema'
import { upsertCalendarStandardRow } from './marketCalendarStandardTable'
import type { CalendarStandardRow } from './marketCalendarStandardTable'
import { registerCalendarEventReminder } from './registerCalendarEventReminder'
import type { CalendarReminderSettingsStore } from './calendarEventReminderSettingsStore'

beforeEach(() => registerCalendarNotificationAuthorPort({ author: () => 'test-agent' }))
afterEach(() => resetCalendarPortsForTest())

/**
 * **读者给日期型事件填了发布时刻，播报就按新时刻排档**（用户 2026-12-10「发布时间要支持修改」）。
 *
 * 这条走的是整条链、不 mock 中间任何一环：标准表行（日期型，`scheduled_at` 空）→ 月读 →
 * 覆盖层 → 提醒作业 → 真实提交。少接一处就红：
 * - 月读不贴覆盖层（去掉适配器里那一步）→ 事件还是 `date`、被 `skipped['date-only']` 掉，一拍都不发；
 * - 播报不按新时刻排档 → 02:00Z 那一拍（发布前 60 分钟）没有候选。
 *
 * 反向判据在同一条用例里：**没有覆盖时不发**——日期型一条都不播，这是 2026-12-09 定的口径，
 * 不能因为这次加了「可改」就顺手让所有日期型事件都开始推送。
 */
const RELEASE_AT = '2026-12-10T03:00:00.000Z'

const sessionRow: CalendarStandardRow = {
  countryCode: 'USA', metricKey: 'US.FOMC.2026-12-09', periodKey: '2026-12-09',
  scheduledDate: '2026-12-09', firstScheduledDate: '2026-12-09',
  // 源只给了会期那一天：没有时刻。
  timePrecision: 'date', status: 'scheduled',
  valuesJson: '{}', valueState: 'missing', importance: 'high',
  sourceProviderId: 'macro-calendar-narwhal-central-bank-activities', sourceEventId: 'fomc-session',
  parserVersion: 'v1', observedAt: '2026-12-01T00:00:00.000Z', firstSeenAt: '2026-12-01T00:00:00.000Z'
}

function settingsStore(): CalendarReminderSettingsStore {
  const settings = { ...DEFAULT_CALENDAR_REMINDER_SETTINGS, enabled: true }
  return {
    read: () => settings, write: () => settings,
    readWithStatus: () => ({ state: 'readable', settings }),
    writeWithStatus: () => ({ state: 'readable', settings })
  } as unknown as CalendarReminderSettingsStore
}

/** 真实月读 + 真实提醒作业；`override` 为 `undefined` 就是读者没改过。 */
function fire(at: string, override: 'edited' | undefined): Promise<Mock> {
  const database = new DatabaseSync(':memory:')
  ensureCalendarStandardTables(database)
  upsertCalendarStandardRow(database, sessionRow)
  const plain = createStandardMonthPageReader({ database, resolveTitle: () => '议息会议', sourceOf: () => 'Narwhal' as const })
  const key = (() => {
    const page = plain.queryMonth({ month: '2026-12', locale: 'zh', asOf: at })
    if (page.state !== 'available') throw new Error('unavailable')
    return page.events[0]!.eventKey
  })()
  const reader = createStandardMonthPageReader({
    database, resolveTitle: () => '议息会议', sourceOf: () => 'Narwhal' as const,
    ...(override === undefined ? {} : {
      readManualReleaseTime: (asked) => asked === key ? { scheduledAt: RELEASE_AT, scheduledDate: '2026-12-10' } : undefined
    })
  })
  const submit = vi.fn(async (_request: NotificationSubmitRequest) => ({ kind: 'accepted' }))
  let handler: JobHandler | undefined
  registerCalendarEventReminder({
    jobRuntime: {
      registerHandler: (_id: string, value: JobHandler) => { handler = value },
      setSchedule: () => undefined, removeSchedule: () => undefined
    } as never,
    settings: settingsStore(),
    queryMonth: (query) => reader.queryMonth(query),
    submit: submit as never,
    timeZone: () => 'Asia/Shanghai',
    now: () => at
  })
  if (handler === undefined) throw new Error('reminder handler not registered')
  return handler({}, { log: async () => undefined } as never).then(() => submit)
}

describe('读者改过的发布时刻：播报按新时刻排档', () => {
  it('改过之后：发布前 60 分钟那一拍有一条播报，正文写的是这条会期', async () => {
    const submit = await fire('2026-12-10T02:00:00.000Z', 'edited')
    expect(vi.mocked(submit)).toHaveBeenCalledTimes(1)
    const body = vi.mocked(submit).mock.calls[0]![0].rendered!['zh-CN']!.body
    expect(body).toContain('议息会议')
  })

  it('没改过：日期型一条都不播（改出时刻才播，不是让所有日期型都开始推送）', async () => {
    const submit = await fire('2026-12-10T02:00:00.000Z', undefined)
    expect(vi.mocked(submit)).not.toHaveBeenCalled()
  })
})
