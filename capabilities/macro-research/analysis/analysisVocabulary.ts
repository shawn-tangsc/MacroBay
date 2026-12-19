import type { MarketAnalysisVocabularyFragment } from '@capabilities/shared-contracts'

/** 宏观利率/美元/黄金与政策路径数据系列的中文词。 */
export const macroResearchAnalysisVocabulary = Object.freeze({
  metric: Object.freeze({
    'dollar-index-level': '美元指数', 'dollar-index-return-15m': '美元指数 15 分钟变化',
    'dollar-index-return-1h': '美元指数 1 小时变化', 'dollar-index-return-4h': '美元指数 4 小时变化',
    'dollar-index-return-24h': '美元指数 24 小时变化', 'dollar-index-return-7d': '美元指数 7 天变化',
    'gold-price-usd-oz': '黄金价格', 'gold-return-24h': '黄金 24 小时变化', 'gold-return-7d': '黄金 7 天变化',
    'us-10y-yield': '美债 10 年期收益率', 'us-10y-yield-change-1d': '美债 10 年期 1 日变化',
    'us-10y-real-yield': '美债 10 年期实际利率', 'us-10y-real-yield-change-1d': '美债 10 年期实际利率 1 日变化',
    'us-2y-yield': '美债 2 年期收益率', 'us-2y-yield-change-1d': '美债 2 年期 1 日变化',
    'us-10y-breakeven-inflation': '美债 10 年期盈亏平衡通胀', 'us-10y-2y-term-spread': '10Y−2Y 期限利差',
    'policy-next-meeting-date': '下次会议日期',
    'policy-implied-probability': '下次会议市场定价概率',
    'policy-implied-probability-change-24h': '概率 24 小时变化',
    'policy-target-range': '政策目标区间',
    'policy-sep-median-current-year': 'SEP 本年中位',
    'policy-sep-median-path': 'SEP 中位路径',
    'policy-last-decision-vote': '上次决议票型'
  }),
  subject: Object.freeze({ 'usd-index': '美元指数', gold: '黄金', 'us-treasury': '美债利率' }),
  caveat: Object.freeze({
    'official-daily-close': '官方日频收盘，可能滞后数个交易日',
    'synthetic-dollar-index': '合成美元指数（非官方 ICE 指数）',
    'provider-time-series': '提供方时间序列（按提供方周期成 bar）',
    'query-stale': '读数已过期，不作为当前值',
    'macro-rates-mixed-observation-dates': '两条日频序列观察日不一致，不计算差值',
    'policy-path-unavailable': '政策路径数据不可用',
    'policy-path-facts-truncated': '政策路径事实已截断',
    'policy-path-24h-change-unavailable': '概率 24 小时变化尚未可得',
    'policy-path-sep-unavailable': 'SEP 中位数不可用',
    'policy-path-target-range-unavailable': '政策目标区间不可用',
    'policy-path-source-url-invalid': '政策路径来源链接无效',
    'odds-are-market-pricing': '预测市场盘口，不是官方预期',
    'projections-from-latest-sep-meeting': 'SEP 属最近一次发布会议'
  })
}) satisfies MarketAnalysisVocabularyFragment
