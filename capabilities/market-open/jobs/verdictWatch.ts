/**
 * 酉鸡失效监听作业（技术契约 §3.4 + 实现计划 §3.2）：每分钟一拍、0 次模型调用。
 *
 * 两阶段：
 * - 失效阶段：按该版 24h 条件判定价格 / 读数类失效，未到确认时点不落求值行；最早命中先赢。
 * - 异动阶段：规则先筛（R1/R2/R3/R5；R4 未接不启用），只在新数据上评估；只对今天最新已发布版本里
 *   有 24h 判断的标的；命中后按市场级 / 逐只合并复判并只入队一次；失败由对账记状态、不自动重试不推。
 *
 * 实现按阶段抽在同目录 `verdictWatchSupport` / `verdictWatchReviews` / `verdictWatchInvalidation` /
 * `verdictWatchIntraday`；本文件保留对外类型与 tick 编排。
 */
import type {
  IntradayAnomaly,
  IntradayReview,
  InstrumentVerdict,
  RecordRevision,
  VerdictInstrument
} from '../contracts/verdictRecord'
import { intradayEventGroupIdOf, intradayTriggerEventKeyOf } from '../contracts/triggerKeys'
import type { MarketOpenVerdictStore } from '../store/marketOpenVerdictStore'
import type { ConfirmedReading, WatchableReadingRef } from './watchableReadingReaders'
import {
  createFrozenScheduleReader,
  isActiveRevision,
  latestRevisions,
  type ClosedPriceReading,
  type LivePriceReading,
  type VerdictWatchRepository,
  type VerdictWatchRunRow
} from './verdictWatchSupport'
import { createReviewSupport } from './verdictWatchReviews'
import { createPriceReaders, runInvalidationPhase } from './verdictWatchInvalidation'
import { runIntradayPhase } from './verdictWatchIntraday'

export type {
  ClosedPriceReading,
  LivePriceReading,
  VerdictWatchRepository,
  VerdictWatchRunRow
} from './verdictWatchSupport'

export type VerdictWatchLog = (
  level: 'info' | 'warn' | 'error',
  event: string,
  fields?: Readonly<Record<string, unknown>>
) => void

export type VerdictWatchDeps = Readonly<{
  now: () => string
  timeZone: () => string
  store: MarketOpenVerdictStore
  /** 同源价（与发布同一 priceBasis）；1h-close 要求 observedAt 等于该整点边界。 */
  readClosedPrice: (instrument: VerdictInstrument, closeAt: string, instrumentVerdict: InstrumentVerdict) => Promise<ClosedPriceReading>
  readLivePrice: (instrument: VerdictInstrument, instrumentVerdict: InstrumentVerdict) => Promise<LivePriceReading>
  /** 丑牛发布级读口（R3）。未接/失败为 undefined。 */
  readMacroReleases?: (input: Readonly<{ from: string; to: string; asOf: string }>) => Promise<unknown>
  /** 戌狗分位读口（R5 分位，查询时刻的新一期读数）。未接为 undefined。 */
  readPercentileExtras?: (input: Readonly<{ asOf: string }>) => Promise<unknown>
  /** 戌狗交易所实际爆仓 1 小时桶（R5 爆仓）。未接为 undefined。 */
  readLiquidationBars?: (input: Readonly<{ asset: 'btc' | 'eth'; asOf: string }>) => Promise<unknown>
  /** 该版冻结快照（R3 的「冻结日程」从 facts 取，不重新取日历）。 */
  getSnapshot?: (id: string) => Readonly<{ facts?: readonly unknown[] }> | undefined
  /** 可监听读数的当前已确认读数（只认注册表 + 原主读口；读不到返回 undefined）。 */
  readConfirmedReading?: (reading: WatchableReadingRef, asOf: string) => Promise<ConfirmedReading | undefined>
  repository?: VerdictWatchRepository
  requestGroupCorrection?: (
    eventGroupId: string,
    triggerKey?: string,
    moduleId?: string,
    retryOfRunId?: string,
    triggeredEventKey?: string
  ) => Promise<unknown>
  notifyVerdictInvalidated: (input: Readonly<{
    revision: RecordRevision
    instrument: InstrumentVerdict
    event: Readonly<{
      recordId: string; version: number; instrument: VerdictInstrument; horizon: '24h'
      conditionIndex: number; triggeredAt: string; confirmation: 'quote' | '1h-close' | 'utc-day-close' | 'reading'
      closeAt?: string; observedAt: string; observedValue: number; sourceId: string
    }>
    timeZone: string
  }>) => Promise<unknown>
  notifyIntradayAlert: (input: Readonly<{
    revision: RecordRevision
    review: IntradayReview
    anomalies: readonly IntradayAnomaly[]
    timeZone: string
  }>) => Promise<unknown>
  log?: VerdictWatchLog
  /** 只给核对/回放：关掉入队时只写异动与复判行（默认入队）。 */
  enqueueReviews?: boolean
}>

export type VerdictWatchTickResult = Readonly<{
  now: string
  invalidated: readonly Readonly<{ recordId: string; version: number; instrument: VerdictInstrument; conditionIndex: number; inserted: boolean }>[]
  anomaliesInserted: number
  reviewsCreated: readonly string[]
  reviewsEnqueued: readonly string[]
  reviewsMarkedFailed: number
}>

/**
 * 建一个监听器实例：内存里只记「当前 1 小时收线已评估过」这类拍内水位（重启后由异常去重键兜底，
 * 重复读一次同一根收线不会产生第二条异动 / 复判）。
 */
export function createVerdictWatcher(deps: VerdictWatchDeps) {
  const lastCloseAttempt = new Map<string, Readonly<{ closeKey: string; complete: boolean }>>()
  const log: VerdictWatchLog = (level, event, fields) => { deps.log?.(level, event, fields) }
  const reviewSupport = createReviewSupport(deps, log)
  const frozenScheduleOf = createFrozenScheduleReader(deps.getSnapshot)

  return {
    async runTick(): Promise<VerdictWatchTickResult> {
      const now = deps.now()
      const nowMs = Date.parse(now)
      if (!Number.isFinite(nowMs)) {
        return { now, invalidated: [], anomaliesInserted: 0, reviewsCreated: [], reviewsEnqueued: [], reviewsMarkedFailed: 0 }
      }
      const timeZone = deps.timeZone()
      const revisions = latestRevisions(deps.store)
      const active = revisions.filter((revision) => isActiveRevision(revision, nowMs))
      const activeKeys = new Set(active.map((revision) => `${revision.recordId}|${revision.version}`))
      const runs = deps.repository?.listRuns?.() ?? []
      // 到期 / 被新版取代的旧版：监听停止，求值行不再保留（技术契约 §3.4）。
      const allRevisions = deps.store.listRevisionsOutcome()
      if (allRevisions.state === 'available') {
        for (const revision of allRevisions.revisions) {
          if (!activeKeys.has(`${revision.recordId}|${revision.version}`)) {
            deps.store.clearInvalidationChecks(revision.recordId, revision.version)
          }
        }
      }

      // 复判对账：失败/取消/已成功但没写回复判 → 记 failed；有运行行不重复入队；无运行行的补入队（只限仍在监听的版本）。
      const reconciled = await reviewSupport.reconcileReviews({ revisions, activeKeys, runs })
      const reviewEnqueued: string[] = [...reconciled.enqueued]
      const markedFailed = reconciled.markedFailed

      // 失效阶段与价格异动共用同一份同源 1h 收盘读取（不装第二个同源价实现）。
      const { closedPriceOf, livePriceOf } = createPriceReaders(deps)
      const { invalidatedResults, invalidatedInstruments } = await runInvalidationPhase({
        deps, active, now, nowMs, timeZone, closedPriceOf, livePriceOf
      })

      const { anomaliesInserted, newlyDetected } = await runIntradayPhase({
        deps, active, invalidatedInstruments, now, nowMs, closedPriceOf, lastCloseAttempt,
        anomalyListOf: reviewSupport.anomalyListOf,
        frozenScheduleOf
      })
      void newlyDetected

      // 同拍合并 / 建复判 / 入队：以异常 createdAt 为同一时点；同拍有市场级触发就并成一次覆盖全部标的。
      const reviewsCreated: string[] = []
      for (const revision of active) {
        const unattached = reviewSupport.refreshAnomalyList(revision.recordId, revision.version)
          .filter((anomaly) => anomaly.reviewId === undefined)
        if (unattached.length === 0) continue
        const byCreatedAt = new Map<string, IntradayAnomaly[]>()
        for (const anomaly of unattached) {
          const list = byCreatedAt.get(anomaly.createdAt) ?? []
          list.push(anomaly)
          byCreatedAt.set(anomaly.createdAt, list)
        }
        for (const [createdAt, anomalies] of byCreatedAt) {
          const marketAnomalies = anomalies.filter((anomaly) => anomaly.asset === 'market')
          const groups: Array<{ assetScope: VerdictInstrument | 'market'; anomalies: IntradayAnomaly[] }> = []
          if (marketAnomalies.length > 0) {
            groups.push({ assetScope: 'market', anomalies })
          } else {
            for (const asset of ['btc', 'eth'] as const) {
              const scoped = anomalies.filter((anomaly) => anomaly.asset === asset)
              if (scoped.length > 0) groups.push({ assetScope: asset, anomalies: scoped })
            }
          }
          for (const group of groups) {
            const reviewTriggerKey = `${group.assetScope}:${createdAt}`
            const existingReview = reviewSupport.reviewListOf(revision.recordId, revision.version)
              .find((entry) => entry.assetScope === group.assetScope && entry.triggerKey === reviewTriggerKey)
            const review = reviewSupport.ensureReview({
              recordId: revision.recordId,
              version: revision.version,
              assetScope: group.assetScope,
              reviewTriggerKey,
              createdAt,
              anomalyIds: group.anomalies.map((anomaly) => anomaly.anomalyId),
              now
            })
            if (existingReview === undefined) {
              reviewsCreated.push(review.reviewId)
              const queued = await reviewSupport.ensureEnqueue(review)
              if (queued) reviewEnqueued.push(review.reviewId)
            } else if (review.status === 'pending') {
              const groupId = intradayEventGroupIdOf(review.reviewId)
              const hasRun = runs.some((entry) => entry.eventGroupId === groupId
                || entry.triggerEventKey === intradayTriggerEventKeyOf(review.reviewId))
              if (!hasRun) {
                const queued = await reviewSupport.ensureEnqueue(review)
                if (queued) reviewEnqueued.push(review.reviewId)
              }
            }
          }
        }
      }

      return {
        now,
        invalidated: invalidatedResults,
        anomaliesInserted,
        reviewsCreated,
        reviewsEnqueued: [...new Set(reviewEnqueued)],
        reviewsMarkedFailed: markedFailed
      }
    }
  }
}
