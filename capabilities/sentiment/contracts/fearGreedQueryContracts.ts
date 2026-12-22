/**
 * 恐惧与贪婪指数读口的形状与口径（从产品 `contracts/intelligenceQueryContracts.ts` 迁入）。
 *
 * 一条指数读数、五档边界与档位色在同一张表里；读口、卡片、触发规则与分析快照都读这一份。
 * 产品侧 `contracts/intelligenceQueryContracts.ts` 保留转发壳到 C8，消费者这一轮一行不改。
 */
export type FearGreedSnapshotQueryInput = {
  asOf: string
}

export type FearGreedSnapshotBucket = 'extreme-fear' | 'fear' | 'neutral' | 'greed' | 'extreme-greed'

export type FearGreedSnapshotResult =
  | { state: 'available'; asOf: string; score: number; bucket: FearGreedSnapshotBucket; observedAt: string }
  | { state: 'empty'; asOf: string }
  | { state: 'unavailable'; failureCode: 'fear-greed-query-unavailable' }

export const fearGreedSnapshotPolicy = {
  sourceId: 'alternative-fear-greed',
  metricKey: 'FEAR_GREED_INDEX',
  score: { minimum: 0, maximum: 100, integer: true },
  /**
   * The band a score falls in, with the tone that band prints in.
   *
   * One row per band: the range, its key and its colour. Giving the colour a table of its own is how a
   * threshold moves in one and not the other, and a reader sees 恐惧 painted green.
   */
  buckets: [
    { maximum: 24, key: 'extreme-fear', tone: 'down' },
    { maximum: 49, key: 'fear', tone: 'down' },
    { maximum: 50, key: 'neutral', tone: 'flat' },
    { maximum: 74, key: 'greed', tone: 'up' },
    { maximum: 100, key: 'extreme-greed', tone: 'up' }
  ] as const,
  unavailableFailureCode: 'fear-greed-query-unavailable',
  canonicalUtcMillisPattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
} as const

export function isCanonicalFearGreedSnapshotTime(value: unknown): value is string {
  if (typeof value !== 'string' || !fearGreedSnapshotPolicy.canonicalUtcMillisPattern.test(value)) return false
  try {
    return new Date(value).toISOString() === value
  } catch {
    return false
  }
}

export function isFearGreedSnapshotScore(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) &&
    value >= fearGreedSnapshotPolicy.score.minimum && value <= fearGreedSnapshotPolicy.score.maximum
}

export function resolveFearGreedSnapshotBucket(value: unknown): FearGreedSnapshotBucket | undefined {
  if (!isFearGreedSnapshotScore(value)) return undefined
  return fearGreedSnapshotPolicy.buckets.find((bucket) => value <= bucket.maximum)?.key
}

/**
 * The tone a band prints in, read from the same row that answers which band it is.
 *
 * These hexes are the move colours, but here they colour a *judgement*, not a direction: 恐惧 red is not
 * "falling". The two meanings share a palette deliberately — one red, not a fifth — which is why the note
 * lives here and beside the CSS rule.
 */
export function fearGreedBucketTone(value: unknown): 'up' | 'down' | 'flat' | undefined {
  if (!isFearGreedSnapshotScore(value)) return undefined
  return fearGreedSnapshotPolicy.buckets.find((bucket) => value <= bucket.maximum)?.tone
}

export type FearGreedSeriesPoint = {
  day: string
  observedAt: string
  score: number
  bucket: FearGreedSnapshotBucket
}

export type FearGreedCardSection =
  | {
      state: 'available'
      score: number
      bucket: FearGreedSnapshotBucket
      /** Instant of the release that owns the latest day. Never rendered; only judged for staleness. */
      observedAt: string
      /** The source's day label. This is what the card prints. */
      latestDay: string
      /** Whole days between the reader's today and `latestDay`, already clamped at 0 by the server. */
      daysAgo: number
      stale: boolean
      seriesStart: string
      /** Newest first, one point per source day. */
      points: readonly FearGreedSeriesPoint[]
      percentile?: { value: number; basisDays: number; from: string; to: string }
    }
  | { state: 'empty' }
  | { state: 'unavailable'; failureCode: 'fear-greed-query-unavailable' }
