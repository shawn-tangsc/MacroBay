import type { MarketAnalysisVocabularyFragment } from '@capabilities/shared-contracts'

/** 持仓/资金费率/期权偏斜数据系列的中文词。 */
export const derivativesAnalysisVocabulary = Object.freeze({
  metric: Object.freeze({
    'funding-rate-percent': '资金费率',
    'open-interest-notional-usd': 'Binance 永续持仓名义额',
    'open-interest-change-24h-pct': '持仓 24 小时变化',
    'positioning-state': '持仓与费率组合态',
    'option-skew-risk-reversal-points': 'BTC 期权偏斜（25Δ／30 天，波动点）',
    'option-skew-change-5d-points': 'BTC 期权偏斜 5 日变化（波动点）',
    'option-skew-coverage-days': 'BTC 期权偏斜覆盖天数'
  }),
  positioningState: Object.freeze({
    deleveraging: '去杠杆 · 多头减仓',
    'short-crowded': '空头拥挤',
    'long-crowded': '多头拥挤',
    refilling: '杠杆回补 · 未拥挤',
    neutral: '中性',
    mixed: '方向分歧'
  }),
  caveat: Object.freeze({
    'futures-crowding-not-configured': '合约拥挤度这一路没配置',
    'futures-crowding-unavailable': '合约拥挤度这次没读到',
    'futures-crowding-empty': '合约拥挤度今天没有档位',
    'futures-crowding-position-unknown': '合约拥挤度这一档判断不了现价在哪一侧',
    'option-skew-unavailable': '期权偏斜读数不可用',
    'option-skew-coverage-short': '期权偏斜历史不足 30 天'
  })
}) satisfies MarketAnalysisVocabularyFragment
