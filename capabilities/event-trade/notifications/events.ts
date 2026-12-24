/**
 * 事件交易 · 五类通知事件声明（技术契约 §5 / §10.3，2026-12-24 晚定）。
 *
 * 事件 id 统一用产品通知前缀 `market-intelligence.event-trade.*`（与现行产品通知前缀一致；
 * 不复用 `analysis.conclusion`）。声明在此 + manifest `notifications.events`；
 * 文案键由 `notificationEvent(id, …)` 机械生成；批准行与文案表由签署人（情报模块产品经理）
 * 补进产品通知批准表与产品文案表——实现线不自批、不在能力层写产品路径。
 *
 * 不推清单：`pass`（不做）、背景事件、`lead` 线索、模型调用失败、形状 / 证据回问后无结论、
 * 执行不了（`event_trade_execution_blocks`，不是建议）、`unavailable` 读不到。
 */
import type { NotificationEventDeclaration } from '@platform/notifications/contracts/notificationEventCatalog'
import { notificationEvent } from '@platform/notifications/contracts/notificationEventDeclaration'

export const EVENT_TRADE_NOTIFICATION_EVENT_IDS = Object.freeze({
  scheduledConclusion: 'market-intelligence.event-trade.scheduled-conclusion',
  suddenConclusion: 'market-intelligence.event-trade.sudden-conclusion',
  stopTriggered: 'market-intelligence.event-trade.stop-triggered',
  waitTriggered: 'market-intelligence.event-trade.wait-triggered',
  expiryReview: 'market-intelligence.event-trade.expiry-review'
} as const)

export const eventTradeNotificationEvents: readonly NotificationEventDeclaration[] = Object.freeze([
  notificationEvent(EVENT_TRADE_NOTIFICATION_EVENT_IDS.scheduledConclusion, {
    category: 'completed',
    body: true,
    requiresUserAction: false,
    requestedDisruptionLevels: ['toast', 'channel'],
    dedupeKeyTemplate: 'event-trade-conclusion:{recordId}:{version}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  }),
  notificationEvent(EVENT_TRADE_NOTIFICATION_EVENT_IDS.suddenConclusion, {
    category: 'completed',
    body: true,
    requiresUserAction: false,
    requestedDisruptionLevels: ['toast', 'channel'],
    dedupeKeyTemplate: 'event-trade-sudden-conclusion:{recordId}:{version}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  }),
  notificationEvent(EVENT_TRADE_NOTIFICATION_EVENT_IDS.stopTriggered, {
    category: 'reminder',
    body: true,
    requiresUserAction: false,
    requestedDisruptionLevels: ['toast', 'channel'],
    dedupeKeyTemplate: 'event-trade-stop:{recordId}:{version}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  }),
  notificationEvent(EVENT_TRADE_NOTIFICATION_EVENT_IDS.waitTriggered, {
    category: 'reminder',
    body: true,
    requiresUserAction: false,
    requestedDisruptionLevels: ['toast', 'channel'],
    dedupeKeyTemplate: 'event-trade-wait:{eventKey}:{waitWorkVersion}:{instrument}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  }),
  notificationEvent(EVENT_TRADE_NOTIFICATION_EVENT_IDS.expiryReview, {
    category: 'completed',
    body: true,
    requiresUserAction: false,
    requestedDisruptionLevels: ['toast', 'channel'],
    dedupeKeyTemplate: 'event-trade-review:{recordId}:{version}',
    dedupeUnit: 'occurrence',
    requestedBypassQuietHours: false
  })
])
