import type { NotificationEventDeclaration } from '@platform/notifications/contracts/notificationEventCatalog'
import { notificationEvent } from '@platform/notifications/contracts/notificationEventDeclaration'

import { INTELLIGENCE_NOTIFICATION_EVENT_IDS as IDS } from '../contracts/intelligenceIdentity'

/** 舆情到达提醒的通知事件（从产品契约归位到能力）。 */
export const intelligenceNotificationEvents: readonly NotificationEventDeclaration[] = Object.freeze([
  notificationEvent(IDS.newsItemArrived, {
    category: 'reminder',
    body: true,
    requiresUserAction: false,
    requestedDisruptionLevels: ['desktop'],
    dedupeKeyTemplate: 'news-arrival:{itemId}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  }),
  notificationEvent(IDS.squareHotTopicsNewTopics, {
    category: 'reminder',
    body: true,
    requiresUserAction: false,
    requestedDisruptionLevels: ['channel'],
    dedupeKeyTemplate: 'square-hot-topics:new:{batchKey}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  }),
  /**
   * 每日「申猴情报摘要」（r57 P1，2026-12-25）：每天 20:00（读者设置时区）把过去 24 小时的
   * 要闻/热点/博主观点收口成一条通知。中心 + 手机（`center` 恒在，申请侧只申请 `channel`），
   * 不穿免打扰；无动作、无链接；按读者时区日期幂等（`monkey-daily-digest:{localDate}`）。
   */
  notificationEvent(IDS.monkeyDailyDigest, {
    category: 'reminder',
    body: true,
    requiresUserAction: false,
    requestedDisruptionLevels: ['channel'],
    dedupeKeyTemplate: 'monkey-daily-digest:{localDate}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  }),
  /**
   * 博主帖浏览增速高提醒：按发布年龄分档阈值（只在情报能力判定）命中本通道时发一条；
   * 中心 + 手机，不穿免打扰，无动作/无链接；每帖手机通道终身至多一次。
   */
  notificationEvent(IDS.xBloggersHighGrowth, {
    category: 'reminder',
    body: true,
    requiresUserAction: false,
    requestedDisruptionLevels: ['channel'],
    dedupeKeyTemplate: 'x-bloggers:high-growth:{postId}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  })
])
