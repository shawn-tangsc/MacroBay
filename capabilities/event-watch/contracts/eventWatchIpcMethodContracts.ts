/**
 * event-watch 域内散落在产品侧的方法名契约（§4.1.10：方法名随能力）。
 *
 * 渲染层经 `invokeRegisteredMethod` 按方法名查生成路由表，不写产品 id；主进程 handler 注册仍用
 * 同一份常量（产品只留接线）。这里只有纯字面量，不依赖任何运行时。
 */
export const CALENDAR_REMINDER_IPC_METHODS = Object.freeze({
  read: 'intelligence.getCalendarReminderSettings',
  write: 'intelligence.setCalendarReminderSettings'
} as const)

export const MACRO_INDICATOR_IPC_METHODS = Object.freeze({
  read: 'intelligence.macro.indicator.read'
} as const)

export const CALENDAR_BROADCAST_RETRY_IPC_METHODS = Object.freeze({
  retryCalendarBroadcast: 'marketAnalysis.retryCalendarBroadcast'
} as const)
