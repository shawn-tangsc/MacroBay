/**
 * 分析快照的 caveat（缺口）码表。
 *
 * 从 marketAnalysisContracts 抽出来（2026-12-07）：那份文件是体积基线、只许变短，而加一个
 * caveat 码就要往里加几行。抽成独立模块后加码不再顶基线；闭集仍只有这一份，契约那一侧原样
 * re-export，导入路径不变。
 */

export const MARKET_ANALYSIS_CONTEXT_CAVEATS = Object.freeze({
  maxItemsTruncated: 'max-items-truncated',
  sourceHealthUnavailable: 'source-health-unavailable',
  queryUnavailable: 'query-unavailable',
  queryEmpty: 'query-empty',
  evidenceUnavailable: 'evidence-unavailable',
  notComparable: 'not-comparable',
  /** The news-sentiment store could not answer, so this run carries no new 舆情 facts. */
  newsSentimentUnavailable: 'news-sentiment-unavailable',
  /**
   * 舆情读到了、但这一窗口没有新增的强故事（`available` 但选中 0 条）。与 `news-sentiment-unavailable`
   * 分开：前者「拿到了、确实没有」，后者「没拿到」——混成一个，安静的市场会被读成坏掉的库。
   * **契约改动待架构师签。**
   */
  newsSentimentNoneInWindow: 'news-sentiment-none-in-window',
  /**
   * 跨资产这一域**整段没读到**（所有窗口都取不到）。读者面只说到「没读到」，技术原因进日志。
   * **待架构师签。**
   */
  crossAssetReadFailed: 'cross-asset-read-failed',
  /**
   * 只有**部分腿**没读到。码后面跟读者可读的腿名（`cross-asset-legs-missing:纳指、美元`）——
   * 读者要知道缺的是哪几条，而不是「跨资产有问题」。**待架构师签。**
   */
  crossAssetLegsMissing: 'cross-asset-legs-missing',
  /** 期权偏斜这一路读不到（指数还在时也要写进缺口：两条腿不许互相顶替）。 */
  optionSkewUnavailable: 'option-skew-unavailable',
  /** 偏斜历史还没攒满分析窗口（r48 AC-15）：结论不得据此声称历史水位 / 长期均值。 */
  optionSkewCoverageShort: 'option-skew-coverage-short',
  /** 日序列读不到（分数还在时，档位与变化就没有出处）；档内天数到了窗口边界只算「至少 N 天」。 */
  fearGreedSeriesUnavailable: 'fear-greed-series-unavailable',
  fearGreedBandStreakWindowCapped: 'fear-greed-band-streak-window-capped',
  macroCalendarUnavailable: 'macro-calendar-unavailable',
  macroCalendarEmpty: 'macro-calendar-empty',
  macroCalendarConsensusUnavailable: 'macro-calendar-consensus-unavailable',
  /** Both values exist but no displayable difference can be computed (unit form or zero denominator). */
  providerSurpriseNotComparable: 'provider-surprise-not-comparable',
  macroCalendarQueryNotWired: 'macro-calendar-query-not-wired',
  /** 这个上下文里有读者自填的数值（汇总一句；逐条来源由 `reader-entered-*` 指标名承担）。 */
  readerEnteredValue: 'reader-entered-value',
  /**
   * The Nasdaq 100 row's preferred instrument is a cash index: it prints only inside the US cash
   * session, so it cannot explain a move that happened while its market was shut.
   */
  crossAssetIndexCashSession: 'us-cash-session',
  /**
   * The same row fell back to Binance's tokenised `QQQUSDT` perpetual: a 24/7 synthetic that is not the
   * standard index, and whose price is its own market rather than the index itself.
   */
  crossAssetIndexProxy: 'tokenized-index-proxy',
  /**
   * A source whose newest reading is older than its own freshness bound answered, but not with a
   * current value: the reading is dropped from the facts and the gap is named instead.
   */
  queryStale: 'query-stale',
  /**
   * Two daily series disagreed about which trading day they describe, so the difference between them
   * describes no single day. The legs are still facts; their spread is not stated.
   */
  macroRatesMixedPeriods: 'macro-rates-mixed-observation-dates',
  /** The policy-path source is enabled but the read has no meeting or no usable odds. */
  policyPathUnavailable: 'policy-path-unavailable',
  /** The policy-path fact set hit its own fixed budget. */
  policyPathTruncated: 'policy-path-facts-truncated',
  /** The odds exist but the series does not reach back 24 hours yet, so no change is stated. */
  policyPathChange24hUnavailable: 'policy-path-24h-change-unavailable',
  /** No SEP is stored for a meeting at or before the analysis boundary. */
  policyPathSepUnavailable: 'policy-path-sep-unavailable',
  /** Neither a parsed statement nor FRED published a target range. */
  policyPathRangeUnavailable: 'policy-path-target-range-unavailable',
  /** A computed source URL was not https on an admitted host, so it was dropped. */
  policyPathSourceUrlInvalid: 'policy-path-source-url-invalid',
  /**
   * 合约拥挤度（多空比 / 成交密集带）这一路**没配** 0xRouter。这不是错误：这个安装本来就没开
   * 这项能力，所以既不算「读失败」，也不该让第 1 问因此写不下去。**架构师 2026-12-07 签。**
   */
  futuresCrowdingNotConfigured: 'futures-crowding-not-configured',
  /** 配了 0xRouter、这次读失败（限流 / 网络 / 解析），与「没配」分开记。**架构师 2026-12-07 签。** */
  futuresCrowdingUnavailable: 'futures-crowding-unavailable',
  /** 读到了、确实没有档位（安静的一天），与「读不到」分开记。**架构师 2026-12-07 签。** */
  futuresCrowdingEmpty: 'futures-crowding-empty',
  /**
   * 最密成交带在、但这个资产的现价不在载荷里（老载荷或那一格没有收盘价），所以「现价在哪一侧、
   * 差多少」判不了；其余三个数照出。这是兼容缺口，不是数据坏了。
   */
  futuresCrowdingPositionUnknown: 'futures-crowding-position-unknown',
  /** X4（2026-12-24）：premiumIndex / 预估费率 / 基差这一路读不到、确实没有、或源时间过期。 */
  derivativesPremiumIndexUnavailable: 'derivatives-premium-index-unavailable',
  derivativesPremiumIndexEmpty: 'derivatives-premium-index-empty',
  derivativesPremiumIndexStale: 'derivatives-premium-index-stale',
  /** X4：清算快照（估算）读不到 / 没有 / 过期 / 缺 B1a 标记价（距离不写）。 */
  derivativesLiquidationBandsUnavailable: 'derivatives-liquidation-bands-unavailable',
  derivativesLiquidationBandsEmpty: 'derivatives-liquidation-bands-empty',
  derivativesLiquidationBandsStale: 'derivatives-liquidation-bands-stale',
  derivativesLiquidationBandsEstimated: 'derivatives-liquidation-bands-estimated',
  derivativesLiquidationBandsMarkPriceUnavailable: 'derivatives-liquidation-bands-mark-price-unavailable',
  /** X4：分位读不到，或各 metric 样本不足（不写分位、闸门不响）。 */
  derivativesPercentilesUnavailable: 'derivatives-percentiles-unavailable',
  derivativesPercentileOiInsufficientSamples: 'derivatives-percentile-oi-insufficient-samples',
  derivativesPercentileFundingInsufficientSamples: 'derivatives-percentile-funding-insufficient-samples',
  derivativesPercentileRatioInsufficientSamples: 'derivatives-percentile-ratio-insufficient-samples'
} as const)
