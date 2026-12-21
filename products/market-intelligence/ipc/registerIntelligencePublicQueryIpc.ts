import type { JobRuntime } from '@platform/jobs'

import type { IntelligenceModule } from '../service/intelligence/intelligenceModule'
import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import { INTELLIGENCE_PUBLIC_QUERY_METHODS } from '../contracts/intelligencePublicQueryMethods'
import { registerCapitalConditionsQueryIpc } from '@capabilities/funds-ledger'
import {
  registerCockpitExtrasQueryIpc,
  registerCockpitQueryIpc,
  registerFuturesCrowdingQueryIpc
} from '@capabilities/derivatives'
import { getModulePlatformHooks } from '../service/intelligence/intelligenceModuleEnvironment'
import type {
  EvidenceExcerptQueryInput,
  FundingRateDayCloses,
  FundingRateHistoryQueryInput,
  FundingRateHistoryResult,
  FearGreedSnapshotQueryInput,
  FearGreedSnapshotResult,
  FearGreedCardSection,
  OptionSkewCardSection,
  OptionSkewDirection,
  SentimentOptionsCardQueryInput,
  SentimentOptionsCardResult,
  VixCardSection,
  MarketIntelligenceTimeBoundQueryInput
} from '@capabilities/intelligence/browser'
import { DAY_LABEL_PATTERN, isExactDataRecord, sentimentOptionsCardResult, sentimentOptionsCardUnavailable } from '@capabilities/sentiment'
import {
  fearGreedSnapshotPolicy as snapshotPolicy,
  isCanonicalFearGreedSnapshotTime,
  isFearGreedSnapshotScore,
  resolveFearGreedSnapshotBucket
} from '@capabilities/intelligence/browser'
import { fundingRateHistoryPolicy, isCanonicalFundingRateHistoryTime, isFundingRateHistoryRate } from '@capabilities/derivatives'
import { isUtcDayCloseSeries } from '@platform/time/utcDayCloseSeries'
import { divergenceUnavailable, isCanonicalDivergenceTime, isMarketDivergenceResult } from '@capabilities/market-watch/browser'
import { isValidTimeZone } from '@capabilities/sentiment'
import { isCanonicalSignalTime } from '@capabilities/briefing/browser'
import type { ModuleSignalRead } from '@capabilities/briefing/browser'
import {
  isCanonicalOpenInterestTime,
  isOpenInterestHistoryResult,
  isOpenInterestWindow,
  openInterestHistoryPolicy,
  type OpenInterestHistoryResult,
  type OpenInterestWindow
} from '@capabilities/derivatives/browser'

export const PRODUCT_ID = 'market-intelligence'

function asTimeBoundInput(input: unknown): MarketIntelligenceTimeBoundQueryInput {
  const value = (input ?? {}) as MarketIntelligenceTimeBoundQueryInput
  if (!value.asOf?.trim()) {
    throw new Error('asOf is required.')
  }
  return value
}

function asEvidenceInput(input: unknown): EvidenceExcerptQueryInput {
  const value = (input ?? {}) as EvidenceExcerptQueryInput
  if (!value.asOf?.trim()) {
    throw new Error('asOf is required.')
  }
  if (!value.evidenceRefId?.trim() && !value.itemId?.trim() && !value.impactId?.trim() && !value.clusterId?.trim()) {
    throw new Error('evidenceRefId, itemId, impactId, or clusterId is required.')
  }
  return value
}

export function registerIntelligencePublicQueryIpc(
  register: ProductIpcRegistrar,
  jobRuntime: JobRuntime,
  intelligenceModule: IntelligenceModule
): void {
  const publicQueryService = () => intelligenceModule.publicQueryService

  register(PRODUCT_ID, INTELLIGENCE_PUBLIC_QUERY_METHODS.querySentimentSnapshot, async (payload) =>
    publicQueryService().querySentimentSnapshot(asTimeBoundInput(payload))
  )

  register(PRODUCT_ID, INTELLIGENCE_PUBLIC_QUERY_METHODS.querySentimentSeries, async (payload) =>
    publicQueryService().querySentimentSeries(asTimeBoundInput(payload))
  )

  register(PRODUCT_ID, INTELLIGENCE_PUBLIC_QUERY_METHODS.queryRelatedEvents, async (payload) =>
    publicQueryService().queryRelatedEvents(asTimeBoundInput(payload))
  )

  register(PRODUCT_ID, INTELLIGENCE_PUBLIC_QUERY_METHODS.queryImpactTimeline, async (payload) =>
    publicQueryService().queryImpactTimeline(asTimeBoundInput(payload))
  )

  register(PRODUCT_ID, INTELLIGENCE_PUBLIC_QUERY_METHODS.getSourceHealth, async (payload) =>
    publicQueryService().getSourceHealth(asTimeBoundInput(payload))
  )

  register(PRODUCT_ID, INTELLIGENCE_PUBLIC_QUERY_METHODS.getEvidenceExcerpt, async (payload) =>
    publicQueryService().getEvidenceExcerpt(asEvidenceInput(payload))
  )

  register(PRODUCT_ID, INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFearGreedSnapshot, async (payload) => {
    try {
      const input = asFearGreedSnapshotInput(payload)
      if (!input) return snapshotUnavailable()
      return snapshotResult(await publicQueryService().queryFearGreedSnapshot(input), input)
    } catch {
      return snapshotUnavailable()
    }
  })

  register(PRODUCT_ID, INTELLIGENCE_PUBLIC_QUERY_METHODS.querySentimentOptionsCard, async (payload) => {
    try {
      const input = asSentimentOptionsCardInput(payload)
      if (!input) return sentimentOptionsCardUnavailable(payload)
      return sentimentOptionsCardResult(await publicQueryService().querySentimentOptionsCard(input), input)
    } catch {
      return sentimentOptionsCardUnavailable(payload)
    }
  })

  register(PRODUCT_ID, INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFundingRateHistory, async (payload) => {
    try {
      const input = asFundingRateHistoryInput(payload)
      if (!input) return fundingRateHistoryUnavailable()
      return fundingRateHistoryResult(await publicQueryService().queryFundingRateHistory(input), input)
    } catch { return fundingRateHistoryUnavailable() }
  })

  // 驾驶舱读数（2026-12-08）：一个页面一次读；读口由模块装配，未接线时如实回 unavailable。
  registerCockpitExtrasQueryIpc(PRODUCT_ID, register, () => publicQueryService().queryCockpitExtras); registerCockpitQueryIpc(PRODUCT_ID, register, () => publicQueryService().queryCockpitReadings,
    (failure) => getModulePlatformHooks()?.log?.('warn', 'MI_COCKPIT_READ_FAILED', failure))
  registerFuturesCrowdingQueryIpc(PRODUCT_ID, register, publicQueryService, (failure) => {
    // 落盘日志（app.log）：handler 的失败也要进日志，不能只在终端里。
    getModulePlatformHooks()?.log?.('warn', 'MI_FUTURES_CROWDING_READ_FAILED', failure)
  })

  register(PRODUCT_ID, INTELLIGENCE_PUBLIC_QUERY_METHODS.queryOpenInterestHistory, async (payload) => {
    try {
      const input = asOpenInterestHistoryInput(payload)
      if (!input) return openInterestUnavailable()
      const value = await publicQueryService().queryOpenInterestHistory(input)
      return isOpenInterestHistoryResult(value, input.asOf, input.window) ? value : openInterestUnavailable()
    } catch { return openInterestUnavailable() }
  })

  register(PRODUCT_ID, INTELLIGENCE_PUBLIC_QUERY_METHODS.queryMarketDivergence, async (payload) => {
    try {
      const input = asMarketDivergenceInput(payload)
      // The three faults are kept apart so a reader (and a developer) can tell which layer refused.
      if (!input) return divergenceUnavailable('bad-payload')
      const value = await publicQueryService().queryMarketDivergence(input)
      return isMarketDivergenceResult(value, input.asOf) ? value : divergenceUnavailable('bad-answer')
    } catch { return divergenceUnavailable('query-failed') }
  })

  /**
   * The signals with each one's analysis state beside them — the one read the two cards use.
   *
   * It was a separate method while the callers switched over; the old plain-signal method is gone
   * now, so there is exactly one door and no second shape to keep in step. Registered here means it
   * must also be in the startup baseline in the same change — a registered method missing from that
   * list is an app that refuses to start.
   */
  register(PRODUCT_ID, INTELLIGENCE_PUBLIC_QUERY_METHODS.queryModuleSignalRead, async (payload) => {
    // 牌子的判定**固定 24 小时**（用户 2026-11-08 10:4x 定）：那颗牌子是「现在怎么样」的
    // 状态指示，三天前的命中挂到标题边，读者会当成刚发生。历史归图，现状归标题。
    if (!isExactDataRecord(payload, ['asOf']) || !isCanonicalSignalTime(payload.asOf)) {
      return { state: 'unavailable', failureCode: 'invalid-as-of' } satisfies ModuleSignalRead
    }
    try {
      return await publicQueryService().queryModuleSignalRead({ asOf: payload.asOf })
    } catch {
      return { state: 'unavailable', failureCode: 'query-failed' } satisfies ModuleSignalRead
    }
  })

  registerCapitalConditionsQueryIpc(
    PRODUCT_ID,
    register,
    () => publicQueryService(),
    (fields) => getModulePlatformHooks()?.log?.('warn', 'MI_CAPITAL_READ_UNAVAILABLE', fields)
  )
}

function asFearGreedSnapshotInput(value: unknown): FearGreedSnapshotQueryInput | undefined {
  return isExactDataRecord(value, ['asOf']) && isCanonicalFearGreedSnapshotTime(value.asOf) ? { asOf: value.asOf } : undefined
}

function snapshotResult(value: unknown, input: FearGreedSnapshotQueryInput): FearGreedSnapshotResult {
  if (isExactDataRecord(value, ['state', 'asOf', 'score', 'bucket', 'observedAt']) && value.state === 'available' &&
    value.asOf === input.asOf && isFearGreedSnapshotScore(value.score) &&
    isCanonicalFearGreedSnapshotTime(value.observedAt) && value.observedAt <= input.asOf) {
    const bucket = resolveFearGreedSnapshotBucket(value.score)
    if (bucket && value.bucket === bucket) return { state: 'available', asOf: value.asOf, score: value.score, bucket, observedAt: value.observedAt }
  }
  if (isExactDataRecord(value, ['state', 'asOf']) && value.state === 'empty' && value.asOf === input.asOf) return { state: 'empty', asOf: value.asOf }
  if (isExactDataRecord(value, ['state', 'failureCode']) && value.state === 'unavailable' && value.failureCode === snapshotPolicy.unavailableFailureCode) return snapshotUnavailable()
  return snapshotUnavailable()
}

/** Exported for its guard test: the payload shape is what broke the two-pass read once. */
export function asMarketDivergenceInput(value: unknown): { asOf: string } | undefined {
  if (!isExactDataRecord(value, ['asOf'])) return undefined
  return isCanonicalDivergenceTime(value.asOf) ? { asOf: value.asOf } : undefined
}

function asOpenInterestHistoryInput(value: unknown): { asOf: string; window: OpenInterestWindow; includeDailyCloses?: boolean } | undefined {
  if (isExactDataRecord(value, ['asOf', 'window'])) {
    return isCanonicalOpenInterestTime(value.asOf) && isOpenInterestWindow(value.window) ? { asOf: value.asOf, window: value.window } : undefined
  }
  if (!isExactDataRecord(value, ['asOf', 'window', 'includeDailyCloses'])) return undefined
  if (!isCanonicalOpenInterestTime(value.asOf) || !isOpenInterestWindow(value.window)) return undefined
  if (typeof value.includeDailyCloses !== 'boolean') return undefined
  return { asOf: value.asOf, window: value.window, includeDailyCloses: value.includeDailyCloses }
}

function asFundingRateHistoryInput(value: unknown): FundingRateHistoryQueryInput | undefined {
  if (isExactDataRecord(value, ['asOf'])) return isCanonicalFundingRateHistoryTime(value.asOf) ? { asOf: value.asOf } : undefined
  if (!isExactDataRecord(value, ['asOf', 'includeDailyCloses'])) return undefined
  if (!isCanonicalFundingRateHistoryTime(value.asOf) || typeof value.includeDailyCloses !== 'boolean') return undefined
  return { asOf: value.asOf, includeDailyCloses: value.includeDailyCloses }
}

function fundingRateHistoryResult(value: unknown, input: FundingRateHistoryQueryInput): FundingRateHistoryResult {
  if (isExactDataRecord(value, ['state', 'asOf']) && value.state === 'empty' && value.asOf === input.asOf) return { state: 'empty', asOf: input.asOf }
  if (isExactDataRecord(value, ['state', 'failureCode']) && value.state === 'unavailable' && value.failureCode === fundingRateHistoryPolicy.unavailableFailureCode) return fundingRateHistoryUnavailable()
  // 带不带日收盘是两个合法形状，各查各的：多出来的一段必须自己过校验，缺的那一段不用补。
  const withDayCloses = isExactDataRecord(value, ['state', 'asOf', 'btc', 'eth', 'dailyCloses'])
  const plain = isExactDataRecord(value, ['state', 'asOf', 'btc', 'eth'])
  if ((!plain && !withDayCloses) || (value as Record<string, unknown>).state !== 'available' || (value as Record<string, unknown>).asOf !== input.asOf) return fundingRateHistoryUnavailable()
  const record = value as Record<string, unknown>
  const btc = fundingHistoryRows(record.btc, input.asOf)
  const eth = fundingHistoryRows(record.eth, input.asOf)
  if (!btc || !eth) return fundingRateHistoryUnavailable()
  const dayCloses = withDayCloses ? fundingDayCloses(record.dailyCloses) : undefined
  if (withDayCloses && !dayCloses) return fundingRateHistoryUnavailable()
  const result = { state: 'available' as const, asOf: input.asOf, btc, eth, ...(dayCloses ? { dailyCloses: dayCloses } : {}) }
  try { return new TextEncoder().encode(JSON.stringify(result)).byteLength <= fundingRateHistoryPolicy.maximumDtoBytes ? result : fundingRateHistoryUnavailable() } catch { return fundingRateHistoryUnavailable() }
}

/** 两个资产成对、样本数等于点数：一份缺了或补齐了的分位序列不许过 IPC。 */
function fundingDayCloses(value: unknown): FundingRateDayCloses | undefined {
  if (!isExactDataRecord(value, ['btc', 'eth'])) return undefined
  const btc = (value as Record<string, unknown>).btc
  const eth = (value as Record<string, unknown>).eth
  return isUtcDayCloseSeries(btc) && isUtcDayCloseSeries(eth) ? { btc, eth } : undefined
}

function fundingHistoryRows(value: unknown, asOf: string): readonly { observedAt: string; ratePercent: number }[] | undefined {
  if (!Array.isArray(value) || value.length > fundingRateHistoryPolicy.maximumPointsPerAsset) return undefined
  let previous = ''
  return value.every((row) => isExactDataRecord(row, ['observedAt', 'ratePercent']) && isCanonicalFundingRateHistoryTime(row.observedAt) && row.observedAt <= asOf && row.observedAt > previous && isFundingRateHistoryRate(row.ratePercent) && (previous = row.observedAt) === row.observedAt)
    ? value.map((row) => ({ observedAt: row.observedAt as string, ratePercent: row.ratePercent as number })) : undefined
}

function asSentimentOptionsCardInput(value: unknown): SentimentOptionsCardQueryInput | undefined {
  if (!isExactDataRecord(value, ['asOf', 'timeZone', 'windowDays'])) return undefined
  if (!isCanonicalFearGreedSnapshotTime(value.asOf)) return undefined
  if (!isValidTimeZone(value.timeZone)) return undefined
  if (value.windowDays !== 30 && value.windowDays !== 90) return undefined
  return { asOf: value.asOf, timeZone: value.timeZone, windowDays: value.windowDays }
}

/**
 * Rebuilds the composite answer from an untrusted service result: unknown keys, getters, wrong
 * day labels and a section that does not match the requested input all fail closed to two
 * `unavailable` sections. Nothing from the payload is forwarded by reference.
 */
function snapshotUnavailable(): Extract<FearGreedSnapshotResult, { state: 'unavailable' }> {
  return { state: 'unavailable', failureCode: snapshotPolicy.unavailableFailureCode }
}

function openInterestUnavailable(): Extract<OpenInterestHistoryResult, { state: 'unavailable' }> {
  return { state: 'unavailable', failureCode: openInterestHistoryPolicy.unavailableFailureCode }
}

function fundingRateHistoryUnavailable(): Extract<FundingRateHistoryResult, { state: 'unavailable' }> {
  return { state: 'unavailable', failureCode: fundingRateHistoryPolicy.unavailableFailureCode }
}
