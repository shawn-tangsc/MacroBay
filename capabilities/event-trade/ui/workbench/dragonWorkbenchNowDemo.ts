import type { CurrentEventTradeItem } from '../../contracts/eventTradeRecords'

/**
 * 纸面建议的演示数据（用户 2026-12-25「用 demo 数据也给我先放出来，我看看效果」）。
 * 只在产品页显式开启 `paperSuggestionDemo` 且真实读口为空时展示；卡片上标「演示」，不可点开详情。
 * 数值与文案对的是设计稿里的 BTC / ETH 永续两例；确认版式后删除本文件与开关，不进入正式建议。
 */
const NOW = Date.now()
const ENTRY_AT = new Date(NOW - 14 * 60 * 1_000).toISOString()
const OBSERVED_AT = new Date(NOW).toISOString()
const EXPIRES_AT = new Date(NOW + (45 * 60 + 20) * 1_000).toISOString()

const BTC_PERP_BASIS = {
  market: 'crypto-perp' as const,
  instrument: 'btc' as const,
  sourceId: 'binance-futures-positioning' as const,
  venue: 'binance-usdm-futures' as const,
  symbol: 'BTCUSDT' as const,
  quoteCurrency: 'USDT' as const,
  priceKind: 'mark-price' as const
}

const ETH_PERP_BASIS = {
  ...BTC_PERP_BASIS,
  instrument: 'eth' as const,
  symbol: 'ETHUSDT' as const
}

export const DRAGON_WORKBENCH_DEMO_TRADES: readonly CurrentEventTradeItem[] = Object.freeze([
  Object.freeze({
    recordId: 'demo:zodiac-dragon:btc-perp',
    version: 1,
    eventName: '某交易所 · 监管处罚',
    eventSourceType: 'sudden',
    action: 'sell',
    instrument: 'btc',
    instrumentKind: 'crypto-perp',
    directionProbability: 57,
    directionProbabilityBasis: '监管处罚确认后风险偏好受压、BTC 永续标记价 5m 走弱；模型给做空方向概率 57%。',
    confidence: 'medium',
    confidenceBasis: '多源确认已到、24/7 同源标记价可得；单一事件链、缺历史样本，置信度中。',
    allocation: 'normal',
    stop: Object.freeze([Object.freeze({ kind: 'price', instrument: 'btc', comparator: 'above', levelRef: '24h-high' })]),
    priceBasis: Object.freeze(BTC_PERP_BASIS),
    entry: Object.freeze({ price: 89640, at: ENTRY_AT, observedAt: ENTRY_AT, resolution: '5m' }),
    publishedAt: ENTRY_AT,
    expiresAt: EXPIRES_AT,
    quote: Object.freeze({ state: 'available' as const, price: 89412.6, observedAt: OBSERVED_AT, dataState: 'live' as const }),
    pnlPercent: 0.25
  }),
  Object.freeze({
    recordId: 'demo:zodiac-dragon:eth-perp',
    version: 1,
    eventName: '某交易所 · 监管处罚',
    eventSourceType: 'sudden',
    action: 'sell',
    instrument: 'eth',
    instrumentKind: 'crypto-perp',
    directionProbability: 56,
    directionProbabilityBasis: '监管处罚确认后风险偏好受压、ETH 永续标记价 5m 走弱；模型给做空方向概率 56%。',
    confidence: 'medium',
    confidenceBasis: '多源确认已到、24/7 同源标记价可得；单一事件链、缺历史样本，置信度中。',
    allocation: 'less',
    stop: Object.freeze([Object.freeze({ kind: 'price', instrument: 'eth', comparator: 'above', levelRef: '24h-high' })]),
    priceBasis: Object.freeze(ETH_PERP_BASIS),
    entry: Object.freeze({ price: 3120, at: ENTRY_AT, observedAt: ENTRY_AT, resolution: '5m' }),
    publishedAt: ENTRY_AT,
    expiresAt: EXPIRES_AT,
    quote: Object.freeze({ state: 'available' as const, price: 3106.8, observedAt: OBSERVED_AT, dataState: 'live' as const }),
    pnlPercent: 0.42
  })
])
