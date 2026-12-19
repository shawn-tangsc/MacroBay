/**
 * 分析模型词表的公共形状、必需 id 清单与合并机制。
 *
 * 中文词表本身按数据系列归各能力（公开入口导出片段），由产品装配合并；这里不持有任何
 * 领域词、不 import 能力包。
 */
export type MarketAnalysisReadableKind =
  | 'domain'
  | 'metric'
  | 'subject'
  | 'eventName'
  | 'lifecycleState'
  | 'positioningState'
  | 'fearGreedBand'
  | 'comparability'
  | 'caveat'
  | 'term'

export type MarketAnalysisReadableLocale = 'zh-CN' | 'en-US'
export type MarketAnalysisReadableNames = Readonly<Record<MarketAnalysisReadableKind, Readonly<Record<string, string>>>>
export type MarketAnalysisVocabularyFragment = Readonly<
  Partial<Record<MarketAnalysisReadableKind, Readonly<Record<string, string>>>>
>

export const MARKET_ANALYSIS_READABLE_KINDS = Object.freeze([
  'domain', 'metric', 'subject', 'eventName', 'lifecycleState',
  'positioningState', 'fearGreedBand', 'comparability', 'caveat', 'term'
] as const) satisfies readonly MarketAnalysisReadableKind[]

const emptyVocabulary: MarketAnalysisReadableNames = Object.freeze({
  domain: Object.freeze({}),
  metric: Object.freeze({}),
  subject: Object.freeze({}),
  eventName: Object.freeze({}),
  lifecycleState: Object.freeze({}),
  positioningState: Object.freeze({}),
  fearGreedBand: Object.freeze({}),
  comparability: Object.freeze({}),
  caveat: Object.freeze({}),
  term: Object.freeze({})
})

/** 按 kind 深度合并各能力公开词表片段；冲突时后传入者生效（装配顺序由调用方定）。 */
export function mergeAnalysisModelVocabulary(
  ...fragments: readonly MarketAnalysisVocabularyFragment[]
): MarketAnalysisReadableNames {
  const merged: Record<MarketAnalysisReadableKind, Record<string, string>> = {
    domain: {}, metric: {}, subject: {}, eventName: {}, lifecycleState: {},
    positioningState: {}, fearGreedBand: {}, comparability: {}, caveat: {}, term: {}
  }
  for (const fragment of fragments) {
    for (const kind of MARKET_ANALYSIS_READABLE_KINDS) {
      const entries = fragment[kind]
      if (entries !== undefined) Object.assign(merged[kind], entries)
    }
  }
  return Object.freeze({
    domain: Object.freeze(merged.domain),
    metric: Object.freeze(merged.metric),
    subject: Object.freeze(merged.subject),
    eventName: Object.freeze(merged.eventName),
    lifecycleState: Object.freeze(merged.lifecycleState),
    positioningState: Object.freeze(merged.positioningState),
    fearGreedBand: Object.freeze(merged.fearGreedBand),
    comparability: Object.freeze(merged.comparability),
    caveat: Object.freeze(merged.caveat),
    term: Object.freeze(merged.term)
  })
}

export const emptyAnalysisModelVocabulary: MarketAnalysisReadableNames = emptyVocabulary

/** 一条事实的值 → 读者可读词；没有对应的词就 `undefined`（调用方按原值渲染，不编）。 */
export const analysisFactValueGroupByMetric: Readonly<Record<string, MarketAnalysisReadableKind>> = Object.freeze({
  'fear-greed-band': 'fearGreedBand',
  'fear-greed-previous-band': 'fearGreedBand',
  'positioning-state': 'positioningState',
  'lifecycle-state': 'lifecycleState'
})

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
    'event-name', 'lifecycle-state', 'scheduled-date', 'scheduled-at', 'official-release-date',
    'actual', 'previous', 'consensus', 'surprise', 'importance',
    'reader-entered-actual', 'reader-entered-consensus', 'reader-entered-surprise',
    'current-usd', 'change-1d-usd', 'change-7d-usd', 'change-30d-usd',
    'etf-net-flow-usd', 'etf-net-flow-3d-usd', 'etf-net-flow-5d-usd', 'etf-net-flow-20d-usd',
    'funding-rate-percent', 'open-interest-notional-usd', 'open-interest-change-24h-pct', 'positioning-state', 'fear-greed-index',
    'fear-greed-band', 'fear-greed-previous-band', 'fear-greed-change-points', 'fear-greed-band-streak-days',
    'fear-greed-percentile', 'fear-greed-percentile-basis-days',
    'option-skew-risk-reversal-points', 'option-skew-change-5d-points', 'option-skew-coverage-days',
    'price-return-15m', 'price-return-2h', 'price-return-8h', 'price-return-24h', 'price-return-3d', 'relative-return-2h',
    'news-sentiment', 'event-excerpt',
    'dollar-index-level', 'dollar-index-return-15m', 'dollar-index-return-1h', 'dollar-index-return-4h', 'dollar-index-return-24h',
    'gold-price-usd-oz', 'us-10y-yield', 'us-10y-yield-change-1d', 'us-10y-real-yield', 'us-10y-real-yield-change-1d',
    'us-2y-yield', 'us-2y-yield-change-1d', 'us-10y-breakeven-inflation', 'us-10y-2y-term-spread',
    'policy-next-meeting-date', 'policy-implied-probability', 'policy-implied-probability-change-24h',
    'policy-target-range', 'policy-sep-median-current-year', 'policy-sep-median-path', 'policy-last-decision-vote'
  ]),
  caveat: Object.freeze([
    'max-items-truncated', 'source-health-unavailable', 'query-unavailable', 'query-empty',
    'evidence-unavailable', 'not-comparable', 'news-sentiment-unavailable', 'news-sentiment-none-in-window',
    'cross-asset-read-failed', 'cross-asset-legs-missing', 'option-skew-unavailable', 'option-skew-coverage-short',
    'fear-greed-series-unavailable', 'fear-greed-band-streak-window-capped', 'macro-calendar-unavailable',
    'macro-calendar-empty', 'macro-calendar-consensus-unavailable', 'provider-surprise-not-comparable',
    'macro-calendar-query-not-wired', 'reader-entered-value', 'us-cash-session', 'tokenized-index-proxy',
    'query-stale', 'macro-rates-mixed-observation-dates', 'policy-path-unavailable', 'policy-path-facts-truncated',
    'policy-path-24h-change-unavailable', 'policy-path-sep-unavailable', 'policy-path-target-range-unavailable',
    'policy-path-source-url-invalid', 'futures-crowding-not-configured', 'futures-crowding-unavailable',
    'futures-crowding-empty', 'futures-crowding-position-unknown'
  ]),
  domain: Object.freeze(['macro', 'capital', 'sentiment', 'funding', 'cross-asset']),
  fearGreedBand: Object.freeze(['extreme-fear', 'fear', 'neutral', 'greed', 'extreme-greed']),
  term: Object.freeze(['consensus'])
})
