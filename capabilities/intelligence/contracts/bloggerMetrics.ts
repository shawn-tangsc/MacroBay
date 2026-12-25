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

export type BloggerGrowthChannel = 'phone' | 'we-media'
export type BloggerGrowthAgeBand = '0-30m' | '30-60m' | '1-2h' | '2-4h' | '4-6h'

export type BloggerGrowthThresholdBand = Readonly<{
  ageBand: BloggerGrowthAgeBand
  minMs: number
  maxExclusiveMs?: number
  maxInclusiveMs?: number
  'we-media': number
  phone: number
}>

/**
 * 高增速提醒的按发布年龄分档阈值（初值、可校准、唯一一处常量、不上屏/不加设置项）。
 * 只决定是否发提醒，绝不当内容筛选/排序/展示/价值/lead/候选门槛。
 */
export const bloggerGrowthThresholds = Object.freeze({
  bands: Object.freeze([
    Object.freeze({ ageBand: '0-30m' as const, minMs: 0, maxExclusiveMs: 30 * 60_000, 'we-media': 800, phone: 1_500 }),
    Object.freeze({ ageBand: '30-60m' as const, minMs: 30 * 60_000, maxExclusiveMs: 60 * 60_000, 'we-media': 2_000, phone: 4_000 }),
    Object.freeze({ ageBand: '1-2h' as const, minMs: 60 * 60_000, maxExclusiveMs: 120 * 60_000, 'we-media': 3_000, phone: 5_000 }),
    Object.freeze({ ageBand: '2-4h' as const, minMs: 120 * 60_000, maxExclusiveMs: 240 * 60_000, 'we-media': 2_000, phone: 3_500 }),
    Object.freeze({ ageBand: '4-6h' as const, minMs: 240 * 60_000, maxInclusiveMs: 360 * 60_000, 'we-media': 1_000, phone: 2_000 })
  ]) as readonly BloggerGrowthThresholdBand[],
  maxPostAgeMs: 6 * 60 * 60 * 1000,
  pushWindows: Object.freeze({
    firstHourMs: 10 * 60 * 1000,
    oneToTwoHoursMs: 30 * 60 * 1000,
    twoToSixHoursMs: 60 * 60 * 1000
  }),
  maxT1AgeMs: 25 * 60 * 1000,
  maxBaselineSlackMs: 10 * 60 * 1000,
  maxAttempts: 3,
  jobIntervalMs: 5 * 60 * 1000,
  /** 通知摘要上限：按通知语言各自计 Unicode 码点（产品 16e0bb0 终审）。 */
  excerptMaxCharsByLanguage: Object.freeze({
    'zh-CN': 60,
    'en-US': 120
  }),
  /** we-media 读口现算的可选摘要上限（同一取法）。 */
  weMediaExcerptMaxChars: 80
})

/** 判定时年龄 → 所属档（[0,30m)/[30m,60m)/[60m,120m)/[120m,240m)/[240m,360m]，6h 整点仍判）。 */
export function bloggerGrowthBandOf(ageMs: number): BloggerGrowthThresholdBand | undefined {
  if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > bloggerGrowthThresholds.maxPostAgeMs) return undefined
  return bloggerGrowthThresholds.bands.find((band) =>
    ageMs >= band.minMs
    && (band.maxExclusiveMs !== undefined ? ageMs < band.maxExclusiveMs : ageMs <= (band.maxInclusiveMs ?? Infinity)))
}

export type BloggerPushSpeedResult =
  | Readonly<{
    state: 'available'
    speedPerHour: number
    rawPerHour: number
    windowMs: number
    elapsedMs: number
    t0ObservedAt: string
    t1ObservedAt: string
    fromViews: number
    toViews: number
  }>
  | Readonly<{ state: 'not-eligible' | 'outside-6h' | 'insufficient' | 'gap' | 'decrease' }>

/**
 * 推送专用短窗口速度（与展示 `computeBloggerGrowth` 完全分开、不复用窗口）：
 * 年龄 <1h → 10m；1–2h → 30m；2–6h → 60m；T1 距判定 >25m 或基线缺口 >10m → gap；
 * 至少两个有效 views 样本，V1<V0 → decrease；不插值、不外推、不补 0。
 */
export function computeBloggerPushSpeed(input: Readonly<{
  publishedAt: string
  asOf: string
  samples: readonly BloggerMetricSample[]
}>): BloggerPushSpeedResult {
  const postedMs = Date.parse(input.publishedAt)
  const asOfMs = Date.parse(input.asOf)
  if (!Number.isFinite(postedMs) || !Number.isFinite(asOfMs) || asOfMs - postedMs < 0) {
    return { state: 'not-eligible' }
  }
  const ageMs = asOfMs - postedMs
  if (ageMs > bloggerGrowthThresholds.maxPostAgeMs) return { state: 'outside-6h' }
  const { firstHourMs, oneToTwoHoursMs, twoToSixHoursMs } = bloggerGrowthThresholds.pushWindows
  const windowMs = ageMs < 60 * 60_000 ? firstHourMs : ageMs < 2 * 60 * 60_000 ? oneToTwoHoursMs : twoToSixHoursMs
  const valid = input.samples
    .map((sample) => ({ sample, ms: Date.parse(sample.observedAt) }))
    .filter(({ sample, ms }) =>
      Number.isFinite(ms)
      && ms >= postedMs
      && ms <= postedMs + bloggerGrowthThresholds.maxPostAgeMs
      && ms <= asOfMs
      && sample.counts.views !== undefined)
    .sort((left, right) => left.ms - right.ms)
  if (valid.length < 2) return { state: 'insufficient' }
  const t1 = valid[valid.length - 1]!
  if (asOfMs - t1.ms > bloggerGrowthThresholds.maxT1AgeMs) return { state: 'gap' }
  const baselineBoundaryMs = t1.ms - windowMs
  const t0 = [...valid].reverse().find(({ ms }) => ms <= baselineBoundaryMs)
  if (t0 === undefined || baselineBoundaryMs - t0.ms > bloggerGrowthThresholds.maxBaselineSlackMs) {
    return { state: 'gap' }
  }
  const fromViews = t0.sample.counts.views!
  const toViews = t1.sample.counts.views!
  if (toViews < fromViews) return { state: 'decrease' }
  const elapsedMs = t1.ms - t0.ms
  const rawPerHour = (toViews - fromViews) / (elapsedMs / 3_600_000)
  return {
    state: 'available',
    speedPerHour: Math.round(rawPerHour),
    rawPerHour,
    windowMs,
    elapsedMs,
    t0ObservedAt: t0.sample.observedAt,
    t1ObservedAt: t1.sample.observedAt,
    fromViews,
    toViews
  }
}

export type BloggerGrowthAlert = Readonly<{
  postKey: string
  postId: string
  handle: string
  url: string
  postedAt: string
  speedPerHour: number
  ageBand: BloggerGrowthAgeBand
  thresholdPerHour: number
  t0ObservedAt: string
  t1ObservedAt: string
  triggeredAt: string
  /** 读口现从当前 raw 正文算的摘要；raw 不在/正文不可读/空时省略。 */
  excerpt?: string
}>

export type BloggerGrowthAlertsQuery = Readonly<{
  channel: BloggerGrowthChannel
  since?: string
}>

export type BloggerGrowthAlertsResult =
  | Readonly<{ state: 'available'; alerts: readonly BloggerGrowthAlert[]; asOf: string }>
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
