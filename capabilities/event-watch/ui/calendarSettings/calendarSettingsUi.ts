import type { ComponentType } from 'react'
import type { SelectableSurface } from '@platform/notifications/contracts/notificationSurfaceSelection'

/**
 * 日历提醒设置组件注入的产品设置框架原语（E5a）：文案表与设置框架仍归产品，
 * 能力包只接收渲染组件与描述符查找函数，行为与原设置页一致。
 */
export type CalendarSettingsUi = Readonly<{
  SettingField: ComponentType<any>
  SettingsRow: ComponentType<any>
  SettingsGroup: ComponentType<any>
  SettingsInfo: ComponentType<any>
  descriptorOf: (key: string) => unknown
}>

export type CalendarReminderSurfaceState = Readonly<{
  status: 'loading' | 'ready' | 'error'
  available: readonly SelectableSurface[]
  selection: Readonly<Partial<Record<SelectableSurface, boolean>>>
  conflict: boolean
  toastMasterOff: boolean
  saving: boolean
  saveFailed: boolean
  reload: () => void
  toggle: (surface: SelectableSurface, next: boolean) => void
}>
