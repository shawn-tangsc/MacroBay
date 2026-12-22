import type { NotificationEventDeclaration } from '@platform/notifications/contracts/notificationEventCatalog'
import { notificationEvent } from '@platform/notifications/contracts/notificationEventDeclaration'

import { FUNDS_LEDGER_NOTIFICATION_EVENT_IDS as IDS } from '../contracts/fundsLedgerIdentity'

/** R42 资金面读数变化通知（从产品契约归位到能力）。 */
export const fundsLedgerNotificationEvents: readonly NotificationEventDeclaration[] = Object.freeze([
  notificationEvent(IDS.capitalFlowEtfUpdated, {
    category: 'reminder',
    bodyVariants: ['arrived', 'revised'],
    requiresUserAction: false,
    requestedDisruptionLevels: ['popup', 'desktop'],
    dedupeKeyTemplate: 'capital-flow-etf-update:{asset}:{tradingDate}:{kind}:{day}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  }),
  notificationEvent(IDS.capitalFlowStablecoinUpdated, {
    category: 'reminder',
    body: true,
    requiresUserAction: false,
    requestedDisruptionLevels: ['popup', 'desktop'],
    dedupeKeyTemplate: 'capital-flow-stablecoin-update:{day}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  })
])
