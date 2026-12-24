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
  })
])
