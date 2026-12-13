import { marketIntelligenceNotificationCopy } from '../../../desktop/shared/i18n/text/notifications'

/**
 * 日历两条推送的**标题与理由只从这里取**（B 方案，2026-12-13）：句子的唯一来源是
 * `desktop/shared/i18n/text/notifications`（与平台按事件 id 兜底时读的是同一张表），
 * 推送文件里不再写可见字面量——两处各写一份，手机上出现哪一句就取决于谁先被改。
 *
 * 这一层只做「按语言与键取串」：键由 `contracts/notificationEventKeys` 机械生成，不另起一套。
 */
export function calendarNotificationSentence(language: 'zh-CN' | 'en-US', key: string): string {
  const table = marketIntelligenceNotificationCopy[language] as Readonly<Record<string, string | undefined>>
  // 缺句返回空串：调用方据此**不发**（宁可不发，也不凑一句新的可见文案变成第二个来源）。
  return table[key] ?? ''
}
