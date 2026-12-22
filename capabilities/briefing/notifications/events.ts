import type { NotificationEventDeclaration } from '@platform/notifications/contracts/notificationEventCatalog'
import { notificationEvent } from '@platform/notifications/contracts/notificationEventDeclaration'

import { BRIEFING_NOTIFICATION_EVENT_IDS as IDS } from '../contracts/briefingIdentity'

/** 日报与 AI 结论的通知事件声明（从产品 manifest 归位到能力）。 */
export const briefingNotificationEvents: readonly NotificationEventDeclaration[] = Object.freeze([
  notificationEvent(IDS.briefingFailed, {
    category: 'failure',
    bodyVariants: ['not-generated', 'editorial-missing'],
    requiresUserAction: true,
    requestedDisruptionLevels: ['desktop'],
    dedupeKeyTemplate: 'brief-failed:{date}:{period}',
    dedupeUnit: 'condition',
    conditionWindowMs: 86_400_000,
    requestedBypassQuietHours: false
  }),
  notificationEvent(IDS.briefingReady, {
    category: 'completed',
    body: true,
    requiresUserAction: false,
    requestedDisruptionLevels: ['channel', 'desktop'],
    dedupeKeyTemplate: 'briefing-ready:{date}:{periodId}:{locale}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  }),
  notificationEvent(IDS.timezoneInvalid, {
    category: 'needs-action',
    body: true,
    requiresUserAction: true,
    requestedDisruptionLevels: [],
    dedupeKeyTemplate: 'timezone-invalid:{date}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  }),
  notificationEvent(IDS.analysisFailed, {
    category: 'failure',
    body: true,
    requiresUserAction: true,
    requestedDisruptionLevels: [],
    dedupeKeyTemplate: 'analysis-failed:{identity}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  }),
  notificationEvent(IDS.analysisConclusion, {
    category: 'completed',
    body: true,
    requiresUserAction: false,
    requestedDisruptionLevels: ['channel'],
    dedupeKeyTemplate: 'analysis:{triggerKey}:{cutoff}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  })
])
