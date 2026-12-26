/**
 * 酉鸡读口：失效求值 / 盘中复判与检查状态 / 冻结读数块与引用出处 / 图表块（从 marketOpenReadPorts 抽出，行为不变）。
 */
import type {
  ChartSeriesBlock,
  InvalidationCheck,
  IntradayAnomaly,
  IntradayReview,
  ReadingFactSource,
  ReadingsBlock,
  RecordRevision
} from '../contracts/verdictRecord'
import { reviewIdOfIntradayRun } from '../contracts/triggerKeys'
import {
  type MarketOpenIntradayReviewView, type MarketOpenReadingSourceView
} from './marketOpenReadPortsModel'
import { UNREADABLE_MISSING_STORE, UNREADABLE_STORE_READ, readPortNow, readPortRuns, readPortStore, readPortTimeZone } from './marketOpenReadPortsState'

export async function queryMarketOpenInvalidationChecks(input: Readonly<{ recordId: string; version: number }>): Promise<
    | { state: 'available'; checks: readonly InvalidationCheck[] }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = readPortStore()
    if (store === undefined) return UNREADABLE_MISSING_STORE
    const outcome = store.listInvalidationChecksOutcome(input.recordId, input.version)
    return outcome.state === 'unreadable' ? UNREADABLE_STORE_READ : { state: 'available', checks: outcome.rows }
 }

export async function queryMarketOpenIntradayReviews(input: Readonly<{ recordId: string; version: number }>): Promise<
    | {
      state: 'available'
      count: number
      anomalies: readonly IntradayAnomaly[]
      reviews: readonly MarketOpenIntradayReviewView[]
      /** 监听作业对这条版本是否真的查过（按作业写的记录，不拿失效求值行猜）。 */
      checked: boolean
      lastCheckedAt: string | null
      checkedAt: string | null
      /** 这一拍哪些类别没检查（price / macro / positioning / news）；已检查的类别不在此列。 */
      uncheckedCategories: readonly string[]
    }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = readPortStore()
    if (store === undefined) return UNREADABLE_MISSING_STORE
    const anomaliesOutcome = store.listIntradayAnomaliesOutcome(input.recordId, input.version)
    const reviewsOutcome = store.listIntradayReviewsOutcome(input.recordId, input.version)
    const watchOutcome = store.readIntradayWatchStatusOutcome(input.recordId, input.version)
    if (anomaliesOutcome.state === 'unreadable' || reviewsOutcome.state === 'unreadable'
      || watchOutcome.state === 'unreadable') return UNREADABLE_STORE_READ
    const anomalies = anomaliesOutcome.rows
    const reviews = reviewsOutcome.rows
    const watchStatus = watchOutcome.state === 'available' ? watchOutcome.status : undefined
    const lastCheckedAt = watchStatus?.checkedAt ?? null
    // 旧数据没有作业状态行时，已有异动/复判本身就是查过的证据；没查过就不冒充「已检查」。
    const checked = watchStatus !== undefined || reviews.length > 0 || anomalies.length > 0
    const views: MarketOpenIntradayReviewView[] = reviews.map((review) => {
      const attached = anomalies.filter((anomaly) => anomaly.reviewId === review.reviewId)
      const triggeredAt = attached
        .map((anomaly) => anomaly.closeAt ?? anomaly.observedAt ?? anomaly.createdAt)
        .sort()[0] ?? review.createdAt
      return {
        reviewId: review.reviewId,
        recordId: review.recordId,
        version: review.version,
        triggerKey: review.triggerKey,
        assetScope: review.assetScope,
        analysisRunId: review.analysisRunId,
        status: review.status,
        ...(review.failureCode === undefined ? {} : { failureCode: review.failureCode }),
        ...(review.output === undefined ? {} : { output: review.output }),
        ...(review.dataCutoff === undefined ? {} : { dataCutoff: review.dataCutoff }),
        triggeredAt,
        createdAt: review.createdAt,
        ...(review.completedAt === undefined ? {} : { completedAt: review.completedAt }),
        anomalies: attached
      }
    })
    return {
      state: 'available',
      count: anomalies.length,
      anomalies,
      reviews: views,
      checked,
      lastCheckedAt,
      checkedAt: lastCheckedAt,
      uncheckedCategories: watchStatus?.uncheckedCategories ?? []
    }
 }

export async function queryMarketOpenIntradayReviewForRun(input: Readonly<{ triggerEventKey?: string | null; eventGroupId?: string | null }>): Promise<
    | { state: 'available'; review: IntradayReview; anomalies: readonly IntradayAnomaly[]; revision: RecordRevision }
    | { state: 'missing' }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = readPortStore()
    if (store === undefined) return UNREADABLE_MISSING_STORE
    const reviewId = reviewIdOfIntradayRun(input)
    if (reviewId === undefined) return { state: 'missing' }
    const all = store.listRevisionsOutcome()
    if (all.state === 'unreadable') return UNREADABLE_STORE_READ
    for (const revision of all.revisions) {
      const reviewsOutcome = store.listIntradayReviewsOutcome(revision.recordId, revision.version)
      if (reviewsOutcome.state === 'unreadable') return UNREADABLE_STORE_READ
      const review = reviewsOutcome.rows.find((entry) => entry.reviewId === reviewId)
      if (review === undefined) continue
      const anomaliesOutcome = store.listIntradayAnomaliesOutcome(revision.recordId, revision.version)
      if (anomaliesOutcome.state === 'unreadable') return UNREADABLE_STORE_READ
      const anomalies = anomaliesOutcome.rows.filter((anomaly) => anomaly.reviewId === reviewId)
      return { state: 'available', review, anomalies, revision }
    }
    return { state: 'missing' }
 }

export async function queryMarketOpenReadings(input: Readonly<{ recordId: string; version: number }>): Promise<
    | { state: 'available'; readings: ReadingsBlock }
    | { state: 'missing' }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = readPortStore()
    if (store === undefined) return UNREADABLE_MISSING_STORE
    const outcome = store.readReadingsBlockOutcome(input.recordId, input.version)
    if (outcome.state === 'unreadable') return UNREADABLE_STORE_READ
    if (outcome.state === 'missing') return { state: 'missing' }
    return { state: 'available', readings: outcome.block }
 }

export async function queryMarketOpenReadingSources(input: Readonly<{ recordId: string; version: number; refs: readonly string[] }>): Promise<
    | { state: 'available'; sources: readonly MarketOpenReadingSourceView[] }
    | { state: 'missing' }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = readPortStore()
    if (store === undefined) return UNREADABLE_MISSING_STORE
    const outcome = store.readReadingsBlockOutcome(input.recordId, input.version)
    if (outcome.state === 'unreadable') return UNREADABLE_STORE_READ
    if (outcome.state === 'missing') return { state: 'missing' }
    const index = new Map<string, ReadingFactSource>()
    for (const entry of outcome.block.facts ?? []) index.set(entry.factRef, entry)
    const seen = new Set<string>()
    const sources: MarketOpenReadingSourceView[] = []
    for (const ref of input.refs) {
      if (typeof ref !== 'string' || ref === '' || seen.has(ref)) continue
      seen.add(ref)
      const found = index.get(ref)
      if (found === undefined) {
        sources.push({ state: 'missing', ref, reasonCode: 'reading-source-not-frozen' })
        continue
      }
      sources.push({
        state: 'resolved',
        ref,
        factRef: found.factRef,
        group: found.group,
        metric: found.metric,
        subject: found.subject,
        ...(found.owner === undefined ? {} : { owner: found.owner }),
        sourceId: found.sourceId,
        ...(found.sourceLabel === undefined ? {} : { sourceLabel: found.sourceLabel }),
        ...(found.observedAt === undefined ? {} : { observedAt: found.observedAt })
      })
    }
    return { state: 'available', sources }
 }

export async function queryMarketOpenChartSeries(input: Readonly<{ recordId: string; version: number }>): Promise<
    | { state: 'available'; charts: ChartSeriesBlock }
    | { state: 'missing' }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = readPortStore()
    if (store === undefined) return UNREADABLE_MISSING_STORE
    const outcome = store.readChartSeriesBlockOutcome(input.recordId, input.version)
    if (outcome.state === 'unreadable') return UNREADABLE_STORE_READ
    if (outcome.state === 'missing') return { state: 'missing' }
    return { state: 'available', charts: outcome.block }
 }
