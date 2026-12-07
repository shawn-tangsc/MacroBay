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
  policyPathSourceUrlInvalid: 'policy-path-source-url-invalid'
} as const)
