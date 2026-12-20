import type { NotificationEventDeclaration } from '@platform/notifications/contracts/notificationEventCatalog'
import { notificationEvent } from '@platform/notifications/contracts/notificationEventDeclaration'

import { DATA_SOURCES_NOTIFICATION_EVENT_IDS as IDS } from '../contracts/notificationEventIds'

/** 来源健康两条通知事件（data-sources 无能力 manifest，事件声明归本包）。 */
export const dataSourcesNotificationEvents: readonly NotificationEventDeclaration[] = Object.freeze([
  notificationEvent(IDS.sourceConsecutiveFailed, {
    category: 'needs-action',
    body: true,
    requiresUserAction: true,
    requestedDisruptionLevels: ['desktop'],
    dedupeKeyTemplate: 'source-consecutive-failed:{sourceId}',
    dedupeUnit: 'condition',
    conditionWindowMs: 86_400_000,
    requestedBypassQuietHours: false
  }),
  notificationEvent(IDS.sourceStale, {
    category: 'needs-action',
    body: true,
    requiresUserAction: true,
    requestedDisruptionLevels: ['desktop'],
    dedupeKeyTemplate: 'source-stale:{sourceId}',
    dedupeUnit: 'condition',
    conditionWindowMs: 86_400_000,
    requestedBypassQuietHours: false
  })
])
