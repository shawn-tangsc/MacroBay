import { useMemo, type ReactElement } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import { CALENDAR_NOTIFICATION_EVENT_IDS } from '../application/eventWatchIdentity'
import { CalendarDetail } from './calendarSettings/calendarDetail'
import { calendarSettingsUi } from './calendarSettings/calendarSettingsUi'
import { useCalendarReminderSettings } from './calendarSettings/useCalendarReminderSettings'
import { createCalendarReminderClient } from './calendarSourcesClient'
import { calendarSettingsText, resolveCalendarSettingsText } from './calendarSettingsText'
import { useCalendarSurfaceSelection } from './useCalendarSurfaceSelection'
import './calendarReminderSettings.css'

/**
 * event-watch 设置面 · **日历提醒**（2026-12-19 S1）。
 *
 * 开关、提前量、重要性、推送面、落地过滤与国家——与旧通知屏日历块**同一份数据、同一份文案、
 * 同一份写入 payload**（`intelligence.get/setCalendarReminderSettings` 与平台表面选择桥）。
 * 设置面只由 `@capabilities/event-watch/ui` 转出；读写走能力自有客户端（不写产品 id）。
 */
export function CalendarReminderSettings(): ReactElement {
  const language = useShellLanguage()
  const text = calendarSettingsText[language]
  const resolveText = (key: string): string => resolveCalendarSettingsText(language, key)
  const client = useMemo(() => createCalendarReminderClient(), [])
  const reminder = useCalendarReminderSettings(client)
  const surfaces = useCalendarSurfaceSelection(CALENDAR_NOTIFICATION_EVENT_IDS.eventUpcoming)
  return <div className="event-watch-calendar-reminder" data-event-watch-settings="calendar-reminder">
    <CalendarDetail
      reminder={reminder}
      resolveText={resolveText}
      surfaces={surfaces}
      text={text}
      ui={calendarSettingsUi}
    />
  </div>
}
