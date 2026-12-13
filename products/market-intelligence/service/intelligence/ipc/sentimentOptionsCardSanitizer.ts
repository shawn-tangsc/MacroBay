import type {
  DvolCardSection,
  DvolReadingView,
  FearGreedCardSection,
  OptionSkewCardSection,
  OptionSkewDirection,
  SentimentOptionsCardQueryInput,
  SentimentOptionsCardResult,
  VixCardSection
} from '../../../contracts/intelligenceQueryContracts'
import type { BtcWindowReturn } from '../../../contracts/intelligenceSentimentOptionsContracts'
import {
  fearGreedSnapshotPolicy as snapshotPolicy,
  isCanonicalFearGreedSnapshotTime,
  isFearGreedSnapshotScore,
  resolveFearGreedSnapshotBucket
} from '../../../contracts/intelligenceQueryContracts'

/**
 * 情绪期权卡（含 VIX 段）的**响应整形**：从 IPC 返回的原始值里只认得出这些形状。
 *
 * 抽出来的理由与门禁同一条：`registerIntelligencePublicQueryIpc.ts` 已经贴着 500 行硬线，
 * 这一段是纯函数、不碰路由，搬出来后文件回到线下，行为一个字不改。
 */

const DAY_LABEL_PATTERN = /^\d{4}-\d{2}-\d{2}$/

function sentimentOptionsCardResult(value: unknown, input: SentimentOptionsCardQueryInput): SentimentOptionsCardResult {
  const fallback = sentimentOptionsCardUnavailable(input)
  if (!isExactDataRecord(value, ['asOf', 'windowDays', 'timeZone', 'fearGreed', 'optionSkew', 'vix', 'dvol', 'price'])) return fallback
  if (value.asOf !== input.asOf || value.timeZone !== input.timeZone || value.windowDays !== input.windowDays) return fallback
  const fearGreed = fearGreedSection(value.fearGreed, input)
  const optionSkew = optionSkewSection(value.optionSkew, input)
  const vix = vixSection(value.vix, input)
  const dvol = dvolSection(value.dvol)
  const price = priceSection(value.price, input)
  if (!fearGreed || !optionSkew || !vix || !dvol || !price) return fallback
  return { asOf: input.asOf, windowDays: input.windowDays, timeZone: input.timeZone, fearGreed, optionSkew, vix, dvol, price }
}

/**
 * VIX 那一段。三条合法形状各写一支：缺读数、读不到、有读数（单位固定 index，点按日去重不在这里——
 * 上行已经一天一个点）。多一个键、少一个键都判形状不对，宁可整卡回退也不猜。
 */
function vixSection(value: unknown, input: SentimentOptionsCardQueryInput): VixCardSection | undefined {
  if (isExactDataRecord(value, ['state']) && value.state === 'empty') return { state: 'empty' }
  if (isExactDataRecord(value, ['state', 'failureCode'])) {
    return value.state === 'unavailable' && value.failureCode === 'vix-query-unavailable'
      ? { state: 'unavailable', failureCode: 'vix-query-unavailable' }
      : undefined
  }
  if (!isExactDataRecord(value, ['state', 'unit', 'latestDay', 'readings'])) return undefined
  if (value.state !== 'available' || value.unit !== 'index') return undefined
  if (typeof value.latestDay !== 'string' || !DAY_LABEL_PATTERN.test(value.latestDay)) return undefined
  if (!Array.isArray(value.readings)) return undefined
  const readings: Array<{ day: string; value: number }> = []
  for (const point of value.readings) {
    if (!isExactDataRecord(point, ['day', 'value'])) return undefined
    if (typeof point.day !== 'string' || !DAY_LABEL_PATTERN.test(point.day)) return undefined
    if (typeof point.value !== 'number' || !Number.isFinite(point.value)) return undefined
    readings.push({ day: point.day, value: point.value })
  }
  if (readings.length === 0) return undefined
  return { state: 'available', unit: 'index', latestDay: value.latestDay, readings }
}

/**
 * DVOL 那一段：`not-connected` 或 `connected{BTC,ETH}`，每条读数再分 available / empty / unavailable。
 * **多一个键、少一个键都判形状不对**：那一行要么印真读数，要么印「未接 / 读不到 / 没有」，
 * 不许渲染层自己猜。
 */
function dvolSection(value: unknown): DvolCardSection | undefined {
  if (isExactDataRecord(value, ['state']) && value.state === 'not-connected') return { state: 'not-connected' }
  if (!isExactDataRecord(value, ['state', 'btc', 'eth'])) return undefined
  if (value.state !== 'connected') return undefined
  const btc = dvolReading(value.btc, 'BTC')
  const eth = dvolReading(value.eth, 'ETH')
  if (!btc || !eth) return undefined
  return { state: 'connected', btc, eth }
}

function dvolReading(value: unknown, index: 'BTC' | 'ETH'): DvolReadingView | undefined {
  if (isExactDataRecord(value, ['state']) && value.state === 'empty') return { state: 'empty' }
  if (isExactDataRecord(value, ['state', 'failureCode'])) {
    return value.state === 'unavailable' && (value.failureCode === 'dvol-query-unavailable' || value.failureCode === 'dvol-reading-invalid')
      ? { state: 'unavailable', failureCode: value.failureCode }
      : undefined
  }
  if (!isExactDataRecord(value, ['state', 'index', 'value', 'observedAt', 'day', 'unit', 'stale'])) return undefined
  if (value.state !== 'available' || value.index !== index || value.unit !== 'index') return undefined
  if (typeof value.value !== 'number' || !Number.isFinite(value.value) || value.value <= 0) return undefined
  if (typeof value.observedAt !== 'string' || !isCanonicalFearGreedSnapshotTime(value.observedAt)) return undefined
  if (typeof value.day !== 'string' || !DAY_LABEL_PATTERN.test(value.day)) return undefined
  if (value.day !== value.observedAt.slice(0, 10)) return undefined
  if (typeof value.stale !== 'boolean') return undefined
  return {
    state: 'available', index, value: value.value, observedAt: value.observedAt,
    day: value.day, unit: 'index', stale: value.stale
  }
}

/**
 * 卡底那句的 price 段：`available{from,to,pct,spanDays}` / `empty` / `unavailable`，每个键都精确核对。
 * 两个时点都必须是那个日标签的 UTC 日（`day` 与 `observedAt` 同一天），否则判形状不对。
 */
function priceSection(value: unknown, input: SentimentOptionsCardQueryInput): BtcWindowReturn | undefined {
  if (isExactDataRecord(value, ['state']) && value.state === 'empty') return { state: 'empty' }
  if (isExactDataRecord(value, ['state', 'failureCode'])) {
    return value.state === 'unavailable' && value.failureCode === 'btc-price-query-unavailable'
      ? { state: 'unavailable', failureCode: 'btc-price-query-unavailable' }
      : undefined
  }
  if (!isExactDataRecord(value, ['state', 'from', 'to', 'pct', 'spanDays'])) return undefined
  if (value.state !== 'available') return undefined
  const from = priceEnd(value.from)
  const to = priceEnd(value.to)
  if (from === undefined || to === undefined) return undefined
  if (typeof value.pct !== 'number' || !Number.isFinite(value.pct)) return undefined
  // 天数由主进程算、渲染层只读：不合法就整段判形状不对，不在渲染层猜一个。
  if (!Number.isInteger(value.spanDays) || (value.spanDays as number) < 1) return undefined
  return { state: 'available', from, to, pct: value.pct, spanDays: value.spanDays as number }
}

function priceEnd(value: unknown): { value: number; observedAt: string; day: string } | undefined {
  if (!isExactDataRecord(value, ['value', 'observedAt', 'day'])) return undefined
  if (typeof value.value !== 'number' || !Number.isFinite(value.value) || value.value <= 0) return undefined
  if (typeof value.day !== 'string' || !DAY_LABEL_PATTERN.test(value.day)) return undefined
  if (!isCanonicalFearGreedSnapshotTime(value.observedAt)) return undefined
  return { value: value.value, observedAt: value.observedAt, day: value.day }
}

function fearGreedSection(value: unknown, input: SentimentOptionsCardQueryInput): FearGreedCardSection | undefined {
  if (isExactDataRecord(value, ['state', 'failureCode'])) {
    return value.state === 'unavailable' && value.failureCode === snapshotPolicy.unavailableFailureCode
      ? { state: 'unavailable', failureCode: snapshotPolicy.unavailableFailureCode }
      : undefined
  }
  if (isExactDataRecord(value, ['state']) && value.state === 'empty') return { state: 'empty' }
  const required = ['state', 'score', 'bucket', 'observedAt', 'latestDay', 'daysAgo', 'stale', 'seriesStart', 'points']
  const withPercentile = isExactDataRecord(value, [...required, 'percentile'])
  if (!withPercentile && !isExactDataRecord(value, required)) return undefined
  if (value.state !== 'available' || !isFearGreedSnapshotScore(value.score)) return undefined
  const bucket = resolveFearGreedSnapshotBucket(value.score)
  if (!bucket || value.bucket !== bucket) return undefined
  if (!isCanonicalFearGreedSnapshotTime(value.observedAt) || value.observedAt > input.asOf) return undefined
  if (typeof value.latestDay !== 'string' || !DAY_LABEL_PATTERN.test(value.latestDay)) return undefined
  if (!Number.isSafeInteger(value.daysAgo) || (value.daysAgo as number) < 0) return undefined
  if (typeof value.stale !== 'boolean') return undefined
  if (typeof value.seriesStart !== 'string' || !DAY_LABEL_PATTERN.test(value.seriesStart)) return undefined
  if (!Array.isArray(value.points)) return undefined
  const points: Array<{ day: string; observedAt: string; score: number; bucket: typeof bucket }> = []
  for (const point of value.points) {
    if (!isExactDataRecord(point, ['day', 'observedAt', 'score', 'bucket'])) return undefined
    if (typeof point.day !== 'string' || !DAY_LABEL_PATTERN.test(point.day)) return undefined
    if (!isCanonicalFearGreedSnapshotTime(point.observedAt) || point.observedAt > input.asOf) return undefined
    if (!isFearGreedSnapshotScore(point.score)) return undefined
    const pointBucket = resolveFearGreedSnapshotBucket(point.score)
    if (!pointBucket || point.bucket !== pointBucket) return undefined
    points.push({ day: point.day, observedAt: point.observedAt, score: point.score, bucket: pointBucket })
  }
  let percentile: { value: number; basisDays: number; from: string; to: string } | undefined
  if (withPercentile) {
    const candidate = value.percentile
    if (!isExactDataRecord(candidate, ['value', 'basisDays', 'from', 'to'])) return undefined
    if (!Number.isSafeInteger(candidate.value) || (candidate.value as number) < 0 || (candidate.value as number) > 100) return undefined
    if (!Number.isSafeInteger(candidate.basisDays) || (candidate.basisDays as number) < 300) return undefined
    if (typeof candidate.from !== 'string' || !DAY_LABEL_PATTERN.test(candidate.from)) return undefined
    if (typeof candidate.to !== 'string' || !DAY_LABEL_PATTERN.test(candidate.to)) return undefined
    percentile = { value: candidate.value as number, basisDays: candidate.basisDays as number, from: candidate.from, to: candidate.to }
  }
  return {
    state: 'available', score: value.score, bucket, observedAt: value.observedAt,
    latestDay: value.latestDay, daysAgo: value.daysAgo as number, stale: value.stale,
    seriesStart: value.seriesStart, points, ...(percentile === undefined ? {} : { percentile })
  }
}

function optionSkewSection(value: unknown, input: SentimentOptionsCardQueryInput): OptionSkewCardSection | undefined {
  if (isExactDataRecord(value, ['state', 'failureCode', 'cause'])) {
    if (value.state !== 'unavailable') return undefined
    if (value.failureCode !== 'option-skew-collect-unavailable') return undefined
    if (value.cause !== 'connection-unavailable' && value.cause !== 'upstream-http-error') return undefined
    return { state: 'unavailable', failureCode: 'option-skew-collect-unavailable', cause: value.cause }
  }
  if (isExactDataRecord(value, ['state', 'failureCode'])) {
    return value.state === 'unavailable' && value.failureCode === 'option-skew-query-unavailable'
      ? { state: 'unavailable', failureCode: 'option-skew-query-unavailable' }
      : undefined
  }
  if (isExactDataRecord(value, ['state']) && value.state === 'empty') return { state: 'empty' }
  // 源还没接入（readiness planned/pending）是第三种「没有读数」，不是坏数据：漏了这一支，
  // 整卡会被判成回退两段 unavailable，读者看到的是「读取失败」。
  if (isExactDataRecord(value, ['state']) && value.state === 'not-connected') return { state: 'not-connected' }
  if (!isExactDataRecord(value, ['state', 'latest', 'direction', 'observedAt', 'latestDay', 'daysAgo', 'stale', 'seriesStart', 'points'])) return undefined
  if (value.state !== 'available') return undefined
  if (!isExactDataRecord(value.latest, ['riskReversal', 'observedAt', 'tenorDays', 'putIv25', 'callIv25', 'expiries'])) return undefined
  const latest = value.latest
  if (typeof latest.riskReversal !== 'number' || !Number.isFinite(latest.riskReversal)) return undefined
  if (typeof latest.putIv25 !== 'number' || !Number.isFinite(latest.putIv25)) return undefined
  if (typeof latest.callIv25 !== 'number' || !Number.isFinite(latest.callIv25)) return undefined
  if (latest.tenorDays !== 30) return undefined
  if (!Array.isArray(latest.expiries) || latest.expiries.length !== 2 || !latest.expiries.every((entry) => typeof entry === 'string')) return undefined
  if (!isCanonicalFearGreedSnapshotTime(latest.observedAt) || latest.observedAt > input.asOf) return undefined
  const direction = skewDirection(value.direction)
  if (!direction) return undefined
  if (!isCanonicalFearGreedSnapshotTime(value.observedAt) || value.observedAt > input.asOf) return undefined
  if (typeof value.latestDay !== 'string' || !DAY_LABEL_PATTERN.test(value.latestDay)) return undefined
  if (!Number.isSafeInteger(value.daysAgo) || (value.daysAgo as number) < 0) return undefined
  if (typeof value.stale !== 'boolean') return undefined
  if (typeof value.seriesStart !== 'string' || !DAY_LABEL_PATTERN.test(value.seriesStart)) return undefined
  if (!Array.isArray(value.points)) return undefined
  const points: Array<{ day: string; observedAt: string; riskReversal: number }> = []
  for (const point of value.points) {
    if (!isExactDataRecord(point, ['day', 'observedAt', 'riskReversal'])) return undefined
    if (typeof point.day !== 'string' || !DAY_LABEL_PATTERN.test(point.day)) return undefined
    if (!isCanonicalFearGreedSnapshotTime(point.observedAt) || point.observedAt > input.asOf) return undefined
    if (typeof point.riskReversal !== 'number' || !Number.isFinite(point.riskReversal)) return undefined
    points.push({ day: point.day, observedAt: point.observedAt, riskReversal: point.riskReversal })
  }
  return {
    state: 'available',
    latest: {
      riskReversal: latest.riskReversal, observedAt: latest.observedAt, tenorDays: 30,
      putIv25: latest.putIv25, callIv25: latest.callIv25, expiries: [latest.expiries[0] as string, latest.expiries[1] as string]
    },
    direction, observedAt: value.observedAt, latestDay: value.latestDay, daysAgo: value.daysAgo as number,
    stale: value.stale, seriesStart: value.seriesStart, points
  }
}

function skewDirection(value: unknown): OptionSkewDirection | undefined {
  if (isExactDataRecord(value, ['kind'])) {
    return value.kind === 'steeper' || value.kind === 'flatter' || value.kind === 'flat' ? { kind: value.kind } : undefined
  }
  if (isExactDataRecord(value, ['kind', 'reason'])) {
    if (value.kind !== 'unknown') return undefined
    return value.reason === 'insufficient' || value.reason === 'stale' || value.reason === 'discontinuous'
      ? { kind: 'unknown', reason: value.reason }
      : undefined
  }
  return undefined
}

function sentimentOptionsCardUnavailable(input: unknown): SentimentOptionsCardResult {
  const record = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const windowDays = record.windowDays === 90 ? 90 : 30
  return {
    asOf: typeof record.asOf === 'string' ? record.asOf : '1970-01-01T00:00:00.000Z',
    windowDays,
    timeZone: typeof record.timeZone === 'string' ? record.timeZone : 'UTC',
    fearGreed: { state: 'unavailable', failureCode: snapshotPolicy.unavailableFailureCode },
    optionSkew: { state: 'unavailable', failureCode: 'option-skew-query-unavailable' },
    vix: { state: 'unavailable', failureCode: 'vix-query-unavailable' },
    dvol: { state: 'not-connected' },
    price: { state: 'unavailable', failureCode: 'btc-price-query-unavailable' }
  }
}

function isExactDataRecord(value: unknown, fields: readonly string[]): value is Record<string, unknown> {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length > 0) return false
    const names = Object.getOwnPropertyNames(value)
    return names.length === fields.length && fields.every((field) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, field)
      return descriptor?.enumerable === true && 'value' in descriptor
    })
  } catch {
    return false
  }
}

export { sentimentOptionsCardResult, sentimentOptionsCardUnavailable, isExactDataRecord, DAY_LABEL_PATTERN }
