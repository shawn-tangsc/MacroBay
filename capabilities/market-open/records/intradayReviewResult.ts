/**
 * 酉鸡 · 盘中复判成功写回（发布路径的附属写点，不是新版本）。
 *
 * 只把 `{ intradayReview }` 结果挂到原 `{recordId, version}` 下的复判条目：
 * 更新状态 succeeded / output / analysisRunId / completedAt / dataCutoff；
 * 不改 RecordRevision、不改判断状态、不产生新版本、不进往期、不计命中率。
 * 写回成功的第一次才返回 `updated`（调用方据此发「盘中异动」通知；已成功过的重复写返回 existing，不重发）。
 */
import type { IntradayAnomaly, IntradayReview, IntradayReviewOutput, RecordRevision } from '../contracts/verdictRecord'
import { reviewIdOfIntradayRun } from '../contracts/triggerKeys'
import { currentMarketOpenVerdictStore } from '../entry/configureMarketOpenRuntime'

export type IntradayReviewRecordRun = Readonly<{
  id: string
  triggerKey?: string | null
  triggerEventKey?: string | null
  eventGroupId?: string | null
}>

export type IntradayReviewRecordOutcome =
  | Readonly<{ state: 'updated' | 'existing'; review: IntradayReview; anomalies: readonly IntradayAnomaly[]; revision: RecordRevision }>

export function isIntradayReviewOutput(
  value: unknown
): value is Readonly<{ intradayReview: IntradayReviewOutput }> {
  if (typeof value !== 'object' || value === null || !('intradayReview' in value)) return false
  const review = (value as { intradayReview?: unknown }).intradayReview
  if (typeof review !== 'object' || review === null) return false
  const candidate = review as Partial<IntradayReviewOutput>
  return candidate.schemaVersion === 1
    && typeof candidate.happened?.text === 'string'
    && typeof candidate.implication?.text === 'string'
    && Array.isArray(candidate.standing)
    && typeof candidate.watchNext?.text === 'string'
}

function findReviewContext(reviewId: string): Readonly<{
  review: IntradayReview
  revision: RecordRevision
}> | undefined {
  const store = currentMarketOpenVerdictStore()
  if (store === undefined) return undefined
  const all = store.listRevisionsOutcome()
  if (all.state !== 'available') throw new Error('market-open-intraday-store-read-failed')
  for (const revision of all.revisions) {
    const reviewsOutcome = store.listIntradayReviewsOutcome(revision.recordId, revision.version)
    if (reviewsOutcome.state === 'unreadable') throw new Error('market-open-intraday-store-read-failed')
    const review = reviewsOutcome.rows.find((entry) => entry.reviewId === reviewId)
    if (review !== undefined) return { review, revision }
  }
  return undefined
}

/**
 * 写回复判结果。失败时抛具名错误（运行记 failed），不静默当作「没异动」。
 */
export function recordIntradayReviewResult(input: Readonly<{
  run: IntradayReviewRecordRun
  output: unknown
  now: string
  dataCutoff?: string
}>): IntradayReviewRecordOutcome {
  const store = currentMarketOpenVerdictStore()
  if (store === undefined) throw new Error('market-open-intraday-store-unconfigured')
  if (!isIntradayReviewOutput(input.output)) throw new Error('market-open-intraday-output-invalid')
  const reviewId = reviewIdOfIntradayRun({
    triggerEventKey: input.run.triggerEventKey ?? null,
    eventGroupId: input.run.eventGroupId ?? null
  })
  if (reviewId === undefined) throw new Error('market-open-intraday-review-id-missing')
  const found = findReviewContext(reviewId)
  if (found === undefined) throw new Error('market-open-intraday-review-missing')
  const { review, revision } = found
  const anomaliesOutcome = store.listIntradayAnomaliesOutcome(revision.recordId, revision.version)
  if (anomaliesOutcome.state === 'unreadable') throw new Error('market-open-intraday-store-read-failed')
  const anomalies = anomaliesOutcome.rows.filter((anomaly) => anomaly.reviewId === reviewId)
  if (review.status === 'succeeded') return { state: 'existing', review, anomalies, revision }
  if (review.status === 'failed') throw new Error(`market-open-intraday-review-already-failed:${review.failureCode ?? 'failed'}`)
  const nextOutput = input.output.intradayReview
  const outcome = store.updateIntradayReview(reviewId, {
    status: 'succeeded',
    output: nextOutput,
    analysisRunId: input.run.id,
    completedAt: input.now,
    dataCutoff: input.dataCutoff ?? review.dataCutoff ?? input.now
  })
  if (outcome === 'missing') throw new Error('market-open-intraday-review-missing')
  if (outcome === 'unavailable') throw new Error('market-open-intraday-review-write-failed')
  const next: IntradayReview = {
    ...review,
    status: 'succeeded',
    output: nextOutput,
    analysisRunId: input.run.id,
    completedAt: input.now,
    dataCutoff: input.dataCutoff ?? review.dataCutoff ?? input.now
  }
  return { state: 'updated', review: next, anomalies, revision }
}

/**
 * 给分析运行仓（任务抽屉 / 运行摘要）用的最小记录输出：复判不是版本、不进往期，
 * 这里只让运行行有 conclusion 可读；不写新版本、不改原判断。
 */
export function intradayReviewAnalysisOutputOf(
  review: IntradayReview,
  language: 'zh-CN' | 'en-US' = 'zh-CN'
): Readonly<Record<string, unknown>> {
  const output = review.output
  const summary = output === undefined
    ? (language === 'zh-CN' ? '盘中复判没有产出。' : 'The intraday recheck produced no output.')
    : language === 'zh-CN'
      ? `${output.happened.text} ${output.implication.text}`.trim()
      : `${output.happened.text} ${output.implication.text}`.trim()
  return {
    conclusion: {
      direction: 'undecided',
      summary,
      change: '',
      causalChain: '',
      conditions: [],
      macro: null,
      evidenceStrength: null,
      dataGaps: []
    },
    knownFacts: [],
    transmissionHypotheses: [],
    marketReaction: [],
    supportingEvidence: [],
    counterEvidence: [],
    scenarios: [],
    directions: [],
    nextCatalysts: [],
    dataCaveats: [],
    evidenceRefs: []
  }
}
