import type { CurrentEventTradeItem } from '../../contracts/eventTradeRecords'

/**
 * 纸面建议的演示数据（用户 2026-12-25「用 demo 数据也给我先放出来，我看看效果」）。
 * 只在产品页显式开启 `paperSuggestionDemo` 且真实读口为空时展示；卡片上标「演示」，不可点开详情。
 * 确认版式后删除本文件与开关，不进入正式建议。
 */
const NOW = Date.now()
const PUBLISHED_AT = new Date(NOW).toISOString()
const IN_THREE_HOURS = new Date(NOW + 3 * 60 * 60 * 1_000).toISOString()
const IN_SEVEN_HOURS = new Date(NOW + 7 * 60 * 60 * 1_000).toISOString()

const BTC_BASIS = {
  market: 'crypto-spot' as const,
  instrument: 'btc' as const,
  sourceId: 'binance-spot-market' as const,
  venue: 'binance-spot' as const,
  symbol: 'BTCUSDT' as const,
  quoteCurrency: 'USDT' as const
}

const ETH_BASIS = {
  ...BTC_BASIS,
  instrument: 'eth' as const,
  symbol: 'ETHUSDT' as const
}

export const DRAGON_WORKBENCH_DEMO_TRADES: readonly CurrentEventTradeItem[] = Object.freeze([
  Object.freeze({
    recordId: 'demo:zodiac-dragon:pce:btc',
    version: 1,
    eventName: '美国 · 11 月核心 PCE 年率',
    eventSourceType: 'scheduled',
    action: 'buy',
    instrument: 'btc',
    instrumentKind: 'crypto-spot',
    directionProbability: 61,
    confidence: 'medium',
    allocation: 'less',
    stop: Object.freeze([Object.freeze({ kind: 'price', instrument: 'btc', comparator: 'below', levelRef: '24h-low' })]),
    priceBasis: Object.freeze(BTC_BASIS),
    entry: Object.freeze({ price: 90000, at: PUBLISHED_AT, observedAt: PUBLISHED_AT, resolution: '5m' }),
    publishedAt: PUBLISHED_AT,
    expiresAt: IN_THREE_HOURS
  }),
  Object.freeze({
    recordId: 'demo:zodiac-dragon:nonfarm:eth',
    version: 1,
    eventName: '美国 · 12 月非农就业',
    eventSourceType: 'scheduled',
    action: 'sell',
    instrument: 'eth',
    instrumentKind: 'crypto-spot',
    directionProbability: 56,
    confidence: 'low',
    allocation: 'normal',
    stop: Object.freeze([Object.freeze({ kind: 'price', instrument: 'eth', comparator: 'above', levelRef: '24h-high' })]),
    priceBasis: Object.freeze(ETH_BASIS),
    entry: Object.freeze({ price: 3100, at: PUBLISHED_AT, observedAt: PUBLISHED_AT, resolution: '5m' }),
    publishedAt: PUBLISHED_AT,
    expiresAt: IN_SEVEN_HOURS
  })
])
