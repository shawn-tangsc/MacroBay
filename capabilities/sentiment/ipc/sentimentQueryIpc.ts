import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import {
  fearGreedSnapshotPolicy,
  isCanonicalFearGreedSnapshotTime,
  isFearGreedSnapshotScore,
  resolveFearGreedSnapshotBucket,
  type FearGreedSnapshotQueryInput,
  type FearGreedSnapshotResult
} from '../contracts/fearGreedQueryContracts'
import { SENTIMENT_PUBLIC_QUERY_METHODS } from '../contracts/publicQueryMethods'
import type {
  SentimentOptionsCardQueryInput,
  SentimentOptionsCardResult
} from '../contracts/sentimentOptionsContracts'
import { isValidTimeZone } from '../public-query/sentimentOptionsCardPolicy'
import {
  isExactDataRecord,
  sentimentOptionsCardResult,
  sentimentOptionsCardUnavailable
} from './sentimentOptionsCardSanitizer'

/**
 * 情绪读 IPC（§4.1.19 ④：handler 归本能力；productId 由装配传入，包内不写产品 id）。
 *
 * 从产品 `ipc/registerIntelligencePublicQueryIpc.ts` 的恐贪快照与合并卡两段原样迁入：
 * 入参按精确键校验、服务结果按形状重建再发出、任何抛错都回显式 unavailable，
 * 不把畸形数据透给渲染层。
 */
export type SentimentQueryIpcService = Readonly<{
  queryFearGreedSnapshot: (input: FearGreedSnapshotQueryInput) => Promise<FearGreedSnapshotResult>
  querySentimentOptionsCard: (input: SentimentOptionsCardQueryInput) => Promise<SentimentOptionsCardResult>
}>

export function registerSentimentQueryIpc(
  productId: string,
  register: ProductIpcRegistrar,
  queryService: () => SentimentQueryIpcService
): void {
  register(productId, SENTIMENT_PUBLIC_QUERY_METHODS.queryFearGreedSnapshot, async (payload) => {
    try {
      const input = asFearGreedSnapshotInput(payload)
      if (!input) return snapshotUnavailable()
      return snapshotResult(await queryService().queryFearGreedSnapshot(input), input)
    } catch {
      return snapshotUnavailable()
    }
  })

  register(productId, SENTIMENT_PUBLIC_QUERY_METHODS.querySentimentOptionsCard, async (payload) => {
    try {
      const input = asSentimentOptionsCardInput(payload)
      if (!input) return sentimentOptionsCardUnavailable(payload)
      return sentimentOptionsCardResult(await queryService().querySentimentOptionsCard(input), input)
    } catch {
      return sentimentOptionsCardUnavailable(payload)
    }
  })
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
  if (isExactDataRecord(value, ['state', 'failureCode']) && value.state === 'unavailable' && value.failureCode === fearGreedSnapshotPolicy.unavailableFailureCode) return snapshotUnavailable()
  return snapshotUnavailable()
}

function asSentimentOptionsCardInput(value: unknown): SentimentOptionsCardQueryInput | undefined {
  if (!isExactDataRecord(value, ['asOf', 'timeZone', 'windowDays'])) return undefined
  if (!isCanonicalFearGreedSnapshotTime(value.asOf)) return undefined
  if (!isValidTimeZone(value.timeZone)) return undefined
  if (value.windowDays !== 30 && value.windowDays !== 90) return undefined
  return { asOf: value.asOf, timeZone: value.timeZone, windowDays: value.windowDays }
}

function snapshotUnavailable(): Extract<FearGreedSnapshotResult, { state: 'unavailable' }> {
  return { state: 'unavailable', failureCode: fearGreedSnapshotPolicy.unavailableFailureCode }
}
