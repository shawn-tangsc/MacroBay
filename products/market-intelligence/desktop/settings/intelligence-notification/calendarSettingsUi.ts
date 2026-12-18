import type { CalendarSettingsUi } from '@capabilities/event-watch/ui'
import { SettingField } from '../../shared/settings/SettingField'
import { settingRegistry } from '../../shared/settings/registry'
import { SettingsGroup, SettingsInfo, SettingsRow } from './settingsRow'

/** 产品侧给日历提醒设置组件注入的设置框架原语与描述符查找（E5a）。 */
export const calendarSettingsUi: CalendarSettingsUi = {
  SettingField,
  SettingsRow,
  SettingsGroup,
  SettingsInfo,
  descriptorOf: (key) => {
    const descriptor = settingRegistry.notifications.find((row) => row.key === key)
    if (!descriptor) throw new Error(`missing setting descriptor: ${key}`)
    return descriptor
  }
}
