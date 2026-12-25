import type { BloggerPostMetrics } from './bloggerPosts'

/**
 * 博主帖计数时间序列与展示用浏览增速（2026-12-25）。
 *
 * 展示口径只用 `computeBloggerGrowth`（45–90 分钟基线）；高增速推送的短窗口速度是另一套纯函数，
 * 不在这里复用/替代。计数缺失按缺席，不补 0；0 是真实 0。
 */
export const bloggerMetricsPolicy = Object.freeze({
  sampleRetentionMs: 14 * 24 * 3600 * 1000,
  latestRetentionMs: 14 * 24 * 3600 * 1000,
  pushLedgerRetentionMs: 30 * 24 * 3600 * 1000,
  maxPostAgeMs: 6 * 60 * 60 * 1000,
  displayBaselineMinMs: 45 * 60 * 1000,
  displayBaselineMaxMs: 90 * 60 * 1000,
  defaultSeriesWindowMs: 6 * 3600 * 1000,
  maxSeriesSamples: 60
})

export type BloggerMetricCounts = BloggerPostMetrics

export type BloggerMetricSample = Readonly<{
  observedAt: string
  source: 'media' | 'status'
  counts: BloggerMetricCounts
}>

export type BloggerMetricLatest = Readonly<{
  postKey: string
  postId: string
  handle: string
  url: string
  postedAt: string
  observedAt: string
  source: 'media' | 'status'
  counts: BloggerMetricCounts
  updatedAt: string
}>

export type BloggerGrowthState =
  | 'available'
  | 'outside-6h'
  | 'not-eligible'
  | 'no-samples'
  | 'missing-baseline'
  | 'decrease'

export type BloggerGrowthAvailable = Readonly<{
  state: 'available'
  growthPerHour: number
  rawPerHour: number
  t0ObservedAt: string
  t1ObservedAt: string
  elapsedMs: number
  fromViews: number
  toViews: number
}>

export type BloggerGrowthResult =
  | BloggerGrowthAvailable
  | Readonly<{ state: 'outside-6h' | 'not-eligible' | 'no-samples' | 'missing-baseline' | 'decrease' }>

export type BloggerPostMetricsView = Readonly<{
  postKey: string
  latest?: BloggerMetricSample
  growthState: BloggerGrowthState
  growth?: BloggerGrowthAvailable
}>

export type BloggerPostMetricsQuery = Readonly<{
  postKey?: string
  statusId?: string
  asOf?: string
  seriesWindowMs?: number
}>

export type BloggerPostMetricsQueryResult =
  | Readonly<{
    state: 'available'
    postKey: string
    publishedAt: string
    asOf: string
    latest?: BloggerMetricSample
    samples: readonly BloggerMetricSample[]
    growthState: BloggerGrowthState
    growth?: BloggerGrowthAvailable
  }>
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'unavailable'; reason: string }>

/** 计数时间序列的主键：与 push 账本、读口一致（`x-post:<statusId>`）。 */
export function bloggerMetricsPostKey(postId: string): string {
  return `x-post:${postId}`
}

/**
 * 展示用浏览增速（产品 §8.3.3，唯一实现）：
 * T1 = 最新有效 views 样本；T0 = [T1−90m, T1−45m] 内离 T1 最近的有效样本；
 * n = round((V1−V0)/实际小时数)。首样本、无基线、回落、超 6h 一律不显示。
 */
export function computeBloggerGrowth(input: Readonly<{
  publishedAt: string
  asOf: string
  samples: readonly BloggerMetricSample[]
}>): BloggerGrowthResult {
  const postedMs = Date.parse(input.publishedAt)
  const asOfMs = Date.parse(input.asOf)
  if (!Number.isFinite(postedMs) || !Number.isFinite(asOfMs) || asOfMs - postedMs < 0) {
    return { state: 'not-eligible' }
  }
  if (asOfMs - postedMs > bloggerMetricsPolicy.maxPostAgeMs) return { state: 'outside-6h' }

  const valid = input.samples
    .map((sample) => ({ sample, ms: Date.parse(sample.observedAt) }))
    .filter(({ sample, ms }) =>
      Number.isFinite(ms)
      && ms >= postedMs
      && ms <= postedMs + bloggerMetricsPolicy.maxPostAgeMs
      && ms <= asOfMs
      && sample.counts.views !== undefined)
    .sort((left, right) => left.ms - right.ms)
  if (valid.length === 0) return { state: 'no-samples' }
  const t1 = valid[valid.length - 1]!
  if (valid.length === 1) return { state: 'missing-baseline' }
  const minBaselineMs = t1.ms - bloggerMetricsPolicy.displayBaselineMaxMs
  const maxBaselineMs = t1.ms - bloggerMetricsPolicy.displayBaselineMinMs
  const t0 = [...valid].reverse().find(({ ms }) => ms >= minBaselineMs && ms <= maxBaselineMs)
  if (t0 === undefined) return { state: 'missing-baseline' }
  const fromViews = t0.sample.counts.views!
  const toViews = t1.sample.counts.views!
  if (toViews < fromViews) return { state: 'decrease' }
  const elapsedMs = t1.ms - t0.ms
  const rawPerHour = (toViews - fromViews) / (elapsedMs / 3_600_000)
  return {
    state: 'available',
    growthPerHour: Math.round(rawPerHour),
    rawPerHour,
    t0ObservedAt: t0.sample.observedAt,
    t1ObservedAt: t1.sample.observedAt,
    elapsedMs,
    fromViews,
    toViews
  }
}
