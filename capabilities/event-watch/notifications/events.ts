import type { NotificationEventDeclaration } from '@platform/notifications/contracts/notificationEventCatalog'
import { notificationEvent } from '@platform/notifications/contracts/notificationEventDeclaration'

import { CALENDAR_NOTIFICATION_EVENT_IDS as IDS } from '../application/eventWatchIdentity'

/** 日历与宏观发布的通知事件声明（从产品 manifest 归位到能力）。 */
export const eventWatchNotificationEvents: readonly NotificationEventDeclaration[] = Object.freeze([
  notificationEvent(IDS.refreshFailed, {
    category: 'failure',
    bodyVariants: ['input-invalid', 'credential-not-configured', 'response-unavailable', 'archive-unavailable',
      'parse-unavailable', 'storage-unavailable', 'storage-pressure', 'no-code'],
    requiresUserAction: false,
    requestedDisruptionLevels: ['desktop'],
    dedupeKeyTemplate: 'calendar-refresh:{providerId}:{date}:{generation}',
    dedupeUnit: 'condition',
    conditionWindowMs: 86_400_000,
    requestedBypassQuietHours: false
  }),
  notificationEvent(IDS.eventLanded, {
    category: 'reminder',
    bodyVariants: ['values', 'noPrevious', 'noForecast', 'matched'],
    requiresUserAction: false,
    requestedDisruptionLevels: ['toast', 'channel'],
    dedupeKeyTemplate: 'calendar:{eventId}:{releaseAt}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  }),
  notificationEvent(IDS.eventUpcoming, {
    category: 'reminder',
    body: true,
    requiresUserAction: false,
    requestedDisruptionLevels: ['toast', 'channel'],
    dedupeKeyTemplate: 'calendar-broadcast:{eventKey}:{scheduledAt}:{offsetMinutes}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  }),
  notificationEvent(IDS.valueFilled, {
    category: 'reminder',
    body: true,
    requiresUserAction: false,
    requestedDisruptionLevels: ['toast', 'channel'],
    dedupeKeyTemplate: 'calendar-value-filled:{eventKey}:{filled}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  }),
  notificationEvent(IDS.interpretation, {
    category: 'reminder',
    body: true,
    requiresUserAction: false,
    requestedDisruptionLevels: ['toast', 'channel'],
    dedupeKeyTemplate: 'calendar-interpretation:{eventKey}:{dataKey}:{generation}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  })
])
