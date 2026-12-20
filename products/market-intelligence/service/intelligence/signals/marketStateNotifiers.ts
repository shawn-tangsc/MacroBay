/**
 * 搬迁转发壳（A4 `market-watch`）：正文在 `capabilities/market-watch/signals/marketStateNotifiers.ts`。
 *
 * 产品旧消费方这一轮一行不改；A9 删旧时删本文件。
 */
export {
  MARKET_STATE_NOTIFICATION_AGENT_ID,
  MARKET_STATE_NOTIFICATION_PRODUCER_ID,
  buildLegStatusRequest,
  legStatusNotifications,
  marketStateLegSymbol,
  notifyMarketStateLegStatuses,
  produceMarketStateNotifications,
  type LegStatusNotification,
  type LegStatusVariant,
  type MarketStateNotificationInput,
  type MarketStateNotificationOutcome
} from '@capabilities/market-watch'
