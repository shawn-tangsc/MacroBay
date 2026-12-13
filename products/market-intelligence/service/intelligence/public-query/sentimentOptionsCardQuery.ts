import {
  fearGreedSnapshotPolicy,
  isCanonicalFearGreedSnapshotTime,
  type FearGreedCardSection,
  type OptionSkewCardSection,
  type OptionSkewSeriesPoint,
  type SentimentOptionsCardQueryInput,
  type SentimentOptionsCardResult,
  type VixCardSection,
  type VixSeriesPoint
} from '../../../contracts/intelligenceQueryContracts'
import type { BtcWindowReturn } from '../../../contracts/intelligenceSentimentOptionsContracts'
import { volatilityWindowOf } from '../../../contracts/sentimentVolatilityWindow'
import { marketPulsePolicy } from '../../../contracts/marketPulse'
import type { IntelligencePipeline } from '../application/intelligencePipeline'
import { getIntelligenceSourceDefinition } from '../application/sourceCatalog'
import { readFearGreedDailyPoints } from './fearGreedDailyPoints'
import { readBtcWindowReturn } from '../volatility/btcCloseReading'
import {
  calendarDaysBetween,
  computeFearGreedPercentile,
  computeOptionSkewDirection,
  isValidTimeZone,
  localDayLabel,
  sentimentOptionsCardPolicy,
  utcDayLabel
} from './sentimentOptionsCardPolicy'

/** One stored option-skew day. Supplied by the product's own store; absent before the source is live. */
export type OptionSkewStoredPoint = {
  day: string
  observedAt: string
  riskReversal: number
  putIv25: number
  callIv25: number
  expiries: readonly [string, string]
  tenorDays: 30
}

export type OptionSkewStoreRead = {
  points: readonly OptionSkewStoredPoint[]
  /** Why the latest collection attempt failed, if it did. Decides "unreadable", not "empty". */
  lastFailureCause?: 'connection-unavailable' | 'upstream-http-error'
}

export type SentimentOptionsCardQueryDependencies = {
  pipeline: Pick<IntelligencePipeline, 'listItems' | 'listMetricEvents'>
  /** Absent until the option-skew store exists: the card then reads "not connected", not "empty". */
  readOptionSkew?: () => OptionSkewStoreRead
  /** Defaults to the product catalog. Injectable so tests can exercise the live path. */
  readSkewReadiness?: () => string | undefined
  /**
   * VIX 的日频读数（宏观市场存储的 `recent('vix', n)`，新的在前）。缺席＝还没接上，
   * 卡片读成 `unavailable`，不是「没有数据」。
   */
  readVixRecent?: () => readonly Readonly<{ atMs: number; value: number }>[]
  /** 某一天的 BTC 收盘（卡片只读；不进分析快照）。缺席＝还没接上。 */
  readBtcDayClose?: (day: string) => Readonly<{ value: number; observedAt: string }> | undefined
}

export function querySentimentOptionsCard(
  input: SentimentOptionsCardQueryInput & SentimentOptionsCardQueryDependencies
): SentimentOptionsCardResult {
  const base = { asOf: input.asOf, windowDays: input.windowDays, timeZone: input.timeZone }
  if (!isCanonicalFearGreedSnapshotTime(input.asOf) || !isValidTimeZone(input.timeZone) ||
    !(sentimentOptionsCardPolicy.windowDays as readonly number[]).includes(input.windowDays)) {
    return {
      ...base,
      fearGreed: { state: 'unavailable', failureCode: 'fear-greed-query-unavailable' },
      optionSkew: { state: 'unavailable', failureCode: 'option-skew-query-unavailable' },
      vix: { state: 'unavailable', failureCode: 'vix-query-unavailable' },
      price: { state: 'unavailable', failureCode: 'btc-price-query-unavailable' }
    }
  }

  const fearGreed = fearGreedSection(input)
  const vix = vixSection(input)
  return {
    ...base,
    fearGreed,
    optionSkew: optionSkewSection(input),
    vix,
    price: priceSection(input, fearGreed, vix)
  }
}

/**
 * 卡底那句的窗口：与图例同一段——首日＝窗口里恐惧贪婪与 VIX 都有值的最早一天，
 * 末日＝两条线都有的最后一天（= 图例的「截至」）。两个时点都取自这一段，不拿今天的最新价顶替；
 * 恐惧贪婪比 VIX 多出的那几天不算进价格区间，否则「同期」这句就是假的。
 */
function priceSection(
  input: SentimentOptionsCardQueryInput & SentimentOptionsCardQueryDependencies,
  fearGreed: FearGreedCardSection,
  vix: VixCardSection
): BtcWindowReturn {
  if (input.readBtcDayClose === undefined) return { state: 'unavailable', failureCode: 'btc-price-query-unavailable' }
  if (fearGreed.state !== 'available' || vix.state !== 'available') return { state: 'empty' }
  /* 只把**能当基点**的点交进去（正数）：叠线那边分不出「0 当基点」，它会把基点往后挪，
     这里若照收 0 就会得到另一个首日——同一个窗口两套算法正是这一条要防的事。 */
  const window = volatilityWindowOf(
    fearGreed.points.filter(point => Number.isFinite(point.score) && point.score > 0).map(point => point.day),
    vix.readings.filter(point => Number.isFinite(point.value) && point.value > 0).map(point => point.day)
  )
  if (window === undefined) return { state: 'empty' }
  return readBtcWindowReturn({ fromDay: window.baseDay, toDay: window.endDay, readDayClose: input.readBtcDayClose })
}

/**
 * VIX 那一段：只读，把宏观库的「最近 N 行」裁到本卡窗口里。
 *
 * 三条边界：
 * - 读不到（没接上 / 读库抛错）→ `unavailable`；窗口内一行都没有 → `empty`。两态不合并。
 * - 一天一个点：同一天出现多行时只留第一行（`recent` 已是新的在前），不取平均、不插值。
 * - 周末与假日没有行就是没有：不补前一日，`latestDay` 取真实观测日。
 */
function vixSection(input: SentimentOptionsCardQueryInput & SentimentOptionsCardQueryDependencies): VixCardSection {
  if (input.readVixRecent === undefined) return { state: 'unavailable', failureCode: 'vix-query-unavailable' }
  let rows: readonly Readonly<{ atMs: number; value: number }>[]
  try {
    rows = input.readVixRecent()
  } catch {
    return { state: 'unavailable', failureCode: 'vix-query-unavailable' }
  }
  const lowerBound = windowStartDay(input.asOf, input.windowDays)
  const upperBound = utcDayLabel(input.asOf)
  const seen = new Set<string>()
  const readings: VixSeriesPoint[] = []
  for (const row of rows) {
    if (!Number.isFinite(row.atMs) || !Number.isFinite(row.value)) continue
    const day = utcDayLabel(new Date(row.atMs).toISOString())
    if (day < lowerBound || day > upperBound || seen.has(day)) continue
    seen.add(day)
    readings.push({ day, value: row.value })
  }
  if (readings.length === 0) return { state: 'empty' }
  readings.sort((left, right) => (left.day < right.day ? 1 : left.day > right.day ? -1 : 0))
  return { state: 'available', unit: 'index', latestDay: readings[0]!.day, readings }
}

function fearGreedSection(input: SentimentOptionsCardQueryInput & SentimentOptionsCardQueryDependencies): FearGreedCardSection {
  // The series tolerates a corrupt day (skips and counts it); the snapshot stays strict.
  const read = readFearGreedDailyPoints({ pipeline: input.pipeline, asOf: input.asOf, tolerateBadEntries: true })
  if (read.state === 'unavailable') return { state: 'unavailable', failureCode: fearGreedSnapshotPolicy.unavailableFailureCode }
  if (read.state === 'empty') return { state: 'empty' }

  const latest = read.days[0]
  if (!latest) return { state: 'empty' }
  const daysAgo = Math.max(0, calendarDaysBetween(latest.day, localDayLabel(input.asOf, input.timeZone)))
  const stale = Date.parse(input.asOf) - Date.parse(latest.observedAt) > marketPulsePolicy.fearGreedStaleAfterMs
  const points = read.days
    .filter((point) => point.day >= windowStartDay(input.asOf, input.windowDays) && point.day <= utcDayLabel(input.asOf))
    .map((point) => ({ day: point.day, observedAt: point.observedAt, score: point.score, bucket: point.bucket }))
  const percentile = computeFearGreedPercentile({ points: read.days.map((point) => ({ day: point.day, score: point.score })), asOf: input.asOf })

  return {
    state: 'available',
    score: latest.score,
    bucket: latest.bucket,
    observedAt: latest.observedAt,
    latestDay: latest.day,
    daysAgo,
    stale,
    seriesStart: read.days[read.days.length - 1]!.day,
    points,
    ...(percentile === undefined ? {} : { percentile })
  }
}

function optionSkewSection(input: SentimentOptionsCardQueryInput & SentimentOptionsCardQueryDependencies): OptionSkewCardSection {
  // "Not connected" is decided here, from the registered source's readiness — never in the
  // renderer and never by inferring from a cell switch. A planned/pending source has no store to read.
  const readiness = (input.readSkewReadiness ?? (() => getIntelligenceSourceDefinition(SKEW_SOURCE_ID)?.readiness))()
  if (readiness === 'planned' || readiness === 'pending') return { state: 'not-connected' }

  if (!input.readOptionSkew) {
    return { state: 'unavailable', failureCode: 'option-skew-collect-unavailable', cause: 'connection-unavailable' }
  }

  let stored: OptionSkewStoreRead
  try {
    stored = input.readOptionSkew()
  } catch {
    // A store that cannot be read is "could not read", never "nothing yet": the fear-greed half
    // still answers, only this leg degrades.
    return { state: 'unavailable', failureCode: 'option-skew-query-unavailable' }
  }
  const points = stored.points
  if (points.length > 0 && !points.every(isReadablePoint)) return { state: 'unavailable', failureCode: 'option-skew-query-unavailable' }
  if (points.length === 0) {
    // No history and the latest attempt failed is "unreadable", never "nothing yet" (the reader
    // cannot tell "no data" from "could not fetch" once the reason is dropped).
    return stored.lastFailureCause
      ? { state: 'unavailable', failureCode: 'option-skew-collect-unavailable', cause: stored.lastFailureCause }
      : { state: 'empty' }
  }

  const sorted = [...points].sort((left, right) => (right.day > left.day ? 1 : right.day < left.day ? -1 : 0))
  const latest = sorted[0]!
  const daysAgo = Math.max(0, calendarDaysBetween(latest.day, localDayLabel(input.asOf, input.timeZone)))
  const inWindow = sorted.filter((point) => point.day >= windowStartDay(input.asOf, input.windowDays) && point.day <= utcDayLabel(input.asOf))

  return {
    state: 'available',
    latest: {
      riskReversal: latest.riskReversal,
      observedAt: latest.observedAt,
      tenorDays: latest.tenorDays,
      putIv25: latest.putIv25,
      callIv25: latest.callIv25,
      expiries: latest.expiries
    },
    // Direction reads the whole series, never the chart window: switching 30/90 must not change it.
    direction: computeOptionSkewDirection({
      points: sorted.map((point) => ({ day: point.day, riskReversal: point.riskReversal })),
      daysAgo
    }),
    observedAt: latest.observedAt,
    latestDay: latest.day,
    daysAgo,
    stale: daysAgo > sentimentOptionsCardPolicy.direction.staleAfterDays,
    seriesStart: sorted[sorted.length - 1]!.day,
    points: inWindow.map((point): OptionSkewSeriesPoint => ({ day: point.day, observedAt: point.observedAt, riskReversal: point.riskReversal }))
  }
}

const SKEW_SOURCE_ID = 'deribit-options'

/** First day of the chart window: `windowDays` calendar days ending on the as-of UTC day. */
function windowStartDay(asOf: string, windowDays: number): string {
  const end = Date.parse(`${utcDayLabel(asOf)}T00:00:00.000Z`)
  return new Date(end - (windowDays - 1) * 86_400_000).toISOString().slice(0, 10)
}

function isReadablePoint(point: unknown): point is OptionSkewStoredPoint {
  if (!point || typeof point !== 'object') return false
  const record = point as Record<string, unknown>
  return typeof record.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(record.day) &&
    isCanonicalFearGreedSnapshotTime(record.observedAt) &&
    typeof record.riskReversal === 'number' && Number.isFinite(record.riskReversal) &&
    typeof record.putIv25 === 'number' && Number.isFinite(record.putIv25) &&
    typeof record.callIv25 === 'number' && Number.isFinite(record.callIv25) &&
    record.tenorDays === 30 &&
    Array.isArray(record.expiries) && record.expiries.length === 2 && record.expiries.every((entry) => typeof entry === 'string')
}