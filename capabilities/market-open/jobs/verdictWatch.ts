/**
 * 酉鸡 · 失效监听 + 盘中异动规则检测（同一拍；0 次模型调用）。
 *
 * 失效阶段：只监听最新已发布版本里有 24 小时判断（非今天不判断）的标的；价格类按条件里的
 * `confirmation` 用共享 `evaluateTradeCondition`（1h-close 只在 UTC 整点收线后判、quote 逐拍、
 * utc-day-close 只在 UTC 日线收后判）；未收线 / 读不到为 `undetermined` 不当失效；
 * `above`/`below` 含边界；最早命中先赢（同拍多条件命中取最小 conditionIndex），一条判断至多一条
 * 失效事件与一条通知；命中后停监该只。
 *
 * 异动阶段：规则先筛（R1/R2/R3/R5；R4 未接不启用），只在新数据上评估；只对今天最新已发布版本里
 * 有 24 小时判断、未失效、未到期、未被新版取代的标的；同拍同标的（或市场级）多条规则合并成
 * 一次复判；去重 `(recordId, version, asset, rule, triggerKey, ruleVersion)`；不设每日上限 / 冷却；
 * 命中后建事件组并按 `market-open.intraday-review` 入队一次；失败由对账记状态、不自动重试不推。
 */
import { createHash } from 'node:crypto'

import {
  evaluateTradeCondition,
  type PriceConfirmation as TradePriceConfirmation,
  type TradeCondition,
  type TradeConditionContext
} from '@capabilities/event-trade/browser'
import type { PriceFailureReason } from '@capabilities/shared-contracts'

import type {
  IntradayAnomaly,
  IntradayCheckCategory,
  IntradayReview,
  InstrumentVerdict,
  InvalidationCondition,
  RecordRevision,
  ResolvedInvalidation,
  VerdictInstrument
} from '../contracts/verdictRecord'
import { verdictExpiresAtOf } from '../contracts/verdictRecord'
import {
  MARKET_OPEN_INTRADAY_REVIEW_TRIGGER_KEY,
  intradayEventGroupIdOf,
  intradayTriggerEventKeyOf
} from '../contracts/triggerKeys'
import {
  INTRADAY_ANOMALY_RULES_VERSION,
  INTRADAY_LIQUIDATION_SAMPLE_POLICY,
  INTRADAY_R1_MIN_RETURN_FORMULA,
  INTRADAY_R5_THRESHOLD_PERCENT
} from '../contracts/anomalyRules'
import type { MarketOpenVerdictStore, MarketOpenListOutcome } from '../store/marketOpenVerdictStore'
import { conditionTriggerPhraseOf, observedValueLabelOf } from '../contracts/conditionSentence'
import type { ConfirmedReading, WatchableReadingRef } from './watchableReadingReaders'

const HOUR_MS = 60 * 60 * 1_000
const DAY_MS = 24 * HOUR_MS
const INTRADAY_RULE_VERSION = INTRADAY_ANOMALY_RULES_VERSION
const CALENDAR_METRICS = new Set(['scheduled-at', 'scheduled-date', 'event-name', 'importance'])

export type VerdictWatchLog = (
  level: 'info' | 'warn' | 'error',
  event: string,
  fields?: Readonly<Record<string, unknown>>
) => void

export type ClosedPriceReading =
  | Readonly<{ ok: true; price: number; observedAt: string; sourceId?: string }>
  | Readonly<{ ok: false; reason: PriceFailureReason }>

export type LivePriceReading =
  | Readonly<{ ok: true; price: number; observedAt?: string }>
  | Readonly<{ ok: false; reason: PriceFailureReason }>

export type VerdictWatchRunRow = Readonly<{
  id: string
  eventGroupId: string
  triggerEventKey?: string | null
  status: string
  failureCode?: string | null
}>

export type VerdictWatchRepository = Readonly<{
  listRuns?: () => readonly VerdictWatchRunRow[]
  getEventGroup?: (id: string) => unknown
  appendEventGroup?: (group: unknown) => void
}>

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

type Capture = { value: number; observedAt: string; sourceId: string }

function rowsOrThrow<T>(outcome: MarketOpenListOutcome<T>): readonly T[] {
  if (outcome.state === 'unreadable') throw new Error('market-open-store-read-failed')
  return outcome.rows
}

function sha1Hex(text: string): string {
  return createHash('sha1').update(text).digest('hex')
}

function canonicalUtc(ms: number): string {
  return new Date(ms).toISOString()
}

function dueCloseMsOf(confirmation: '1h-close' | 'utc-day-close', nowMs: number): number {
  return confirmation === '1h-close' ? Math.floor(nowMs / HOUR_MS) * HOUR_MS : Math.floor(nowMs / DAY_MS) * DAY_MS
}

function latestRevisions(store: MarketOpenVerdictStore): readonly RecordRevision[] {
  const outcome = store.listRevisionsOutcome()
  if (outcome.state !== 'available') return []
  const latest = new Map<string, RecordRevision>()
  for (const revision of outcome.revisions) {
    const existing = latest.get(revision.recordId)
    if (existing === undefined || revision.version > existing.version) latest.set(revision.recordId, revision)
  }
  return [...latest.values()]
}

function main24hOf(instrument: InstrumentVerdict) {
  return instrument.horizons.find((horizon) => horizon.horizon === '24h')
}

function isActiveRevision(revision: RecordRevision, nowMs: number): boolean {
  const publishedMs = Date.parse(revision.publishedAt)
  if (!Number.isFinite(publishedMs)) return false
  if (nowMs < publishedMs) return false
  for (const instrument of revision.instruments) {
    const main = main24hOf(instrument)
    if (main === undefined) continue
    const expiresMs = Date.parse(main.expiresAt)
    if (Number.isFinite(expiresMs) && nowMs < expiresMs) return true
  }
  return false
}

function levelsOf(instrument: InstrumentVerdict): Readonly<{
  above: Readonly<{ price: number }> | null
  below: Readonly<{ price: number }> | null
  startPrice?: number
}> {
  return {
    above: instrument.keyLevels.above === null ? null : { price: instrument.keyLevels.above.price },
    below: instrument.keyLevels.below === null ? null : { price: instrument.keyLevels.below.price },
    ...(instrument.startPrice === undefined ? {} : { startPrice: instrument.startPrice })
  }
}

function resolvePriceLevelOf(
  instrument: InstrumentVerdict,
  resolved: ResolvedInvalidation,
  levelRef: string
): number | undefined {
  if (typeof resolved.resolvedLevel === 'number' && Number.isFinite(resolved.resolvedLevel)) return resolved.resolvedLevel
  if (levelRef === 'start-price') return instrument.startPrice
  if (levelRef === '24h-high' || levelRef === '7d-high' || levelRef === 'prior-high') return instrument.keyLevels.above?.price
  if (levelRef === '24h-low' || levelRef === '7d-low' || levelRef === 'prior-low') return instrument.keyLevels.below?.price
  return undefined
}

function tradeConditionOf(condition: InvalidationCondition): TradeCondition {
  if (condition.kind === 'price') {
    return {
      kind: 'price',
      instrument: condition.instrument,
      comparator: condition.comparator,
      levelRef: condition.levelRef as never,
      confirmation: condition.confirmation as TradePriceConfirmation
    }
  }
  const reading = `${condition.reading.capability}:${condition.reading.metric}:${condition.reading.subject}`
  if (condition.kind === 'reading-level') {
    return { kind: 'reading-level', reading, comparator: condition.comparator, level: condition.level }
  }
  return { kind: 'reading-change', reading, comparator: condition.comparator, delta: condition.delta }
}

function conditionConfirmationOf(condition: InvalidationCondition): 'quote' | '1h-close' | 'utc-day-close' | 'reading' {
  return condition.kind === 'price' ? condition.confirmation : 'reading'
}

interface AnomalyCandidate {
  recordId: string
  version: number
  ruleId: 'R1' | 'R2' | 'R3' | 'R5'
  ruleVersion: string
  asset: VerdictInstrument | 'market'
  triggerKey: string
  closeAt?: string
  observedAt?: string
  observedValue?: number
  threshold?: string
  facts: Readonly<Record<string, unknown>>
  createdAt: string
}

function anomalyOf(candidate: AnomalyCandidate, anomalyId: string): IntradayAnomaly {
  const dedupeKey = [
    candidate.recordId,
    `v${candidate.version}`,
    candidate.asset,
    candidate.ruleId,
    candidate.triggerKey,
    candidate.ruleVersion
  ].join('|')
  return {
    anomalyId,
    recordId: candidate.recordId,
    version: candidate.version,
    ruleId: candidate.ruleId,
    ruleVersion: candidate.ruleVersion,
    asset: candidate.asset,
    triggerKey: candidate.triggerKey,
    dedupeKey,
    createdAt: candidate.createdAt,
    ...(candidate.closeAt === undefined ? {} : { closeAt: candidate.closeAt }),
    ...(candidate.observedAt === undefined ? {} : { observedAt: candidate.observedAt }),
    ...(candidate.observedValue === undefined ? {} : { observedValue: candidate.observedValue }),
    ...(candidate.threshold === undefined ? {} : { threshold: candidate.threshold }),
    facts: candidate.facts
  }
}

function anomalyIdOf(dedupeKey: string): string {
  return `mi-ia-${sha1Hex(dedupeKey).slice(0, 24)}`
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function parseNumberText(value: string): number | undefined {
  const cleaned = value.replace(/[%％,\s]/gu, '')
  if (cleaned === '') return undefined
  const parsed = Number(cleaned)
  return Number.isFinite(parsed) ? parsed : undefined
}

function percentileValue(sortedAsc: readonly number[], fraction: number): number | undefined {
  if (sortedAsc.length === 0) return undefined
  const index = Math.min(sortedAsc.length - 1, Math.max(0, Math.ceil(fraction * sortedAsc.length) - 1))
  return sortedAsc[index]
}

/**
 * 建一个监听器实例：内存里只记「当前 1 小时收线已评估过」这类拍内水位（重启后由异常去重键兜底，
 * 重复读一次同一根收线不会产生第二条异动 / 复判）。
 */
export function createVerdictWatcher(deps: VerdictWatchDeps) {
  const lastCloseAttempt = new Map<string, Readonly<{ closeKey: string; complete: boolean }>>()
  const anomalyLists = new Map<string, readonly IntradayAnomaly[]>()
  const reviewLists = new Map<string, readonly IntradayReview[]>()
  const snapshotCache = new Map<string, ReturnType<NonNullable<VerdictWatchDeps['getSnapshot']>> | null>()

  function log(level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>): void {
    deps.log?.(level, event, fields)
  }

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

  function frozenScheduleOf(revision: RecordRevision): readonly Readonly<{
    name: string
    scheduledAt?: string
    scheduledDate?: string
    high: boolean
  }>[] | undefined {
    const snapshotId = revision.snapshot.id
    let snapshot = snapshotCache.get(snapshotId)
    if (snapshot === undefined) {
      const read = deps.getSnapshot?.(snapshotId)
      snapshot = read ?? null
      snapshotCache.set(snapshotId, snapshot)
    }
    if (snapshot === null || !Array.isArray(snapshot.facts)) return undefined
    const groups = new Map<string, { name?: string; scheduledAt?: string; scheduledDate?: string; importance?: string }>()
    for (const raw of snapshot.facts) {
      if (raw === null || typeof raw !== 'object') continue
      const fact = raw as Record<string, unknown>
      if (fact.domain !== 'macro' || typeof fact.metric !== 'string' || !CALENDAR_METRICS.has(fact.metric)) continue
      const key = typeof fact.evidenceRefId === 'string' && fact.evidenceRefId !== ''
        ? fact.evidenceRefId
        : (typeof fact.factId === 'string' ? fact.factId : '')
      if (key === '') continue
      const group = groups.get(key) ?? {}
      const value = fact.value
      if (fact.metric === 'event-name' && typeof value === 'string' && value.trim() !== '') group.name = value.trim()
      else if (fact.metric === 'importance' && typeof value === 'string') group.importance = value
      else if (fact.metric === 'scheduled-at' && typeof value === 'string' && Number.isFinite(Date.parse(value))) group.scheduledAt = value
      else if (fact.metric === 'scheduled-date' && typeof value === 'string') group.scheduledDate = value
      if (group.name === undefined && typeof fact.subjectLabel === 'string' && fact.subjectLabel.trim() !== '') {
        group.name = fact.subjectLabel.trim()
      }
      groups.set(key, group)
    }
    const publishedMs = Date.parse(revision.publishedAt)
    const expiresMs = publishedMs + DAY_MS
    const events: Array<Readonly<{ name: string; scheduledAt?: string; scheduledDate?: string; high: boolean }>> = []
    for (const group of groups.values()) {
      if (group.name === undefined) continue
      const high = group.importance === 'high'
      const scheduledMs = group.scheduledAt === undefined ? undefined : Date.parse(group.scheduledAt)
      const inWindow = scheduledMs !== undefined && Number.isFinite(scheduledMs)
        ? scheduledMs > publishedMs && scheduledMs <= expiresMs
        : group.scheduledDate !== undefined
          && group.scheduledDate >= revision.publishedAt.slice(0, 10)
          && group.scheduledDate <= new Date(expiresMs).toISOString().slice(0, 10)
      if (!inWindow) continue
      events.push({
        name: group.name,
        high,
        ...(group.scheduledAt === undefined ? {} : { scheduledAt: group.scheduledAt }),
        ...(group.scheduledDate === undefined ? {} : { scheduledDate: group.scheduledDate })
      })
    }
    return events
  }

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
      const reconciled = await reconcileReviews({ revisions, activeKeys, runs })
      const reviewEnqueued: string[] = [...reconciled.enqueued]
      let markedFailed = reconciled.markedFailed

      // 失效阶段与价格异动共用同一份同源 1h 收盘读取（不装第二个同源价实现）。
      const closedCache = new Map<string, Promise<ClosedPriceReading>>()
      const closedPriceOf = (instrument: InstrumentVerdict, closeAt: string): Promise<ClosedPriceReading> => {
        const key = `${instrument.instrument}|${instrument.priceBasis.kind}|${instrument.priceBasis.sourceId}|${closeAt}`
        const cached = closedCache.get(key)
        if (cached !== undefined) return cached
        const promise = deps.readClosedPrice(instrument.instrument, closeAt, instrument).catch((): ClosedPriceReading => ({ ok: false, reason: 'provider-unavailable' }))
        closedCache.set(key, promise)
        return promise
      }
      const liveCache = new Map<string, Promise<LivePriceReading>>()
      const livePriceOf = (instrument: InstrumentVerdict): Promise<LivePriceReading> => {
        const key = `${instrument.instrument}|${instrument.priceBasis.kind}|${instrument.priceBasis.sourceId}`
        const cached = liveCache.get(key)
        if (cached !== undefined) return cached
        const promise = deps.readLivePrice(instrument.instrument, instrument).catch((): LivePriceReading => ({ ok: false, reason: 'provider-unavailable' }))
        liveCache.set(key, promise)
        return promise
      }

      const invalidatedResults: Array<{ recordId: string; version: number; instrument: VerdictInstrument; conditionIndex: number; inserted: boolean }> = []
      const invalidatedInstruments = new Set<string>()
      for (const revision of active) {
        for (const instrument of revision.instruments) {
          const main = main24hOf(instrument)
          if (main === undefined || main.direction === 'no-call' || main.invalidation.length === 0) continue
          const key = `${revision.recordId}|${revision.version}|${instrument.instrument}`
          const existingEvents = rowsOrThrow(deps.store.listInvalidationEventsOutcome(revision.recordId, revision.version))
          if (existingEvents.some((event) => event.instrument === instrument.instrument)) {
            invalidatedInstruments.add(key)
            for (let conditionIndex = 0; conditionIndex < main.invalidation.length; conditionIndex += 1) {
              deps.store.clearInvalidationChecks(revision.recordId, revision.version, {
                instrument: instrument.instrument, horizon: '24h', conditionIndex
              })
            }
            continue
          }
          const checks = rowsOrThrow(deps.store.listInvalidationChecksOutcome(revision.recordId, revision.version))
          const publishedMs = Date.parse(revision.publishedAt)
          let hit: Readonly<{
            resolved: ResolvedInvalidation
            conditionIndex: number
            confirmation: 'quote' | '1h-close' | 'utc-day-close' | 'reading'
            triggeredAt: string
            closeAt?: string
            capture: Capture
          }> | undefined

          for (let conditionIndex = 0; conditionIndex < main.invalidation.length; conditionIndex += 1) {
            const resolved = main.invalidation[conditionIndex]!
            const condition = resolved.condition
            const windowEndMs = Date.parse(condition.windowEnd)
            if (Number.isFinite(windowEndMs) && nowMs > windowEndMs) {
              deps.store.clearInvalidationChecks(revision.recordId, revision.version, {
                instrument: instrument.instrument, horizon: '24h', conditionIndex
              })
              continue
            }
            const confirmation = conditionConfirmationOf(condition)
            const dueCloseMs = condition.kind === 'price' && condition.confirmation !== 'quote'
              ? dueCloseMsOf(condition.confirmation, nowMs)
              : undefined
            const dueClose = dueCloseMs === undefined ? undefined : canonicalUtc(Math.floor(dueCloseMs))
            const existingCheck = checks.find((check) => check.conditionIndex === conditionIndex)
            // 同一根 1h 收线已经判出 met/not-met 就不再读第二遍；undetermined 下一拍继续重试到有结果。
            if (dueClose !== undefined && existingCheck !== undefined
              && existingCheck.state !== 'undetermined' && existingCheck.observedAt === dueClose) {
              continue
            }
            if (dueCloseMs !== undefined && Number.isFinite(windowEndMs) && dueCloseMs > windowEndMs) continue

            let capture: Capture | undefined
            const tradeCondition = tradeConditionOf(condition)
            const context: TradeConditionContext = {
              resolvePriceLevel: (_instrument, levelRef) => resolvePriceLevelOf(instrument, resolved, levelRef),
              readLivePrice: async () => {
                const reading = await livePriceOf(instrument)
                if (!reading.ok) return { ok: false, reason: reading.reason }
                capture = {
                  value: reading.price,
                  observedAt: reading.observedAt ?? now,
                  sourceId: instrument.priceBasis.sourceId
                }
                return { ok: true, price: reading.price }
              },
              readClosedPrice: async (_instrument, closeAt) => {
                const reading = await closedPriceOf(instrument, closeAt)
                if (!reading.ok) return { ok: false, reason: reading.reason }
                capture = {
                  value: reading.price,
                  observedAt: reading.observedAt,
                  sourceId: reading.sourceId ?? instrument.priceBasis.sourceId
                }
                return { ok: true, price: reading.price, observedAt: reading.observedAt }
              },
              readReading: async () => {
                if (condition.kind === 'price' || deps.readConfirmedReading === undefined) {
                  return { ok: false, reasonCode: 'reading-missing' }
                }
                const reading = await deps.readConfirmedReading(condition.reading, now)
                if (reading === undefined) return { ok: false, reasonCode: 'reading-missing' }
                // 日频读数的 owner observedAt 可能是「所属交易日 00:00Z」而不是抓取时刻（macro-research 等）：
                // 当它在发布时刻之上没有更晚（observedAt <= publishedAt）但比发布时冻结的 baseline 更新一期时，
                // 由监听在首次看到该新期读数的时刻确认；否则发布当时的旧期读数永远不会被误当新读数。
                let effectiveObservedAt = reading.observedAt
                const rawMs = Date.parse(reading.observedAt)
                const activeMs = Date.parse(revision.publishedAt)
                const baselineMs = resolved.baseline?.observedAt === undefined ? Number.NaN : Date.parse(resolved.baseline.observedAt)
                if (Number.isFinite(rawMs) && Number.isFinite(activeMs) && rawMs <= activeMs
                  && Number.isFinite(baselineMs) && rawMs > baselineMs) {
                  effectiveObservedAt = now
                }
                capture = { value: reading.value, observedAt: effectiveObservedAt, sourceId: reading.sourceId }
                return { ok: true, value: reading.value, observedAt: effectiveObservedAt }
              },
              readingBaseline: () => (condition.kind === 'price' ? undefined : resolved.baseline?.value)
            }
            const outcome = await evaluateTradeCondition(tradeCondition, context, {
              evaluatedAt: now,
              activeFrom: revision.publishedAt
            })
            if (outcome.state === 'undetermined' && (outcome.reasonCode === 'close-not-yet' || outcome.reasonCode === 'reading-not-yet')) {
              // 未到确认时点（未收线 / 还没有新一期确认读数）是正常等待：不保存求值行，页面不显示「暂时查不到」。
              deps.store.clearInvalidationChecks(revision.recordId, revision.version, {
                instrument: instrument.instrument, horizon: '24h', conditionIndex
              })
              continue
            }
            if (outcome.state === 'met' && capture !== undefined) {
              hit = {
                resolved,
                conditionIndex,
                confirmation,
                triggeredAt: dueClose ?? capture.observedAt,
                ...(dueClose === undefined ? {} : { closeAt: dueClose }),
                capture
              }
              break
            }
            if (condition.kind !== 'price' && capture !== undefined && existingCheck !== undefined
              && existingCheck.state === outcome.state && existingCheck.observedAt === capture.observedAt) {
              continue
            }
            deps.store.recordInvalidationCheck({
              recordId: revision.recordId,
              version: revision.version,
              instrument: instrument.instrument,
              horizon: '24h',
              conditionIndex,
              state: outcome.state,
              ...(outcome.state === 'undetermined' ? { reasonCode: outcome.reasonCode } : {}),
              ...(dueClose !== undefined ? { observedAt: dueClose } : (capture === undefined ? {} : { observedAt: capture.observedAt })),
              checkedAt: now
            })
            void publishedMs
          }

          if (hit !== undefined) {
            const levels = levelsOf(instrument)
            const event = {
              recordId: revision.recordId,
              version: revision.version,
              instrument: instrument.instrument,
              horizon: '24h' as const,
              conditionIndex: hit.conditionIndex,
              triggeredAt: hit.triggeredAt,
              confirmation: hit.confirmation,
              ...(hit.closeAt === undefined ? {} : { closeAt: hit.closeAt }),
              observedAt: hit.capture.observedAt,
              observedValue: hit.capture.value,
              sourceId: hit.capture.sourceId,
              readable: {
                'zh-CN': {
                  condition: conditionTriggerPhraseOf(hit.resolved, levels, 'zh-CN'),
                  observed: observedValueLabelOf(hit.confirmation, hit.capture.value, 'zh-CN')
                },
                'en-US': {
                  condition: conditionTriggerPhraseOf(hit.resolved, levels, 'en-US'),
                  observed: observedValueLabelOf(hit.confirmation, hit.capture.value, 'en-US')
                }
              }
            }
            const writeOutcome = deps.store.appendInvalidationEvent(event)
            const inserted = writeOutcome === 'inserted'
            invalidatedResults.push({
              recordId: revision.recordId,
              version: revision.version,
              instrument: instrument.instrument,
              conditionIndex: hit.conditionIndex,
              inserted
            })
            invalidatedInstruments.add(key)
            for (let conditionIndex = 0; conditionIndex < main.invalidation.length; conditionIndex += 1) {
              deps.store.clearInvalidationChecks(revision.recordId, revision.version, {
                instrument: instrument.instrument, horizon: '24h', conditionIndex
              })
            }
            if (inserted) {
              await deps.notifyVerdictInvalidated({
                revision,
                instrument,
                event,
                timeZone
              }).catch(() => false)
            }
            continue
          }
          // 该版本已到期：清掉剩余的求值行（发出窗口已过）。
          for (const check of checks) {
            const resolved = main.invalidation[check.conditionIndex]
            if (resolved === undefined) continue
            const windowEndMs = Date.parse(resolved.condition.windowEnd)
            if (!Number.isFinite(windowEndMs) || nowMs > windowEndMs) {
              deps.store.clearInvalidationChecks(revision.recordId, revision.version, {
                instrument: instrument.instrument, horizon: '24h', conditionIndex: check.conditionIndex
              })
            }
          }
        }
      }

      // 异动阶段：只在出现新数据时评估（1 小时收线 / 一级发布 / 仓位新一期）；R4 未接不启用。
      let anomaliesInserted = 0
      const newlyDetected: IntradayAnomaly[] = []
      const percentileExtrasPromise: Promise<unknown | undefined> = deps.readPercentileExtras === undefined
        ? Promise.resolve(undefined)
        : deps.readPercentileExtras({ asOf: now }).catch(() => undefined)
      const macroReleasesCache = new Map<string, Promise<unknown | undefined>>()
      const macroReleasesOf = (revision: RecordRevision): Promise<unknown | undefined> => {
        if (deps.readMacroReleases === undefined) return Promise.resolve(undefined)
        const key = `${revision.recordId}|${revision.version}`
        const cached = macroReleasesCache.get(key)
        if (cached !== undefined) return cached
        const expiresAt = verdictExpiresAtOf(revision.publishedAt, '24h')
        const promise = deps.readMacroReleases({ from: revision.publishedAt, to: expiresAt, asOf: now }).catch(() => undefined)
        macroReleasesCache.set(key, promise)
        return promise
      }
      const liquidationCache = new Map<string, Promise<unknown | undefined>>()
      const liquidationOf = (asset: 'btc' | 'eth'): Promise<unknown | undefined> => {
        if (deps.readLiquidationBars === undefined) return Promise.resolve(undefined)
        const cached = liquidationCache.get(asset)
        if (cached !== undefined) return cached
        const promise = deps.readLiquidationBars({ asset, asOf: now }).catch(() => undefined)
        liquidationCache.set(asset, promise)
        return promise
      }

      for (const revision of active) {
        const publishedMs = Date.parse(revision.publishedAt)
        const expiresMs = publishedMs + DAY_MS
        const relevantInstruments = revision.instruments.filter((instrument) => {
          const main = main24hOf(instrument)
          return main !== undefined && main.direction !== 'no-call'
            && !invalidatedInstruments.has(`${revision.recordId}|${revision.version}|${instrument.instrument}`)
            && nowMs < Date.parse(main.expiresAt)
        })
        // 本版这一拍是否检查过哪些类别（不能拿失效求值行去猜；读侧直接读这条真实记录）。
        let macroUnchecked = true
        let priceUnchecked = false
        let positioningUnchecked = false
        if (relevantInstruments.length === 0) {
          deps.store.saveIntradayWatchStatus({
            recordId: revision.recordId, version: revision.version, checkedAt: now,
            uncheckedCategories: ['news']
          })
          continue
        }

        // R3 冻结日程（该版快照里的一级、接下来 24 小时、尚未发布日程）。
        const frozen = frozenScheduleOf(revision)
        if (frozen !== undefined) {
          const releasesResult = await macroReleasesOf(revision)
          if (releasesResult !== undefined) {
            const rows = (releasesResult as { state?: unknown; releases?: unknown }).state === 'available'
              && Array.isArray((releasesResult as { releases?: unknown }).releases)
              ? (releasesResult as { releases: readonly unknown[] }).releases
              : undefined
            if (rows !== undefined) {
              macroUnchecked = false
              for (const raw of rows) {
                if (raw === null || typeof raw !== 'object') continue
                const row = raw as Record<string, unknown>
                const importance = typeof row.importance === 'string' ? row.importance : undefined
                if (importance !== 'high') continue
                const title = typeof row.title === 'string' ? row.title : undefined
                if (title === undefined) continue
                const scheduledAt = typeof row.scheduledAt === 'string' ? row.scheduledAt : undefined
                const scheduledDate = typeof row.scheduledDate === 'string' ? row.scheduledDate : undefined
                const frozenEvent = (frozen ?? []).find((entry) =>
                  entry.high && entry.name === title
                  && (entry.scheduledAt !== undefined && scheduledAt !== undefined
                    ? entry.scheduledAt === scheduledAt
                    : (entry.scheduledDate !== undefined && scheduledDate !== undefined
                      ? entry.scheduledDate === scheduledDate
                      : entry.scheduledAt === undefined && entry.scheduledDate === undefined)))
                if (frozenEvent === undefined) continue
                const releaseStatus = typeof row.releaseStatus === 'string' ? row.releaseStatus : undefined
                if (releaseStatus !== undefined && releaseStatus !== 'published') continue
                const publishedAtState = row.publishedAt as Record<string, unknown> | undefined
                const releasePublishedAt = publishedAtState?.state === 'present' && typeof publishedAtState.value === 'string'
                  ? publishedAtState.value
                  : undefined
                if (releasePublishedAt === undefined && releaseStatus !== 'published') continue
                if (typeof releasePublishedAt === 'string') {
                  const releaseMs = Date.parse(releasePublishedAt)
                  if (!Number.isFinite(releaseMs) || releaseMs <= publishedMs || releaseMs > nowMs) continue
                }
                const measure = row.primaryMeasure as Record<string, unknown> | undefined
                const actualState = (measure?.actual ?? row.actual) as Record<string, unknown> | undefined
                const consensusState = (measure?.consensus ?? row.consensus) as Record<string, unknown> | undefined
                if (actualState?.state !== 'present' || typeof actualState.value !== 'string') continue
                if (consensusState?.state !== 'present' || typeof consensusState.value !== 'string') continue
                const actualText = actualState.value.trim()
                const consensusText = consensusState.value.trim()
                if (actualText === '' || consensusText === '') continue
                const actualNumber = parseNumberText(actualText)
                const consensusNumber = parseNumberText(consensusText)
                const differ = actualNumber !== undefined && consensusNumber !== undefined
                  ? actualNumber !== consensusNumber
                  : actualText !== consensusText
                if (!differ) continue
                const releaseKey = typeof row.releaseKey === 'string' && row.releaseKey !== ''
                  ? row.releaseKey
                  : `${title}|${scheduledAt ?? scheduledDate ?? ''}`
                const observedAt = releasePublishedAt ?? now
                const candidate: AnomalyCandidate = {
                  recordId: revision.recordId,
                  version: revision.version,
                  ruleId: 'R3',
                  ruleVersion: INTRADAY_RULE_VERSION,
                  asset: 'market',
                  triggerKey: `release:${releaseKey}`,
                  observedAt,
                  observedValue: actualNumber,
                  threshold: `consensus!=${consensusText}`,
                  facts: {
                    releaseKey,
                    title,
                    actual: actualText,
                    consensus: consensusText,
                    ...(scheduledAt === undefined ? {} : { scheduledAt }),
                    ...(scheduledDate === undefined ? {} : { scheduledDate })
                  },
                  createdAt: now
                }
                const dedupeKey = [candidate.recordId, `v${candidate.version}`, candidate.asset, candidate.ruleId, candidate.triggerKey, candidate.ruleVersion].join('|')
                const anomaly = anomalyOf(candidate, anomalyIdOf(dedupeKey))
                const outcome = deps.store.appendIntradayAnomaly(anomaly)
                if (outcome === 'inserted') {
                  anomaliesInserted += 1
                  newlyDetected.push(anomaly)
                } else if (outcome === 'existing') {
                  const existing = anomalyListOf(revision.recordId, revision.version).find((entry) => entry.dedupeKey === dedupeKey)
                  if (existing !== undefined && existing.reviewId === undefined) newlyDetected.push(existing)
                }
              }
            }
          }
        }

        // R1 / R2：每根 1 小时收线上同一标的的多条价格规则合并。
        const currentCloseKey = canonicalUtc(Math.floor(nowMs / HOUR_MS) * HOUR_MS)
        for (const instrument of relevantInstruments) {
          const watchKey = `${revision.recordId}|${revision.version}|${instrument.instrument}`
          const lastAttempt = lastCloseAttempt.get(watchKey)
          if (lastAttempt !== undefined && lastAttempt.closeKey === currentCloseKey && lastAttempt.complete) continue
          if (Date.parse(currentCloseKey) <= publishedMs || nowMs >= expiresMs) continue
          const main = main24hOf(instrument)!
          const above = instrument.keyLevels.above
          const below = instrument.keyLevels.below
          const sigma = instrument.sigma20d.value
          const r1Enabled = main.direction !== 'no-call' && sigma !== null && sigma > 0
          const r2Enabled = above !== null || below !== null
          if (!r1Enabled && !r2Enabled) {
            lastCloseAttempt.set(watchKey, { closeKey: currentCloseKey, complete: true })
            continue
          }
          const current = await closedPriceOf(instrument, currentCloseKey)
          if (!current.ok) {
            priceUnchecked = true
            lastCloseAttempt.set(watchKey, { closeKey: currentCloseKey, complete: false })
            continue
          }
          const previousCloseKey = canonicalUtc(Date.parse(currentCloseKey) - HOUR_MS)
          let complete = true
          if (r1Enabled) {
            const previous = await closedPriceOf(instrument, previousCloseKey)
            if (!previous.ok) {
              priceUnchecked = true
              complete = false
            } else if (previous.price > 0 && current.price > 0) {
              const ret = current.price / previous.price - 1
              const threshold = (INTRADAY_R1_MIN_RETURN_FORMULA.sigmaMultiplier * sigma!) / Math.sqrt(INTRADAY_R1_MIN_RETURN_FORMULA.hoursPerDay)
              if (Math.abs(ret) >= threshold) {
                const direction = ret >= 0 ? 'up' : 'down'
                const candidate: AnomalyCandidate = {
                  recordId: revision.recordId,
                  version: revision.version,
                  ruleId: 'R1',
                  ruleVersion: INTRADAY_RULE_VERSION,
                  asset: instrument.instrument,
                  triggerKey: currentCloseKey,
                  closeAt: currentCloseKey,
                  observedAt: current.observedAt,
                  observedValue: ret,
                  threshold: `|r|>=${threshold}`,
                  facts: {
                    close: current.price,
                    previousClose: previous.price,
                    returnPct: ret * 100,
                    direction,
                    sigma20d: sigma!,
                    thresholdReturn: threshold
                  },
                  createdAt: now
                }
                const dedupeKey = [candidate.recordId, `v${candidate.version}`, candidate.asset, candidate.ruleId, candidate.triggerKey, candidate.ruleVersion].join('|')
                const anomaly = anomalyOf(candidate, anomalyIdOf(dedupeKey))
                const outcome = deps.store.appendIntradayAnomaly(anomaly)
                if (outcome === 'inserted') {
                  anomaliesInserted += 1
                  newlyDetected.push(anomaly)
                } else if (outcome === 'existing') {
                  const existing = anomalyListOf(revision.recordId, revision.version).find((entry) => entry.dedupeKey === dedupeKey)
                  if (existing !== undefined && existing.reviewId === undefined) newlyDetected.push(existing)
                }
              }
            }
          }
          if (r2Enabled) {
            const sides: Array<'above' | 'below'> = []
            if (above !== null && current.price >= above.price) sides.push('above')
            if (below !== null && current.price <= below.price) sides.push('below')
            for (const side of sides) {
              const level = side === 'above' ? above! : below!
              const candidate: AnomalyCandidate = {
                recordId: revision.recordId,
                version: revision.version,
                ruleId: 'R2',
                ruleVersion: INTRADAY_RULE_VERSION,
                asset: instrument.instrument,
                triggerKey: currentCloseKey,
                closeAt: currentCloseKey,
                observedAt: current.observedAt,
                observedValue: current.price,
                threshold: side === 'above' ? `>=${level.price}` : `<=${level.price}`,
                facts: {
                  close: current.price,
                  level: level.price,
                  side,
                  levelBasis: level.basis
                },
                createdAt: now
              }
              const dedupeKey = [candidate.recordId, `v${candidate.version}`, candidate.asset, candidate.ruleId, candidate.triggerKey, candidate.ruleVersion].join('|')
              const anomaly = anomalyOf(candidate, anomalyIdOf(dedupeKey))
              const outcome = deps.store.appendIntradayAnomaly(anomaly)
              if (outcome === 'inserted') {
                anomaliesInserted += 1
                newlyDetected.push(anomaly)
              } else if (outcome === 'existing') {
                const existing = anomalyListOf(revision.recordId, revision.version).find((entry) => entry.dedupeKey === dedupeKey)
                if (existing !== undefined && existing.reviewId === undefined) newlyDetected.push(existing)
              }
            }
          }
          lastCloseAttempt.set(watchKey, { closeKey: currentCloseKey, complete })
        }

        // R5 分位（只认当时新一期读数；以读数自身 observedAt / 源期次作触发键，同一期不重复触发；stale 不判）。
        const percentileExtras = await percentileExtrasPromise
        const percentileBlock = (percentileExtras as { percentiles?: Record<string, unknown> } | undefined)?.percentiles
        if (percentileBlock === undefined || percentileBlock.state !== 'available') positioningUnchecked = true
        if (percentileBlock !== undefined && percentileBlock.state === 'available') {
          for (const instrument of relevantInstruments) {
            const assetReading = percentileBlock[instrument.instrument] as Record<string, unknown> | undefined
            if (assetReading?.state !== 'available' || assetReading.stale === true) {
              positioningUnchecked = true
              continue
            }
            const value = assetReading.value as Record<string, unknown> | undefined
            if (value === undefined || value === null || typeof value !== 'object') continue
            const observedAtRaw = typeof assetReading.observedAt === 'string' && Number.isFinite(Date.parse(assetReading.observedAt))
              ? new Date(Date.parse(assetReading.observedAt)).toISOString()
              : undefined
            const periodByMetric = assetReading.periodByMetric !== undefined
              && assetReading.periodByMetric !== null
              && typeof assetReading.periodByMetric === 'object'
              ? assetReading.periodByMetric as Record<string, unknown>
              : undefined
            const metricLabels: Readonly<Record<string, string>> = {
              fundingRatePercentile: 'fundingRatePercentile',
              openInterestChange4hPercentile: 'openInterestChange4hPercentile',
              openInterestChange24hPercentile: 'openInterestChange24hPercentile',
              ratioTopPositionsPercentile: 'ratioTopPositionsPercentile'
            }
            const numbers: Record<string, number> = {}
            const hits: Array<{ metric: string; value: number; side: 'high' | 'low'; period: string }> = []
            for (const metric of Object.keys(metricLabels)) {
              const reading = finiteNumber(value[metric])
              if (reading === undefined) continue
              numbers[metric] = reading
              const side = reading >= INTRADAY_R5_THRESHOLD_PERCENT.highPercentile
                ? 'high' as const
                : reading <= INTRADAY_R5_THRESHOLD_PERCENT.lowPercentile ? 'low' as const : undefined
              if (side === undefined) continue
              // 读数自身有逐指标期次（生产装配从原主序列补）；没有逐指标期次时用读数 observedAt 作期次。
              const rawPeriod = periodByMetric !== undefined ? periodByMetric[metric] : observedAtRaw
              if (typeof rawPeriod !== 'string' || !Number.isFinite(Date.parse(rawPeriod))) continue
              const period = new Date(Date.parse(rawPeriod)).toISOString()
              if (Date.parse(period) <= publishedMs) continue
              hits.push({ metric, value: reading, side, period })
            }
            if (hits.length === 0) continue
            const ordered = [...hits].sort((left, right) => left.metric.localeCompare(right.metric))
            const triggerKey = `percentiles:${instrument.instrument}:${ordered.map((hit) => `${hit.metric}@${hit.period}`).join('|')}`
            const observedAt = ordered.map((hit) => hit.period).sort()[ordered.length - 1]!
            const highHits = ordered.filter((hit) => hit.side === 'high')
            const observedValue = highHits.length > 0
              ? Math.max(...highHits.map((hit) => hit.value))
              : Math.min(...ordered.map((hit) => hit.value))
            const candidate: AnomalyCandidate = {
              recordId: revision.recordId,
              version: revision.version,
              ruleId: 'R5',
              ruleVersion: INTRADAY_RULE_VERSION,
              asset: instrument.instrument,
              triggerKey,
              observedAt,
              observedValue,
              threshold: ordered.map((hit) => `${hit.metric}${hit.side === 'high' ? `>=${INTRADAY_R5_THRESHOLD_PERCENT.highPercentile}` : `<=${INTRADAY_R5_THRESHOLD_PERCENT.lowPercentile}`}`).join(';'),
              facts: {
                ...numbers,
                hitMetrics: ordered.map((hit) => hit.metric).join(',')
              },
              createdAt: now
            }
            const dedupeKey = [candidate.recordId, `v${candidate.version}`, candidate.asset, candidate.ruleId, candidate.triggerKey, candidate.ruleVersion].join('|')
            const anomaly = anomalyOf(candidate, anomalyIdOf(dedupeKey))
            const outcome = deps.store.appendIntradayAnomaly(anomaly)
            if (outcome === 'inserted') {
              anomaliesInserted += 1
              newlyDetected.push(anomaly)
            } else if (outcome === 'existing') {
              const existing = anomalyListOf(revision.recordId, revision.version).find((entry) => entry.dedupeKey === dedupeKey)
              if (existing !== undefined && existing.reviewId === undefined) newlyDetected.push(existing)
            }
          }
        }

        // R5 实际爆仓 1h 桶（只读交易所实际强平；不拿估算清算带冒充）。
        for (const instrument of relevantInstruments) {
          const segment = await liquidationOf(instrument.instrument)
          if (segment === undefined || segment === null || typeof segment !== 'object') {
            positioningUnchecked = true
            continue
          }
          const result = segment as Record<string, unknown>
          if (result.state !== 'available' || result.stale === true) {
            positioningUnchecked = true
            continue
          }
          if (!Array.isArray(result.value)) {
            positioningUnchecked = true
            continue
          }
          const bars = result.value
            .map((raw) => {
              if (raw === null || typeof raw !== 'object') return undefined
              const bar = raw as Record<string, unknown>
              const bucketAt = typeof bar.bucketAt === 'string' ? bar.bucketAt : undefined
              const longUsd = finiteNumber(bar.longUsd)
              const shortUsd = finiteNumber(bar.shortUsd)
              if (bucketAt === undefined || longUsd === undefined || shortUsd === undefined) return undefined
              const parsed = Date.parse(bucketAt)
              if (!Number.isFinite(parsed)) return undefined
              return { bucketAt, bucketMs: parsed, totalUsd: longUsd + shortUsd, longUsd, shortUsd }
            })
            .filter((entry): entry is NonNullable<typeof entry> => entry !== undefined)
            .sort((left, right) => left.bucketMs - right.bucketMs)
          if (bars.length === 0) {
            positioningUnchecked = true
            continue
          }
          const latest = bars[bars.length - 1]!
          if (latest.bucketMs <= publishedMs || latest.bucketMs > nowMs) continue
          const minHistoryMs = latest.bucketMs - INTRADAY_LIQUIDATION_SAMPLE_POLICY.windowHours * HOUR_MS
          const history = bars
            .filter((bar) => bar.bucketMs < latest.bucketMs && bar.bucketMs >= minHistoryMs)
            .map((bar) => bar.totalUsd)
            .filter((value) => Number.isFinite(value))
          if (history.length < INTRADAY_LIQUIDATION_SAMPLE_POLICY.minimumHistoryBuckets) {
            positioningUnchecked = true
            continue
          }
          const sorted = [...history].sort((left, right) => left - right)
          const p99 = percentileValue(sorted, INTRADAY_R5_THRESHOLD_PERCENT.liquidationPercentile / 100)
          if (p99 === undefined || latest.totalUsd < p99) continue
          const candidate: AnomalyCandidate = {
            recordId: revision.recordId,
            version: revision.version,
            ruleId: 'R5',
            ruleVersion: INTRADAY_RULE_VERSION,
            asset: instrument.instrument,
            triggerKey: `liquidation:${latest.bucketAt}`,
            observedAt: latest.bucketAt,
            observedValue: latest.totalUsd,
            threshold: `p99>=${p99}`,
            facts: {
              liquidationTotalUsd: latest.totalUsd,
              liquidationLongUsd: latest.longUsd,
              liquidationShortUsd: latest.shortUsd,
              liquidationP99Usd: p99,
              liquidationSampleCount: history.length,
              bucketAt: latest.bucketAt
            },
            createdAt: now
          }
          const dedupeKey = [candidate.recordId, `v${candidate.version}`, candidate.asset, candidate.ruleId, candidate.triggerKey, candidate.ruleVersion].join('|')
          const anomaly = anomalyOf(candidate, anomalyIdOf(dedupeKey))
          const outcome = deps.store.appendIntradayAnomaly(anomaly)
          if (outcome === 'inserted') {
            anomaliesInserted += 1
            newlyDetected.push(anomaly)
          } else if (outcome === 'existing') {
            const existing = anomalyListOf(revision.recordId, revision.version).find((entry) => entry.dedupeKey === dedupeKey)
            if (existing !== undefined && existing.reviewId === undefined) newlyDetected.push(existing)
          }
        }
        // 记下这一拍对该版真实检查到哪：页面据此说「到 HH:mm 检查过」/「{类别}没检查」。
        const uncheckedCategories: IntradayCheckCategory[] = []
        if (priceUnchecked) uncheckedCategories.push('price')
        if (macroUnchecked) uncheckedCategories.push('macro')
        if (positioningUnchecked) uncheckedCategories.push('positioning')
        uncheckedCategories.push('news')
        deps.store.saveIntradayWatchStatus({
          recordId: revision.recordId, version: revision.version, checkedAt: now, uncheckedCategories
        })
      }

      // 同拍合并 / 建复判 / 入队：以异常 createdAt 为同一时点；同拍有市场级触发就并成一次覆盖全部标的。
      const reviewsCreated: string[] = []
      for (const revision of active) {
        const unattached = refreshAnomalyList(revision.recordId, revision.version)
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
            const existingReview = reviewListOf(revision.recordId, revision.version)
              .find((entry) => entry.assetScope === group.assetScope && entry.triggerKey === reviewTriggerKey)
            const review = ensureReview({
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
              const queued = await ensureEnqueue(review)
              if (queued) reviewEnqueued.push(review.reviewId)
            } else if (review.status === 'pending') {
              const groupId = intradayEventGroupIdOf(review.reviewId)
              const hasRun = runs.some((entry) => entry.eventGroupId === groupId
                || entry.triggerEventKey === intradayTriggerEventKeyOf(review.reviewId))
              if (!hasRun) {
                const queued = await ensureEnqueue(review)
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
