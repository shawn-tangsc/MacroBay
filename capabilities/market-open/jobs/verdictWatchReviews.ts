/**
 * 监听作业的复判入队 / 对账 / 缓存读（从 verdictWatch 抽出，行为不变）。
 */
import type { IntradayAnomaly, IntradayReview, RecordRevision, VerdictInstrument } from '../contracts/verdictRecord'
import {
  MARKET_OPEN_INTRADAY_REVIEW_TRIGGER_KEY,
  intradayEventGroupIdOf,
  intradayTriggerEventKeyOf
} from '../contracts/triggerKeys'
import type { VerdictWatchDeps, VerdictWatchLog } from './verdictWatch'
import { DAY_MS, rowsOrThrow, sha1Hex, type VerdictWatchRunRow } from './verdictWatchSupport'

export function createReviewSupport(deps: VerdictWatchDeps, log: VerdictWatchLog) {
  const anomalyLists = new Map<string, readonly IntradayAnomaly[]>()
  const reviewLists = new Map<string, readonly IntradayReview[]>()

  function anomalyListOf(recordId: string, version: number): readonly IntradayAnomaly[] {
    const key = `${recordId}|${version}`
    const cached = anomalyLists.get(key)
    if (cached !== undefined) return cached
    const list = rowsOrThrow(deps.store.listIntradayAnomaliesOutcome(recordId, version))
    anomalyLists.set(key, list)
    return list
  }

  function refreshAnomalyList(recordId: string, version: number): readonly IntradayAnomaly[] {
    const list = rowsOrThrow(deps.store.listIntradayAnomaliesOutcome(recordId, version))
    anomalyLists.set(`${recordId}|${version}`, list)
    return list
  }

  function reviewListOf(recordId: string, version: number): readonly IntradayReview[] {
    const key = `${recordId}|${version}`
    const cached = reviewLists.get(key)
    if (cached !== undefined) return cached
    const list = rowsOrThrow(deps.store.listIntradayReviewsOutcome(recordId, version))
    reviewLists.set(key, list)
    return list
  }

  function refreshReviewList(recordId: string, version: number): readonly IntradayReview[] {
    const list = rowsOrThrow(deps.store.listIntradayReviewsOutcome(recordId, version))
    reviewLists.set(`${recordId}|${version}`, list)
    return list
  }

  async function ensureEnqueue(review: IntradayReview): Promise<boolean> {
    if (deps.enqueueReviews === false) return false
    const repository = deps.repository
    const request = deps.requestGroupCorrection
    if (repository?.getEventGroup === undefined || repository.appendEventGroup === undefined || request === undefined) return false
    const groupId = intradayEventGroupIdOf(review.reviewId)
    const now = deps.now()
    if (repository.getEventGroup(groupId) === undefined) {
      const firstObservedAt = review.createdAt
      repository.appendEventGroup({
        id: groupId,
        schemaVersion: 1,
        status: 'open',
        groupType: 'cross-asset',
        mergeKey: `market-open-intraday|${review.reviewId}`,
        firstObservedAt,
        lastObservedAt: now,
        reviewDeadlineAt: new Date(Date.parse(now) + DAY_MS).toISOString(),
        eventRefs: [review.reviewId],
        triggerCount: 0,
        reviewCount: 0,
        currentSummaryId: null,
        supersededByGroupId: null,
        revision: 1,
        createdAt: now,
        updatedAt: now
      })
    }
    try {
      await request(
        groupId,
        MARKET_OPEN_INTRADAY_REVIEW_TRIGGER_KEY,
        undefined,
        undefined,
        intradayTriggerEventKeyOf(review.reviewId)
      )
      // 入队成功即记 running（等待冻结/运行行出现）：下一拍不再重复入队；失败由运行行对账。
      deps.store.updateIntradayReview(review.reviewId, { status: 'running' })
      refreshReviewList(review.recordId, review.version)
      return true
    } catch (error) {
      log('warn', 'MARKET_OPEN_INTRADAY_ENQUEUE_FAILED', {
        reviewId: review.reviewId,
        message: error instanceof Error ? error.message : String(error)
      })
      return false
    }
  }

  function ensureReview(input: Readonly<{
    recordId: string
    version: number
    assetScope: VerdictInstrument | 'market'
    reviewTriggerKey: string
    createdAt: string
    anomalyIds: readonly string[]
    now: string
  }>): IntradayReview {
    const existing = reviewListOf(input.recordId, input.version)
      .find((entry) => entry.assetScope === input.assetScope && entry.triggerKey === input.reviewTriggerKey)
    if (existing !== undefined) {
      deps.store.attachAnomaliesToReview(input.anomalyIds, existing.reviewId)
      refreshAnomalyList(input.recordId, input.version)
      return existing
    }
    const reviewId = `mi-ir-${sha1Hex(
      `${input.recordId}|${input.version}|${input.assetScope}|${input.reviewTriggerKey}`
    ).slice(0, 20)}`
    const review: IntradayReview = {
      reviewId,
      anomalyIds: [...input.anomalyIds],
      recordId: input.recordId,
      version: input.version,
      triggerKey: input.reviewTriggerKey,
      assetScope: input.assetScope,
      analysisRunId: null,
      status: 'pending',
      createdAt: input.createdAt
    }
    const outcome = deps.store.appendIntradayReview(review)
    if (outcome === 'unavailable') {
      log('warn', 'MARKET_OPEN_INTRADAY_REVIEW_WRITE_FAILED', { recordId: input.recordId, version: input.version })
    }
    deps.store.attachAnomaliesToReview(input.anomalyIds, reviewId)
    refreshAnomalyList(input.recordId, input.version)
    refreshReviewList(input.recordId, input.version)
    return review
  }

  async function reconcileReviews(input: Readonly<{
    revisions: readonly RecordRevision[]
    activeKeys: ReadonlySet<string>
    runs: readonly VerdictWatchRunRow[]
  }>): Promise<{ markedFailed: number; enqueued: readonly string[] }> {
    let markedFailed = 0
    const enqueued: string[] = []
    for (const revision of input.revisions) {
      for (const review of reviewListOf(revision.recordId, revision.version)) {
        if (review.status === 'succeeded' || review.status === 'failed') continue
        const groupId = intradayEventGroupIdOf(review.reviewId)
        const triggerEventKey = intradayTriggerEventKeyOf(review.reviewId)
        const run = input.runs.find((entry) => entry.eventGroupId === groupId || entry.triggerEventKey === triggerEventKey)
        if (run !== undefined) {
          if (run.status === 'failed' || run.status === 'invalid-output' || run.status === 'cancelled'
            || run.status === 'stale' || run.status === 'superseded' || run.status === 'skipped') {
            const outcome = deps.store.updateIntradayReview(review.reviewId, {
              status: 'failed',
              analysisRunId: run.id,
              failureCode: run.failureCode ?? run.status,
              completedAt: deps.now()
            })
            if (outcome === 'updated') {
              markedFailed += 1
              refreshReviewList(revision.recordId, revision.version)
            }
            continue
          }
          if (run.status === 'succeeded') {
            // 运行成功但复判条目仍未写回：按「复判没出来」记失败，不推、不重试。
            const outcome = deps.store.updateIntradayReview(review.reviewId, {
              status: 'failed',
              analysisRunId: run.id,
              failureCode: 'review-output-missing',
              completedAt: deps.now()
            })
            if (outcome === 'updated') {
              markedFailed += 1
              refreshReviewList(revision.recordId, revision.version)
            }
            continue
          }
          // queued / running：只记录运行 id 与进行中状态，绝不重复入队。
          if (review.analysisRunId !== run.id || review.status === 'pending') {
            deps.store.updateIntradayReview(review.reviewId, {
              status: 'running',
              analysisRunId: run.id
            })
            refreshReviewList(revision.recordId, revision.version)
          }
          continue
        }
        // 没有运行行：可能写库后进程退出没来得及入队（pending 才补入队），或冻结作业已失败/丢失
        // （running 超过宽限期仍无运行行 → 记「复判没出来」，不自动重试、不推送）。
        if (!input.activeKeys.has(`${revision.recordId}|${revision.version}`)) continue
        if (review.status === 'pending') {
          if (await ensureEnqueue(review)) enqueued.push(review.reviewId)
        } else if (review.status === 'running') {
          const createdMs = Date.parse(review.createdAt)
          if (Number.isFinite(createdMs) && Date.parse(deps.now()) - createdMs > 10 * 60 * 1_000) {
            const outcome = deps.store.updateIntradayReview(review.reviewId, {
              status: 'failed',
              failureCode: 'review-enqueue-lost',
              completedAt: deps.now()
            })
            if (outcome === 'updated') {
              markedFailed += 1
              refreshReviewList(revision.recordId, revision.version)
            }
          }
        }
      }
    }
    return { markedFailed, enqueued }
  }


  return {
    anomalyListOf,
    refreshAnomalyList,
    reviewListOf,
    refreshReviewList,
    ensureEnqueue,
    ensureReview,
    reconcileReviews
  }
}
