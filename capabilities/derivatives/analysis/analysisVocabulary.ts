import type { MarketAnalysisVocabularyFragment } from '@capabilities/shared-contracts'

/** 持仓/资金费率/期权偏斜数据系列的中文词。 */
export const derivativesAnalysisVocabulary = Object.freeze({
  metric: Object.freeze({
    'funding-rate-percent': '资金费率',
    'open-interest-notional-usd': 'Binance 永续持仓名义额',
    'open-interest-change-24h-pct': '持仓 24 小时变化',
    'open-interest-change-4h-pct': '持仓 4 小时变化',
    'open-interest-change-4h-percentile': '持仓 4 小时变化分位',
    'open-interest-change-24h-percentile': '持仓 24 小时变化分位',
    'funding-rate-percentile': '资金费率分位',
    'funding-estimated-rate-percent': '预估资金费率（下次结算）',
    'funding-next-settlement-at': '下次资金费率结算时刻',
    'funding-basis-rate-percent': '永续基差率',
    'long-short-ratio-top-position-percentile': '大户持仓比分位',
    'liquidation-map-total-notional-usd': '当轮清算档合计（估算）',
    'liquidation-band-below-low-usd': '下方强平带下沿（估算）',
    'liquidation-band-below-high-usd': '下方强平带上沿（估算）',
    'liquidation-band-below-notional-usd': '下方强平带金额（估算）',
    'liquidation-band-below-distance-pct': '距下方强平带（估算）',
    'liquidation-band-above-low-usd': '上方强平带下沿（估算）',
    'liquidation-band-above-high-usd': '上方强平带上沿（估算）',
    'liquidation-band-above-notional-usd': '上方强平带金额（估算）',
    'liquidation-band-above-distance-pct': '距上方强平带（估算）',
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
    'option-skew-coverage-short': '期权偏斜历史不足 30 天',
    'derivatives-premium-index-unavailable': '结算前预估费率这次没读到',
    'derivatives-premium-index-empty': '结算前预估费率确实没有',
    'derivatives-premium-index-stale': '结算前预估费率已过期',
    'derivatives-liquidation-bands-unavailable': '强平带估算这次没读到',
    'derivatives-liquidation-bands-empty': '强平带估算确实没有',
    'derivatives-liquidation-bands-stale': '强平带估算已过期',
    'derivatives-liquidation-bands-estimated': '强平带为估算 · 非交易所强平数据',
    'derivatives-liquidation-bands-mark-price-unavailable': '标记价没读到，强平带距离未算',
    'derivatives-percentiles-unavailable': '分位读数这次没读到',
    'derivatives-percentile-oi-insufficient-samples': '持仓变化分位样本不足',
    'derivatives-percentile-funding-insufficient-samples': '资金费率分位样本不足',
    'derivatives-percentile-ratio-insufficient-samples': '多空比分位样本不足'
  })
}) satisfies MarketAnalysisVocabularyFragment
