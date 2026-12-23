import type { NotificationContentByLanguage } from '@platform/notifications/contracts/notificationContracts'

/**
 * 旧两条（oi-flush / funding-sign-flip）降级为「确认 / 记录」后的通知文案标记：
 * 保留推送，但标题前缀写清它只是确认，不是预警。
 */
export function markConfirmSignalRendered(rendered: NotificationContentByLanguage): NotificationContentByLanguage {
  const zh = rendered['zh-CN']
  const en = rendered['en-US']
  return {
    ...(zh === undefined ? {} : { 'zh-CN': { ...zh, title: `确认 / 记录｜${zh.title}` } }),
    ...(en === undefined ? {} : { 'en-US': { ...en, title: `Confirmed / recorded · ${en.title}` } })
  }
}
