import { longShortRatioPolicy } from '../../../contracts/longShortRatio'
import { positioningPolicy } from '../../../contracts/openInterestPositioning'

/**
 * 驾驶舱读口的派生逻辑（2026-12-08，技术文档第二版 `8c6d49d`）。
 *
 * 这一份文件只做「把库/远端给的数**变成界面要的段状态**」，不碰 React、不碰 IPC：
 * - **分段新鲜度**一处定义（现价费率 5 分钟、1 小时级 2 小时、足迹清算痛点 4 小时、鲸鱼 8 小时）；
 *   界面不许再拿 `now − asOf` 自己算一遍，否则新鲜度就有第二份。
 * - **覆盖小时数**只数完整整点桶：半桶冒充整桶会让「24 小时」变成假话。
 * - **鲸鱼中位价偏离 >20%** 在这层判 `unavailable`：放到界面判，就会有人先画了金额再补一句“样本错位”。
 * - **asset 不符一律丢弃**：切资产时上一个响应还在路上，正是这样画错页的。
 */
export const cockpitFreshnessMs = Object.freeze({
  /** 现价与费率：读一次就要新。 */
  price: 5 * 60 * 1_000,
  /** 1 小时级读数（净头寸 / CVD / 主动买卖 / 爆仓额 / 多空比）。 */
  hourly: 2 * 60 * 60 * 1_000,
  /** 足迹 / 清算带 / 最大痛点。 */
  snapshot: 4 * 60 * 60 * 1_000,
  /** 鲸鱼快照（4 小时采集一轮，允许 8 小时）。 */
  whale: 8 * 60 * 60 * 1_000
})

export type SegmentState<T> =
  | Readonly<{ state: 'ready'; value: T; asOf: string; stale: boolean }>
  | Readonly<{ state: 'empty'; asOf: string; stale: boolean }>
  | Readonly<{ state: 'unavailable'; asOf: string; stale: boolean; failureCode: string }>
  | Readonly<{ state: 'hidden' }>

export const cockpitFailureCodes = Object.freeze({
  assetMismatch: 'asset-mismatch',
  whalePriceMismatch: 'whale-price-mismatch',
  rateLimited: 'oxrouter-429',
  unavailable: 'unavailable'
})

/** 这一段的时刻比 `asOf` 落后多少算过期：分段判，不是统一 2 小时。 */
export function isSegmentStale(asOf: string, segmentAsOf: string, limitMs: number): boolean {
  const now = Date.parse(asOf)
  const then = Date.parse(segmentAsOf)
  if (!Number.isFinite(now) || !Number.isFinite(then)) return true
  return now - then > limitMs
}

/** 只数**完整**整点桶：末尾那个未收盘桶不算，`end` 若不在整点也不往里折。 */
export function completeHourlyBuckets(input: Readonly<{
  asOf: string
  buckets: readonly Readonly<{ bucketMs: number }>[]
  barMs?: number
}>): number {
  const barMs = input.barMs ?? 60 * 60 * 1_000
  const asOfMs = Date.parse(input.asOf)
  if (!Number.isFinite(asOfMs)) return 0
  const lastComplete = Math.floor(asOfMs / barMs) * barMs - barMs
  return input.buckets.filter((bucket) => bucket.bucketMs <= lastComplete && bucket.bucketMs % barMs === 0).length
}

/** 中位价：偶数个取中间两个的均值。空数组返回 undefined（调用点判 `empty`）。 */
export function medianPrice(prices: readonly number[]): number | undefined {
  const usable = prices.filter((price) => Number.isFinite(price) && price > 0).sort((left, right) => left - right)
  if (usable.length === 0) return undefined
  const middle = Math.floor(usable.length / 2)
  return usable.length % 2 === 1 ? usable[middle]! : (usable[middle - 1]! + usable[middle]!) / 2
}

/** 偏离现价超过这个比例就判这段不可用：样本错位时金额再好看也不能画。 */
export const WHALE_PRICE_MISMATCH_RATIO = 0.2

export function whalePriceMismatch(medianEntryPrice: number | undefined, markPrice: number | undefined): boolean {
  if (medianEntryPrice === undefined || markPrice === undefined) return false
  if (!(markPrice > 0)) return false
  return Math.abs(medianEntryPrice - markPrice) / markPrice > WHALE_PRICE_MISMATCH_RATIO
}

/** 三处同源的那条：距清算带近侧边 %（分母现价、分子「现价 − 近侧边」、带符号）。 */
export function liquidationBandDistancePct(input: Readonly<{
  markPrice: number
  nearEdgePrice: number
}>): number | undefined {
  if (!(input.markPrice > 0) || !Number.isFinite(input.nearEdgePrice)) return undefined
  return ((input.markPrice - input.nearEdgePrice) / input.markPrice) * 100
}

/** 费率分档：数字来自 `positioningPolicy`，这里只把「在不在中性区」翻成布尔。 */
export function isFundingNeutral(fundingRatePercent8h: number | undefined): boolean | undefined {
  if (fundingRatePercent8h === undefined || !Number.isFinite(fundingRatePercent8h)) return undefined
  return Math.abs(fundingRatePercent8h) <= positioningPolicy.fundingNeutralBandPct
}

/** 多空比三条必须来自**同一个桶**：不同桶并排就是比两个不同时刻的数。 */
export function sameBucketRatios(points: Readonly<Record<'topPositions' | 'topAccounts' | 'allAccounts',
  readonly Readonly<{ observedAt: string; ratio: number }>[]>>): Readonly<{
  bucketAt: string
  topPositions: number
  topAccounts: number
  allAccounts: number
}> | undefined {
  const latest = longShortRatioPolicy.series.map((series) => points[series].at(-1))
  if (latest.some((point) => point === undefined)) return undefined
  const [topPositions, topAccounts, allAccounts] = latest as readonly { observedAt: string; ratio: number }[]
  if (topPositions!.observedAt !== topAccounts!.observedAt || topAccounts!.observedAt !== allAccounts!.observedAt) return undefined
  return {
    bucketAt: topPositions!.observedAt,
    topPositions: topPositions!.ratio, topAccounts: topAccounts!.ratio, allAccounts: allAccounts!.ratio
  }
}
