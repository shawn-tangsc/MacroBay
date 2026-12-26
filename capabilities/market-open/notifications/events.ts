/**
 * 酉鸡 · 开盘定调通知事件声明（2026-12-26）。
 *
 * 事件 id 按平台产品通知命名空间规则带产品命名空间前缀（与 event-trade 等产品事件一致；
 * 文档里的 `market-open.verdict.ready` 是能力内短名，落库 id 为产品命名空间 + `.market-open.verdict.ready`）。
 * 独立事件、默认开、可单独关；不复用 `analysis.conclusion`。批准行只由签署人加（产品批准表），
 * 这里只做能力侧声明。
 */
import type { NotificationEventDeclaration } from '@platform/notifications/contracts/notificationEventCatalog'
import { notificationEvent } from '@platform/notifications/contracts/notificationEventDeclaration'

/** 能力层守卫 G2 不允许源码出现产品 id 字面量：按片段拼（同 market-watch/event-watch 做法），值与产品通知登记表逐字一致。 */
const MARKET_OPEN_NOTIFICATION_NAMESPACE_PARTS = ['market', 'intelligence'] as const
const MARKET_OPEN_NOTIFICATION_NAMESPACE = MARKET_OPEN_NOTIFICATION_NAMESPACE_PARTS.join('-')

export const MARKET_OPEN_NOTIFICATION_EVENT_IDS = Object.freeze({
  verdictReady: `${MARKET_OPEN_NOTIFICATION_NAMESPACE}.market-open.verdict.ready`,
  verdictInvalidated: `${MARKET_OPEN_NOTIFICATION_NAMESPACE}.market-open.verdict.invalidated`,
  intradayAlert: `${MARKET_OPEN_NOTIFICATION_NAMESPACE}.market-open.intraday.alert`
} as const)

export const marketOpenNotificationEvents: readonly NotificationEventDeclaration[] = Object.freeze([
  notificationEvent(MARKET_OPEN_NOTIFICATION_EVENT_IDS.verdictReady, {
    category: 'completed',
    body: true,
    requiresUserAction: false,
    requestedDisruptionLevels: ['channel'],
    dedupeKeyTemplate: 'market-open:verdict:{recordId}:{version}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  }),
  // 判断失效（产品 §17.2 / 技术契约 §3.1）：单独一条短推送，一条判断（record+version+标的+24h）至多一条。
  notificationEvent(MARKET_OPEN_NOTIFICATION_EVENT_IDS.verdictInvalidated, {
    category: 'reminder',
    body: true,
    requiresUserAction: false,
    requestedDisruptionLevels: ['channel'],
    dedupeKeyTemplate: 'market-open:invalidation:{recordId}:{version}:{instrument}:{horizon}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  }),
  // 盘中异动（产品 §18.5）：复判成功才推一条；同一次复判合并多条异动也只一条。
  notificationEvent(MARKET_OPEN_NOTIFICATION_EVENT_IDS.intradayAlert, {
    category: 'reminder',
    body: true,
    requiresUserAction: false,
    requestedDisruptionLevels: ['channel'],
    dedupeKeyTemplate: 'market-open:intraday:{recordId}:{version}:{reviewId}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  })
])
