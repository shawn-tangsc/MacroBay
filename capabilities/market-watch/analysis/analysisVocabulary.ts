import type { MarketAnalysisVocabularyFragment } from '@capabilities/shared-contracts'

/** 行情/价格收益/背离数据系列的中文词。 */
export const marketWatchAnalysisVocabulary = Object.freeze({
  metric: Object.freeze({
    'current-usd': '当前值',
    'change-1d-usd': '1 日变化',
    'change-7d-usd': '7 日变化',
    'change-30d-usd': '30 日变化',
    'divergence-escalation': '需解读的背离组合',
    'divergence-liquidity-leverage': '背离·弹药收缩而空头加仓',
    'divergence-flows-price': '背离·现货流出而价格未跌',
    'divergence-narrative-price': '背离·看空消息未计价',
    'price-return-15m': '15 分钟价格收益',
    'price-return-2h': '2 小时价格收益',
    'price-return-8h': '8 小时价格收益',
    'price-return-24h': '24 小时价格收益',
    'price-return-3d': '3 天价格收益',
    'relative-return-2h': '2 小时相对收益（BTC 相对 ETH）'
  }),
  subject: Object.freeze({
    BTC: 'BTC', ETH: 'ETH', market: '市场', all: '全部', 'btc-vs-eth': 'BTC 相对 ETH'
  }),
  caveat: Object.freeze({
    'cross-asset-read-failed': '跨资产这几条腿这次没读到',
    'cross-asset-legs-missing': '这几条腿这次没读到',
    'us-cash-session': '仅美股现金时段',
    'tokenized-index-proxy': '代币化指数代理'
  })
}) satisfies MarketAnalysisVocabularyFragment
