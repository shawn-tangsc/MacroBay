import type { ProductNotificationCatalog } from '@platform/notifications/contracts/productNotificationCatalog'

import { briefingNotificationEvents } from '@capabilities/briefing/capability.manifest'
import { dataSourcesNotificationEvents } from '@capabilities/data-sources'
import { eventWatchNotificationEvents } from '@capabilities/event-watch/capability.manifest'
import { fundsLedgerNotificationEvents } from '@capabilities/funds-ledger/capability.manifest'
import { intelligenceNotificationEvents } from '@capabilities/intelligence/capability.manifest'
import { marketWatchNotificationEvents } from '@capabilities/market-watch/capability.manifest'
import { weMediaNotificationEvents } from '@capabilities/we-media/capability.manifest'

import { MARKET_INTELLIGENCE_NOTIFICATION_APPROVALS } from '@products/market-intelligence/catalogs/notificationApprovals'
import { agentRoles } from '@products/market-intelligence/catalogs/agentRoleCatalog'
import { marketIntelligenceNotificationCopy } from './desktop/shared/i18n/text/notifications'

/**
 * 产品通知目录的装配：能力各自声明事件，产品只把它们与签署批准、通知文案聚合起来。
 * 平台通知运行时经生成物注入这份数据，不读 `product.manifest.ts`。
 */
export const marketIntelligenceProductNotifications: ProductNotificationCatalog = Object.freeze({
  productId: 'market-intelligence',
  events: Object.freeze([
    ...briefingNotificationEvents,
    ...dataSourcesNotificationEvents,
    ...eventWatchNotificationEvents,
    ...fundsLedgerNotificationEvents,
    ...intelligenceNotificationEvents,
    ...marketWatchNotificationEvents,
    ...weMediaNotificationEvents
  ]),
  approval: MARKET_INTELLIGENCE_NOTIFICATION_APPROVALS,
  copy: marketIntelligenceNotificationCopy,
  producerClaims: Object.freeze([
    'market-intelligence.dailyBriefing',
    'market-intelligence.collectSource'
  ])
})

/** 推送该署谁的名字：按角色表取 agentId；找不到返回 undefined，不硬映射。 */
export function notificationAuthorOf(zodiacKey: string): string | undefined {
  return agentRoles.find(role => role.zodiacKey === zodiacKey)?.agentId
}
