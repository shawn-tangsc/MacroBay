import type { NotificationEventDeclaration } from '@platform/notifications/contracts/notificationEventCatalog'
import { notificationEvent } from '@platform/notifications/contracts/notificationEventDeclaration'

import { crossAssetReadingStoryIds } from '../contracts/crossAssetReadingStoryCopy'
import { MARKET_WATCH_NOTIFICATION_EVENT_IDS as IDS } from '../macro-market/marketWatchIdentity'

export const marketStateRegimeChangedNotificationEvent = notificationEvent(IDS.marketStateRegimeChanged, {
  category: 'reminder',
  bodyVariants: crossAssetReadingStoryIds,
  requiresUserAction: false,
  requestedDisruptionLevels: ['channel'],
  dedupeKeyTemplate: '{ruleId}:{reading}@{bucket}',
  dedupeUnit: 'occurrence',
  requestedBypassQuietHours: false
})

/** 模块信号、市场状态与来源拒绝的通知事件声明（从产品 manifest 归位到能力）。 */
export const marketWatchNotificationEvents: readonly NotificationEventDeclaration[] = Object.freeze([
  notificationEvent(IDS.signalTriggered, {
    category: 'reminder',
    bodyVariants: ['etfOutflow', 'etfOutflowAggravated', 'etfInflow', 'etfInflowAggravated', 'oiDrop', 'oiDropAggravated', 'oiLong', 'oiLongAggravated', 'oiShort', 'oiShortAggravated'],
    requiresUserAction: false,
    requestedDisruptionLevels: ['channel'],
    dedupeKeyBuilder: 'moduleSignal',
    dedupeUnit: 'condition',
    conditionWindowMs: 2 * 60 * 60 * 1_000,
    requestedBypassQuietHours: false
  }),
  notificationEvent(IDS.sourceSymbolRefused, {
    category: 'needs-action',
    body: true,
    requiresUserAction: true,
    requestedDisruptionLevels: ['desktop'],
    dedupeKeyBuilder: 'sourceIssue',
    dedupeUnit: 'condition',
    conditionWindowMs: 86_400_000,
    requestedBypassQuietHours: false
  }),
  notificationEvent(IDS.marketStateLegStatus, {
    category: 'reminder',
    bodyVariants: ['legGap', 'legFailed', 'legRecovered'],
    requiresUserAction: false,
    requestedDisruptionLevels: [],
    dedupeKeyTemplate: 'market-state-leg:{leg}:{variant}:{sinceBucket}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  }),
  marketStateRegimeChangedNotificationEvent
])
