import { afterEach, describe, expect, it, vi } from 'vitest'
import { readHallLines, resetHallStreamForTests } from '@platform/agent-hall/runtime/hallStreamLog'

import { installLegacyCalendarPorts } from './installCalendarPorts'
import {
  calendarNotificationAuthor,
  calendarNotificationSentence,
  emitCalendarStreamLine,
  emitEventLandings,
  notifyCalendarRefreshFailure,
  registerCalendarNotifyPort,
  registerCalendarNotificationAuthorPort,
  registerCalendarNotificationCopyPort,
  registerEventLandedPort,
  registerStreamLinePort,
  resetCalendarPortsForTest
} from './calendarPorts'

afterEach(() => {
  resetCalendarPortsForTest()
  resetHallStreamForTests()
  vi.restoreAllMocks()
})

describe('event-watch calendar ports', () => {
  it('side-effect ports log a named event and skip when unbound', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const notice = { providerId: '0xRouter', date: '2026-12-18', generation: 0 }
    await expect(notifyCalendarRefreshFailure(notice, '2026-12-18T00:00:00.000Z')).resolves.toBeUndefined()
    expect(emitEventLandings([], new Map())).toBeUndefined()
    emitCalendarStreamLine({ sourceId: 'macro-calendar-bea', outcome: 'completed', added: 1 })
    const events = warn.mock.calls.map((call) => String(call[0]))
    expect(events).toContain('calendar-notify-port-unregistered')
    expect(events).toContain('event-landed-port-unregistered')
    expect(events).toContain('stream-line-port-unregistered')
  })

  it('forwards to bound side-effect ports', async () => {
    const refreshFailed = vi.fn()
    const landings = vi.fn()
    const collectionLine = vi.fn()
    registerCalendarNotifyPort({ refreshFailed })
    registerEventLandedPort({ landed: ({ landings: input, announced }) => landings(input, announced) })
    registerStreamLinePort({ collectionLine })
    const notice = { providerId: '0xRouter', failureCode: 'response-unavailable', date: '2026-12-18', generation: 1 }
    await notifyCalendarRefreshFailure(notice, '2026-12-18T00:00:00.000Z')
    expect(refreshFailed).toHaveBeenCalledWith(notice, '2026-12-18T00:00:00.000Z')
    const map = new Map<string, true>()
    emitEventLandings([], map)
    expect(landings).toHaveBeenCalledWith([], map)
    emitCalendarStreamLine({ sourceId: '0xrouter-financial-events', outcome: 'skipped', reasonCode: 'provider-disabled' })
    expect(collectionLine).toHaveBeenCalledWith({ sourceId: '0xrouter-financial-events', outcome: 'skipped', reasonCode: 'provider-disabled' })
  })

  it('notification copy and author ports log a named event and fall back when unbound', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(calendarNotificationSentence('zh-CN', 'notification.event.x.title')).toBe('')
    expect(calendarNotificationAuthor()).toBeUndefined()
    const events = warn.mock.calls.map((call) => String(call[0]))
    expect(events).toContain('calendar-notification-copy-port-unregistered')
    expect(events).toContain('calendar-notification-author-port-unregistered')
  })

  it('installLegacyCalendarPorts 装配的采集流水写点把 macro-calendar-* 映射为 zodiac-ox', () => {
    installLegacyCalendarPorts()
    emitCalendarStreamLine({ sourceId: 'macro-calendar-fed', outcome: 'completed', added: 1 })
    const lines = readHallLines()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ actorKey: 'zodiac-ox', routine: true })
    expect(lines[0]?.text).toContain('丑牛')
  })

  it('forwards notification copy and author to bound ports', () => {
    const sentence = vi.fn((_language: 'zh-CN' | 'en-US', key: string) => (key.endsWith('.title') ? '标题' : ''))
    const author = vi.fn(() => 'zodiac-dragon')
    registerCalendarNotificationCopyPort({ sentence })
    registerCalendarNotificationAuthorPort({ author })
    expect(calendarNotificationSentence('zh-CN', 'notification.event.x.title')).toBe('标题')
    expect(calendarNotificationSentence('en-US', 'notification.event.x.reason')).toBe('')
    expect(calendarNotificationAuthor()).toBe('zodiac-dragon')
    expect(sentence).toHaveBeenCalledWith('zh-CN', 'notification.event.x.title')
    expect(author).toHaveBeenCalledOnce()
  })
})
