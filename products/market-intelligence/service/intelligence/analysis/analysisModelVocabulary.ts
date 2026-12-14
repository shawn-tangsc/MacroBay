import { MARKET_ANALYSIS_CONTEXT_CAVEATS, MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS } from '../../../contracts/marketAnalysisContracts'
import type { MarketAnalysisReadableNames } from '../../../contracts/marketAnalysisReadableText'

/**
 * The words the model reads.
 *
 * The prompt is Chinese and the model writes the published conclusion in Chinese, so this
 * vocabulary is Chinese only. It exists because the model must never be handed a raw
 * identifier to copy: asked to "quote the fields that changed", it quoted `change-1d-usd`
 * and `consensus` straight into the published conclusion, which no reader could follow.
 *
 * The renderer's names for the same identifiers are product copy and live in the product i18n
 * registry (`desktop/shared/i18n/productText.ts`), because the main process must not import
 * renderer code. `analysisModelVocabulary.test.ts` keeps the two in step: the id sets must
 * match, and the Chinese text must be identical.
 */
export const analysisModelVocabulary: MarketAnalysisReadableNames = Object.freeze({
  domain: Object.freeze({
    macro: '宏观', capital: '资金面', sentiment: '情绪', funding: '资金费率', 'cross-asset': '跨资产'
  }),
  metric: Object.freeze({
    /**
     * 来源即指标名（技术方案 v2 §5）：值来自读者录入时**替代** `actual` / `consensus` / `surprise`，
     * 名字本身就说明来源，模型不必去上下文里找那句汇总。
     */
    [MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.readerEnteredActual]: '公布值（读者自己录入）',
    [MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.readerEnteredConsensus]: '市场预期（读者自己录入）',
    [MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.readerEnteredSurprise]: '预期差（读者自己录入的数值算出）',
    'current-usd': '当前值',
    'change-1d-usd': '1 日变化',
    'change-7d-usd': '7 日变化',
    'change-30d-usd': '30 日变化',
    'etf-net-flow-usd': 'ETF 净流入',
    'etf-net-flow-3d-usd': 'ETF 3 日累计净流入',
    'etf-net-flow-5d-usd': 'ETF 5 日累计净流入',
    'etf-net-flow-20d-usd': 'ETF 20 日累计净流入',
    'funding-rate-percent': '资金费率',
    'open-interest-notional-usd': 'Binance 永续持仓名义额',
    'open-interest-change-24h-pct': '持仓 24 小时变化',
    'positioning-state': '持仓与费率组合态',
    'divergence-escalation': '需解读的背离组合',
    'divergence-liquidity-leverage': '背离·弹药收缩而空头加仓',
    'divergence-flows-price': '背离·现货流出而价格未跌',
    'divergence-narrative-price': '背离·看空消息未计价',
    'fear-greed-index': '恐惧与贪婪指数',
    // 指数的「水平与时间结构」（用户 2026-12-07 的四层读法）：档位与变化由代码给，
    // 模型不许拿分数按 24/49/50/74 自己划档，也不许自己算差值。
    'fear-greed-band': '情绪档位',
    'fear-greed-previous-band': '上一次发布的情绪档位',
    'fear-greed-change-points': '与上一次发布相比的点数变化',
    'fear-greed-band-streak-days': '档内连续读数天数',
    'fear-greed-percentile': '一年分位',
    'fear-greed-percentile-basis-days': '一年分位基数天数',
    // 期权偏斜（2026-11-28 进快照）：最新读数与五桶变化，两条腿与指数口径不同、不许相加。
    'option-skew-risk-reversal-points': 'BTC 期权偏斜（25Δ／30 天，波动点）',
    'option-skew-change-5d-points': 'BTC 期权偏斜 5 日变化（波动点）',
    'option-skew-coverage-days': 'BTC 期权偏斜覆盖天数',
    'price-return-15m': '15 分钟价格收益',
    'price-return-2h': '2 小时价格收益',
    'price-return-8h': '8 小时价格收益',
    'price-return-24h': '24 小时价格收益',
    'price-return-3d': '3 天价格收益',
    'relative-return-2h': '2 小时相对收益（BTC 相对 ETH）',
    'cpi-12-month-percent': 'CPI 年率',
    score: '评分',
    'event-name': '事件',
    'lifecycle-state': '生命周期',
    'scheduled-date': '计划日期',
    'scheduled-at': '计划时间',
    // 一直没有词表条目：Q3 缺口点名时会漏成 kebab，模型跟着把英文标识念进正文。
    importance: '重要性',
    'official-release-date': '官方发布日期',
    actual: '实际值',
    previous: '前值',
    consensus: '市场预期',
    surprise: '预期差（实际−预期）',
    'event-excerpt': '事件摘要',
    'news-sentiment': '新闻舆情',
    'dollar-index-level': '美元指数', 'dollar-index-return-15m': '美元指数 15 分钟变化',
    'dollar-index-return-1h': '美元指数 1 小时变化', 'dollar-index-return-4h': '美元指数 4 小时变化',
    'dollar-index-return-24h': '美元指数 24 小时变化', 'gold-price-usd-oz': '黄金价格',
    // 2026-12-14：这两族原先没有名字，模型拿到的只有裸标识符（周档因此写成「三条腿没有变化读数」）。
    // 美元 7 天与黄金 24 小时/7 天是周档「过去三天」两侧最近的窗口——宏观那份快照算得出这两档。
    'dollar-index-return-7d': '美元指数 7 天变化',
    'gold-return-24h': '黄金 24 小时变化', 'gold-return-7d': '黄金 7 天变化',
    'us-10y-yield': '美债 10 年期收益率', 'us-10y-yield-change-1d': '美债 10 年期 1 日变化',
    'us-10y-real-yield': '美债 10 年期实际利率', 'us-10y-real-yield-change-1d': '美债 10 年期实际利率 1 日变化',
    'us-2y-yield': '美债 2 年期收益率', 'us-2y-yield-change-1d': '美债 2 年期 1 日变化',
    'us-10y-breakeven-inflation': '美债 10 年期盈亏平衡通胀', 'us-10y-2y-term-spread': '10Y−2Y 期限利差',
    // The policy path: the odds are a market price, the projections belong to one meeting, and the
    // vote is the committee's own record. Names say which is which so a conclusion cannot merge them.
    'policy-next-meeting-date': '下次会议日期',
    'policy-implied-probability': '下次会议市场定价概率',
    'policy-implied-probability-change-24h': '概率 24 小时变化',
    'policy-target-range': '政策目标区间',
    'policy-sep-median-current-year': 'SEP 本年中位',
    'policy-sep-median-path': 'SEP 中位路径',
    'policy-last-decision-vote': '上次决议票型'
  }),
  subject: Object.freeze({
    stablecoins: '稳定币', BTC: 'BTC', ETH: 'ETH', market: '市场', all: '全部', 'btc-vs-eth': 'BTC 相对 ETH',
    'consumer-price-index': '消费者物价指数', 'employment-situation': '就业形势', fomc: '美联储议息',
    pce: 'PCE 物价', 'core-pce': '核心 PCE', gdp: 'GDP',
    'economic-indicator': '经济指标', 'financial-event': '金融事件', 'central-bank-activity': '央行活动',
    'usd-index': '美元指数', gold: '黄金', 'us-treasury': '美债利率',
    'no-change': '维持不变', 'hike-25': '加息 25bp', 'hike-50-plus': '加息 50bp 以上',
    'cut-25': '降息 25bp', 'cut-50-plus': '降息 50bp 以上'
  }),
  eventName: Object.freeze({
    cpi: '消费者物价指数（CPI）', 'core-cpi': '核心 CPI', 'nonfarm-payrolls': '非农就业人数',
    unemployment: '失业率', 'average-hourly-earnings': '平均时薪', pce: 'PCE 物价', 'core-pce': '核心 PCE',
    gdp: 'GDP', fomc: '美联储议息会议'
  }),
  lifecycleState: Object.freeze({ scheduled: '待公布', released: '已公布', cancelled: '已取消' }),
  /**
   * 档位是**值**，不是标识符：`extreme-fear` 落进中文结论里没人读得懂。
   * 五个词与卡片弧下方的档位词同义，边界只有一个来源（`resolveFearGreedSnapshotBucket`）。
   */
  fearGreedBand: Object.freeze({
    'extreme-fear': '极端恐惧',
    'fear': '恐惧',
    'neutral': '中性',
    'greed': '贪婪',
    'extreme-greed': '极端贪婪'
  }),
  positioningState: Object.freeze({
    'deleveraging': '去杠杆 · 多头减仓',
    'short-crowded': '空头拥挤',
    'long-crowded': '多头拥挤',
    'refilling': '杠杆回补 · 未拥挤',
    'neutral': '中性',
    'mixed': '方向分歧'
  }),
  comparability: Object.freeze({ comparable: '可比', 'not-comparable': '不可比' }),
  caveat: Object.freeze({
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.maxItemsTruncated]: '证据条数已截断',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.sourceHealthUnavailable]: '来源健康度不可用',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable]: '查询不可用',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryEmpty]: '查询结果为空',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.evidenceUnavailable]: '证据不可用',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.notComparable]: '与其他数据不可比',
    // 合约拥挤度那三条（2026-12-07 架构师签）：没配 / 读失败 / 确实没有，三种必须分开写。
    'futures-crowding-not-configured': '合约拥挤度这一路没配置',
    'futures-crowding-unavailable': '合约拥挤度这次没读到',
    'futures-crowding-empty': '合约拥挤度今天没有档位',
    'futures-crowding-position-unknown': '合约拥挤度这一档判断不了现价在哪一侧',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarUnavailable]: '经济日历不可用',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarEmpty]: '经济日历为空',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarConsensusUnavailable]: '缺少市场预期值',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarQueryNotWired]: '经济日历未接线',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.readerEnteredValue]: '读者自己录入的数值',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.newsSentimentUnavailable]: '新闻舆情不可用',
    /* 本月一条一级发布都没有：读成功了，但这一档缺整月——和「读不到」是两句话（2026-11-14）。 */
    'tier1-absent-in-month': '本月没有一级指标发布',
    'observed-unverified': '来源身份未验证',
    'provider-title-is-display-name': '事件名取自提供方标题',
    'provider-surprise-not-comparable': '预期差不可计算',
    'provider-observation-identity-missing': '日历观测缺少稳定身份',
    'provider-observation-page-unavailable': '日历观测不可用',
    'provider-observation-pages-truncated': '日历观测分页已截断',
    'provider-observations-truncated': '日历观测条数已截断',
    'etf-unavailable': 'ETF 数据不可用',
    'sentiment-not-computed-as-of': '情绪指标尚未计算',
    'domain-not-requested': '未请求该域',
    'query-not-run': '尚未执行查询',
    'official-time-not-published': '官方未公布时间',
    'official-timezone-not-published': '官方未公布时区',
    'official-period-not-published-in-ics': '官方未公布统计期',
    'official-value-revised': '官方值已修订',
    'manual-ics-import': '手工导入日历',
    'bls-python-schedule': 'BLS 自动排期',
    'bea-official-rss-release-page': 'BEA 官方发布页',
    // The Nasdaq 100 row's two admitted instruments: the cash index prints only in its session, and
    // the fallback is a tokenised perpetual rather than the index itself.
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.crossAssetIndexCashSession]: '仅美股现金时段',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.crossAssetIndexProxy]: '代币化指数代理',
    // The macro rows' own limitations: the dollar may be this product's synthesis, the FRED series
    // are daily closes, and a reading that aged out is named rather than restated as current.
    'official-daily-close': '官方日频收盘，可能滞后数个交易日',
    'synthetic-dollar-index': '合成美元指数（非官方 ICE 指数）',
    'provider-time-series': '提供方时间序列（按提供方周期成 bar）',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryStale]: '读数已过期，不作为当前值',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.macroRatesMixedPeriods]: '两条日频序列观察日不一致，不计算差值',
    // The policy path's own limits: odds are a venue's price, projections belong to the latest
    // meeting that published them, and an absent change is not a zero.
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.policyPathUnavailable]: '政策路径数据不可用',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.policyPathTruncated]: '政策路径事实已截断',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.policyPathChange24hUnavailable]: '概率 24 小时变化尚未可得',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.policyPathSepUnavailable]: 'SEP 中位数不可用',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.policyPathRangeUnavailable]: '政策目标区间不可用',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.policyPathSourceUrlInvalid]: '政策路径来源链接无效',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.optionSkewUnavailable]: '期权偏斜读数不可用',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.optionSkewCoverageShort]: '期权偏斜历史不足 30 天',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.fearGreedSeriesUnavailable]: '恐惧贪婪日序列读不到，档位与变化无从判断',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.fearGreedBandStreakWindowCapped]: '档内天数已到窗口边界，只能确定至少这么多天',
    // 三条「确实没有 / 没读到」的缺口：名字必须与读者文案**逐字相等**（架构师 2026-12-07）。
    // 缺名字时 `readableAnalysisName` 会回落到裸码，机器码会直接进模型、再进正文。
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.newsSentimentNoneInWindow]: '这段时间没有新的强舆情（库读得到）',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.crossAssetReadFailed]: '跨资产这几条腿这次没读到',
    [MARKET_ANALYSIS_CONTEXT_CAVEATS.crossAssetLegsMissing]: '这几条腿这次没读到',
    'odds-are-market-pricing': '预测市场盘口，不是官方预期',
    'projections-from-latest-sep-meeting': 'SEP 属最近一次发布会议'
  }),
  /**
   * Prompt vocabulary that reaches a conclusion as an ordinary English word rather than as a
   * fact, which is why these are registered separately.
   */
  term: Object.freeze({ consensus: '市场预期值', actual: '实际值', previous: '前值', stablecoins: '稳定币' })
})

/**
 * 事实的**值**也有可读名：档位、持仓态、日历生命周期这些字段的值本身是 kebab（`extreme-fear`），
 * 直接进提示词，模型就会把它抄进正文（2026-12-07 真机：正文写「档位 extreme-fear」）。
 *
 * 一张「指标 → 值组」的表，值组就是上面的词表；**找不到就原样返回**（不猜、不拼）。
 */
export const analysisFactValueGroupByMetric: Readonly<Record<string, keyof MarketAnalysisReadableNames>> = Object.freeze({
  'fear-greed-band': 'fearGreedBand',
  'fear-greed-previous-band': 'fearGreedBand',
  'positioning-state': 'positioningState',
  'lifecycle-state': 'lifecycleState'
})

/** 一条事实的值 → 读者可读词；没有对应的词就 `undefined`（调用方按原值渲染，不编）。 */
export function readableFactValueName(
  vocabulary: MarketAnalysisReadableNames,
  metric: string,
  value: unknown
): string | undefined {
  const group = analysisFactValueGroupByMetric[metric]
  if (group === undefined || typeof value !== 'string') return undefined
  const words = vocabulary[group] as Readonly<Record<string, string>> | undefined
  return words?.[value]
}

/** Identifiers whose missing name would leave a reader with a machine encoding. */
export const analysisVocabularyRequiredIds = Object.freeze({
  metric: Object.freeze([
    ...Object.values(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS),
    'current-usd', 'change-1d-usd', 'change-7d-usd', 'change-30d-usd', 'etf-net-flow-usd', 'etf-net-flow-3d-usd', 'etf-net-flow-5d-usd', 'etf-net-flow-20d-usd',
    'funding-rate-percent', 'open-interest-notional-usd', 'open-interest-change-24h-pct', 'positioning-state', 'fear-greed-index',
    'fear-greed-band', 'fear-greed-previous-band', 'fear-greed-change-points', 'fear-greed-band-streak-days',
    'fear-greed-percentile', 'fear-greed-percentile-basis-days',
    'option-skew-risk-reversal-points', 'option-skew-change-5d-points', 'option-skew-coverage-days', 'price-return-15m', 'price-return-2h', 'price-return-8h', 'price-return-24h', 'price-return-3d', 'relative-return-2h',
    // 重点舆情：每条新闻作为一条事实进入快照，模型必须认得它的名字。
    'news-sentiment', 'event-excerpt',
    // The 市场状态 block's dollar/gold row and FRED's daily rate block, which the analysis reads as
    // facts: an identifier the model is handed must have a reader-facing name.
    'dollar-index-level', 'dollar-index-return-15m', 'dollar-index-return-1h', 'dollar-index-return-4h', 'dollar-index-return-24h',
    'gold-price-usd-oz', 'us-10y-yield', 'us-10y-yield-change-1d', 'us-10y-real-yield', 'us-10y-real-yield-change-1d',
    'us-2y-yield', 'us-2y-yield-change-1d', 'us-10y-breakeven-inflation', 'us-10y-2y-term-spread',
    // The policy path's facts are handed to the model too; an unnamed metric would be copied raw.
    'policy-next-meeting-date', 'policy-implied-probability', 'policy-implied-probability-change-24h',
    'policy-target-range', 'policy-sep-median-current-year', 'policy-sep-median-path', 'policy-last-decision-vote'
  ]),
  caveat: Object.freeze(Object.values(MARKET_ANALYSIS_CONTEXT_CAVEATS)),
  domain: Object.freeze(['macro', 'capital', 'sentiment', 'funding', 'cross-asset']),
  fearGreedBand: Object.freeze(['extreme-fear', 'fear', 'neutral', 'greed', 'extreme-greed']),
  term: Object.freeze(['consensus'])
})
