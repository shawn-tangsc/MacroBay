import type { NotificationEventDeclaration } from '@platform/notifications/contracts/notificationEventCatalog'
import { notificationEvent } from '@platform/notifications/contracts/notificationEventDeclaration'

import { WE_MEDIA_NOTIFICATION_EVENT_IDS as IDS } from '../contracts/weMediaIdentity'

/** 「生成帖子」结果通知（从产品 manifest 归位到能力）。 */
export const weMediaNotificationEvents: readonly NotificationEventDeclaration[] = Object.freeze([
  notificationEvent(IDS.postGenerationResult, {
    category: 'completed',
    body: true,
    requiresUserAction: false,
    requestedDisruptionLevels: ['channel'],
    dedupeKeyTemplate: 'post-generation:{runAt}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  }),
  notificationEvent(IDS.candidateHighScore, {
    category: 'completed',
    bodyVariants: ['material', 'view'],
    requiresUserAction: false,
    requestedDisruptionLevels: ['channel'],
    dedupeKeyTemplate: 'candidate-high-score:{candidateId}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  })
])
