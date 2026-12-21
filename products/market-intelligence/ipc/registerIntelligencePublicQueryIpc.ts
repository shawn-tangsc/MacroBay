import type { JobRuntime } from '@platform/jobs'

import type { IntelligenceModule } from '../service/intelligence/intelligenceModule'
import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import { INTELLIGENCE_PUBLIC_QUERY_METHODS } from '../contracts/intelligencePublicQueryMethods'
import { registerCapitalConditionsQueryIpc } from '@capabilities/funds-ledger'
import { getModulePlatformHooks } from '../service/intelligence/intelligenceModuleEnvironment'
import type {
  FearGreedSnapshotQueryInput,
  FearGreedSnapshotResult,
  FearGreedCardSection,
  OptionSkewCardSection,
  OptionSkewDirection,
  SentimentOptionsCardQueryInput,
  SentimentOptionsCardResult,
  VixCardSection
} from '@capabilities/intelligence/browser'
import { DAY_LABEL_PATTERN, isExactDataRecord, sentimentOptionsCardResult, sentimentOptionsCardUnavailable } from '@capabilities/sentiment'
import {
  fearGreedSnapshotPolicy as snapshotPolicy,
  isCanonicalFearGreedSnapshotTime,
  isFearGreedSnapshotScore,
  resolveFearGreedSnapshotBucket
} from '@capabilities/intelligence/browser'
import { divergenceUnavailable, isCanonicalDivergenceTime, isMarketDivergenceResult } from '@capabilities/market-watch/browser'
import { isValidTimeZone } from '@capabilities/sentiment'
import { isCanonicalSignalTime } from '@capabilities/briefing/browser'
import type { ModuleSignalRead } from '@capabilities/briefing/browser'

export const PRODUCT_ID = 'market-intelligence'

export function registerIntelligencePublicQueryIpc(
  register: ProductIpcRegistrar,
  jobRuntime: JobRuntime,
  intelligenceModule: IntelligenceModule
): void {
  const publicQueryService = () => intelligenceModule.publicQueryService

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
