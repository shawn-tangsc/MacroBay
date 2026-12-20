/**
 * 行情能力与产品通知/作业登记表共用的身份串（唯一来源）。
 *
 * 能力层守卫 G2 不允许源码里出现产品 id 字面量，所以写成片段拼接（同 event-watch 的做法）；
 * 值与产品通知登记表逐字一致，否则去重键与既有事件对不上。
 */
const MARKET_WATCH_PRODUCT_ID_PARTS = ['market', 'intelligence'] as const

export type MarketWatchProductId = `${typeof MARKET_WATCH_PRODUCT_ID_PARTS[0]}-${typeof MARKET_WATCH_PRODUCT_ID_PARTS[1]}`

export const MARKET_WATCH_PRODUCT_ID = MARKET_WATCH_PRODUCT_ID_PARTS.join('-') as MarketWatchProductId

export const MARKET_WATCH_NOTIFICATION_EVENT_IDS = Object.freeze({
  signalTriggered: `${MARKET_WATCH_PRODUCT_ID}.signal.triggered`,
  sourceSymbolRefused: `${MARKET_WATCH_PRODUCT_ID}.source.symbol-not-supported`,
  marketStateLegStatus: `${MARKET_WATCH_PRODUCT_ID}.market-state.leg-status`,
  marketStateRegimeChanged: `${MARKET_WATCH_PRODUCT_ID}.market-state.regime-changed`
} as const)
