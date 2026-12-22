import type { CalendarReminderSettings } from '@capabilities/event-watch/browser'
import { normalizeCalendarLandedCountries } from '@capabilities/event-watch/browser'
import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'
import { CALENDAR_REMINDER_IPC_METHODS } from '../../contracts/eventWatchIpcMethodContracts'
import type {
  CalendarReminderClient, CalendarReminderSettingsView, CalendarReminderWriteOutcome
} from '../../settings/calendarSettings/useCalendarReminderSettings'

/**
 * 「日历事件 · 开始前」配置的读写（设置页第四条详情的「开始前」段）。
 *
 * 页面**只读服务结果、只写这一段**：三层「与」由服务端算，页面不自己推。
 * 写的返回就是服务端认下的那份，页面拿它渲染，不做本地乐观更新。
 */
function toView(value: unknown): CalendarReminderSettingsView {
  if (!value || typeof value !== 'object') throw new Error('calendar reminder settings: unexpected shape')
  const raw = value as Partial<CalendarReminderSettings>
  if (typeof raw.enabled !== 'boolean') throw new Error('calendar reminder settings: missing enabled')
  return {
    enabled: raw.enabled,
    leadMinutes: raw.leadMinutes ?? 60,
    importance: raw.importance ?? ['high'],
    landedFilter: raw.landedFilter ?? 'surprise-only',
    landedCountries: normalizeCalendarLandedCountries(raw.landedCountries)
  }
}

export const intelligenceReminderClient: CalendarReminderClient = {
  async read() {
    return toView(await invokeRegisteredMethod(CALENDAR_REMINDER_IPC_METHODS.read))
  },
  async write(patch) {
    const raw = await invokeRegisteredMethod(CALENDAR_REMINDER_IPC_METHODS.write, patch)
    // 服务端回的是判别式结果；形状不对就当作失败，不猜成"存上了"。
    if (!raw || typeof raw !== 'object') throw new Error('calendar reminder settings: unexpected write result')
    const record = raw as { state?: unknown; reason?: unknown; settings?: unknown }
    if (record.state === 'saved') return { state: 'saved', settings: toView(record.settings) }
    // 读不到：原文件没被动过，所以没有「服务端认下的那份」可回。
    if (record.reason === 'unreadable') return { state: 'not-saved', reason: 'unreadable' }
    return { state: 'not-saved', reason: 'write-failed', settings: toView(record.settings) }
  }
}
