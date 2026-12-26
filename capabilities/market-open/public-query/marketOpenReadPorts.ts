/**
 * 酉鸡 · market-open 进程内读口（技术契约 §4.2 + 实现计划 §3.1）。
 *
 * 只读、不触发采集、不返回草稿；三态分开：`available` / `missing` / `none` / `unreadable`。
 * 状态（待核对 / 已失效 / 已到期）按 `verdictStatusOf` 读侧派生，不落表。
 * 读口对象供产品读模型（殿开发）与 retrospect（午马）经 `readPorts.get('market-open')` 消费。
 */
import type {
  ChartSeriesBlock,
  IntradayAnomaly,
  IntradayReview,
  IntradayReviewOutput,
  InvalidationCheck,
  InvalidationEvent,
  ReadingFactSource,
  ReadingsBlock,
  RecordRevision,
  VerdictStatus
} from '../contracts/verdictRecord'
import { marketOpenRecordIdOf, verdictStatusOf } from '../contracts/verdictRecord'
import { wallClockAt } from '@platform/time/timeZoneClock'
import { MARKET_OPEN_DAILY_OPEN_TRIGGER_KEY } from '../contracts/triggerKeys'
import { dailyOpenInstantOfLocalDay } from '../jobs/dailyOpenSlot'
import { marketOpenSchedulePolicy } from '../jobs/sessionSlotSchedule'
import { reviewIdOfIntradayRun } from '../contracts/triggerKeys'
import type { MarketOpenVerdictStore } from '../store/marketOpenVerdictStore'

export type MarketOpenSlotRun = Readonly<{
  triggerKey: string
  status: string
  queuedAt: string
  failureCode?: string | null
  failureDetailCode?: string | null
}>

export type MarketOpenSlotStatus = Readonly<{
  scheduledFor: string
  state: 'not-due' | 'running' | 'retrying' | 'published' | 'failed' | 'missed'
  recordId?: string
  latestVersion?: number
  failureCode?: string
  retry?: Readonly<{ attempt: number; nextAt?: string }>
}>

let configuredStore: MarketOpenVerdictStore | undefined
let configuredNow: () => string = () => new Date().toISOString()
let configuredTimeZone: () => string = () => 'UTC'
let configuredRuns: (() => readonly MarketOpenSlotRun[]) | undefined

export function configureMarketOpenReadPorts(input: Readonly<{
  store?: MarketOpenVerdictStore | undefined
  now?: () => string
  timeZone?: () => string
  repository?: Readonly<{ listRuns?: () => readonly MarketOpenSlotRun[] }> | undefined
}> | undefined): void {
  configuredStore = input?.store
  configuredNow = input?.now ?? (() => new Date().toISOString())
  configuredTimeZone = input?.timeZone ?? (() => 'UTC')
  configuredRuns = input?.repository?.listRuns === undefined ? undefined : () => input.repository!.listRuns!()
}

export function marketOpenReadPortsConfigured(): boolean {
  return configuredStore !== undefined
}

const UNREADABLE_MISSING_STORE = Object.freeze({ state: 'unreadable' as const, reasonCode: 'store-unconfigured' })
const UNREADABLE_STORE_READ = Object.freeze({ state: 'unreadable' as const, reasonCode: 'store-read-failed' })

export type MarketOpenRecordRow = Readonly<{
  recordId: string
  version: number
  scheduledFor: string
  publishedAt: string
  manualRefresh: boolean
  instrument: 'btc' | 'eth'
  direction: 'bullish' | 'bearish' | 'range' | 'no-call'
  allocation: 'less' | 'normal' | 'more' | null
  status: VerdictStatus
  noCallReason: RecordRevision['instruments'][number]['horizons'][number]['noCallReason']
}>

export type MarketOpenIntradayReviewView = Readonly<{
  reviewId: string
  recordId: string
  version: number
  triggerKey: string
  assetScope: 'btc' | 'eth' | 'market'
  analysisRunId: string | null
  status: IntradayReview['status']
  failureCode?: string
  output?: IntradayReviewOutput
  dataCutoff?: string
  triggeredAt: string
  createdAt: string
  completedAt?: string
  anomalies: readonly IntradayAnomaly[]
}>

/** 引用出处解析结果（`readingRefs` → 冻结读数名 / 来源 / 数据截至）；解析不到明确标缺，不编。 */
export type MarketOpenReadingSourceView =
  | Readonly<{
    state: 'resolved'
    ref: string
    factRef: string
    group: ReadingFactSource['group']
    metric: string
    subject: string
    owner?: string
    sourceId: string
    sourceLabel?: string
    observedAt?: string
  }>
  | Readonly<{ state: 'missing'; ref: string; reasonCode: 'reading-source-not-frozen' }>

const INSTRUMENT_ORDER: Readonly<Record<'btc' | 'eth', number>> = Object.freeze({ btc: 0, eth: 1 })

type Cursor = Readonly<{ scheduledFor: string; recordId: string; instrument: 'btc' | 'eth' }>

function slotDedupeDayOfInstant(instant: string): string {
  const ms = Date.parse(instant)
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : ''
}

function encodeCursor(row: Pick<MarketOpenRecordRow, 'scheduledFor' | 'recordId' | 'instrument'>): string {
  return Buffer.from(JSON.stringify([row.scheduledFor, row.recordId, row.instrument]), 'utf8').toString('base64url')
}

function decodeCursor(cursor: string): Cursor | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (!Array.isArray(parsed) || parsed.length !== 3) return null
    const [scheduledFor, recordId, instrument] = parsed
    if (typeof scheduledFor !== 'string' || typeof recordId !== 'string') return null
    if (instrument !== 'btc' && instrument !== 'eth') return null
    return { scheduledFor, recordId, instrument }
  } catch {
    return null
  }
}

/** 往期行排序：scheduledFor 倒序 → recordId 倒序 → instrument（btc 先）。 */
function compareRecords(left: Pick<MarketOpenRecordRow, 'scheduledFor' | 'recordId' | 'instrument'>, right: Pick<MarketOpenRecordRow, 'scheduledFor' | 'recordId' | 'instrument'>): number {
  const leftMs = Date.parse(left.scheduledFor)
  const rightMs = Date.parse(right.scheduledFor)
  if (leftMs !== rightMs) return rightMs - leftMs
  if (left.recordId !== right.recordId) return left.recordId < right.recordId ? 1 : -1
  return INSTRUMENT_ORDER[left.instrument] - INSTRUMENT_ORDER[right.instrument]
}

/** 从记录 id（`zodiac-rooster:open08:<UTC 日>`）推出该档计划时刻 UTC 00:00 的毫秒；认不出返回 undefined。 */
function recordScheduledMsOf(recordId: string): number | undefined {
  const match = /^zodiac-rooster:open08:(\d{4}-\d{2}-\d{2})$/u.exec(recordId)
  if (match === null) return undefined
  // 08:00 是读者时区墙上时刻，跨时区换算不进记录 id；只用它的 UTC 日界比较先后（同日不同时区不互相顶）。
  const utcDayMs = Date.UTC(Number(match[1]!.slice(0, 4)), Number(match[1]!.slice(5, 7)) - 1, Number(match[1]!.slice(8, 10)))
  return Number.isFinite(utcDayMs) ? utcDayMs : undefined
}

const horizon24hOf = (revision: RecordRevision, instrument: 'btc' | 'eth') =>
  revision.instruments.find((entry) => entry.instrument === instrument)
    ?.horizons.find((horizon) => horizon.horizon === '24h')

const marketOpenReadPortsObject = Object.freeze({
  async queryMarketOpenRecord(input: Readonly<{ recordId: string }>): Promise<
    | { state: 'available'; record: Readonly<{
      recordId: string
      slotKey: string
      scheduledFor: string
      latestPublishedVersion: number
      versions: readonly Readonly<{ version: number; slotKey: string; publishedAt: string; scheduledFor: string; manualRefresh: boolean }>[]
    }> }
    | { state: 'missing' }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = configuredStore
    if (store === undefined) return UNREADABLE_MISSING_STORE
    const outcome = store.versionsOfOutcome(input.recordId)
    if (outcome.state === 'unreadable') return UNREADABLE_STORE_READ
    if (outcome.versions.length === 0) return { state: 'missing' }
    const latest = outcome.versions[outcome.versions.length - 1]!
    return {
      state: 'available',
      record: {
        recordId: input.recordId,
        slotKey: latest.slotKey,
        scheduledFor: latest.scheduledFor,
        latestPublishedVersion: latest.version,
        versions: outcome.versions
      }
    }
  },

  async queryMarketOpenRevision(input: Readonly<{ recordId: string; version: number }>): Promise<
    | { state: 'available'; revision: RecordRevision; invalidations: readonly InvalidationEvent[]; invalidationChecks: readonly InvalidationCheck[]; intradayReviews: readonly IntradayReview[] }
    | { state: 'missing' }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = configuredStore
    if (store === undefined) return UNREADABLE_MISSING_STORE
    const outcome = store.readRevisionOutcome(input.recordId, input.version)
    if (outcome.state === 'unreadable') return UNREADABLE_STORE_READ
    if (outcome.state === 'missing') return { state: 'missing' }
    const events = store.listInvalidationEventsOutcome(input.recordId, input.version)
    const checks = store.listInvalidationChecksOutcome(input.recordId, input.version)
    const reviews = store.listIntradayReviewsOutcome(input.recordId, input.version)
    if (events.state === 'unreadable' || checks.state === 'unreadable' || reviews.state === 'unreadable') {
      return UNREADABLE_STORE_READ
    }
    return {
      state: 'available',
      revision: outcome.revision,
      invalidations: events.rows,
      invalidationChecks: checks.rows,
      intradayReviews: reviews.rows
    }
  },

  async queryMarketOpenPreviousRevision(input: Readonly<{ recordId: string; version: number }>): Promise<
    | { state: 'available'; revision: RecordRevision }
    | { state: 'none' }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = configuredStore
    if (store === undefined) return UNREADABLE_MISSING_STORE
    const current = store.readRevisionOutcome(input.recordId, input.version)
    if (current.state === 'unreadable') return UNREADABLE_STORE_READ
    if (current.state === 'missing') return { state: 'unreadable', reasonCode: 'revision-missing' }
    if (input.version > 1) {
      const previousOutcome = store.readRevisionOutcome(input.recordId, input.version - 1)
      if (previousOutcome.state === 'unreadable') return UNREADABLE_STORE_READ
      return previousOutcome.state === 'available'
        ? { state: 'available', revision: previousOutcome.revision }
        : { state: 'unreadable', reasonCode: 'previous-missing' }
    }
    const all = store.listRevisionsOutcome()
    if (all.state === 'unreadable') return UNREADABLE_STORE_READ
    const currentMs = Date.parse(current.revision.scheduledFor)
    const earlier = all.revisions.filter((entry) => Date.parse(entry.scheduledFor) < currentMs)
    if (earlier.length === 0) return { state: 'none' }
    const latestScheduledMs = Math.max(...earlier.map((entry) => Date.parse(entry.scheduledFor)))
    const previousDay = earlier.filter((entry) => Date.parse(entry.scheduledFor) === latestScheduledMs)
    const previous = previousDay[previousDay.length - 1]!
    return { state: 'available', revision: previous }
  },

  async listMarketOpenRecords(input: Readonly<{
    from?: string
    to?: string
    instrument?: 'btc' | 'eth'
    direction?: 'bullish' | 'bearish' | 'range' | 'no-call'
    status?: VerdictStatus
    cursor?: string
    limit?: number
  }>): Promise<
    | { state: 'available'; rows: readonly MarketOpenRecordRow[]; nextCursor?: string }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = configuredStore
    if (store === undefined) return UNREADABLE_MISSING_STORE
    let cursor: Cursor | undefined
    if (input.cursor !== undefined) {
      const decoded = decodeCursor(input.cursor)
      if (decoded === null) return { state: 'unreadable', reasonCode: 'invalid-cursor' }
      cursor = decoded
    }
    const all = store.listRevisionsOutcome()
    if (all.state === 'unreadable') return UNREADABLE_STORE_READ

    const latestByRecord = new Map<string, RecordRevision>()
    for (const revision of all.revisions) {
      const existing = latestByRecord.get(revision.recordId)
      if (existing === undefined || revision.version > existing.version) latestByRecord.set(revision.recordId, revision)
    }
    const fromMs = input.from === undefined ? undefined : Date.parse(input.from)
    const toMs = input.to === undefined ? undefined : Date.parse(input.to)
    const now = configuredNow()
    const rows: MarketOpenRecordRow[] = []
    for (const revision of latestByRecord.values()) {
      const scheduledMs = Date.parse(revision.scheduledFor)
      if (fromMs !== undefined && Number.isFinite(fromMs) && scheduledMs < fromMs) continue
      if (toMs !== undefined && Number.isFinite(toMs) && scheduledMs >= toMs) continue
      const eventOutcome = store.listInvalidationEventsOutcome(revision.recordId, revision.version)
      if (eventOutcome.state === 'unreadable') return UNREADABLE_STORE_READ
      const invalidatedInstruments = new Set(
        eventOutcome.rows
          .filter((event) => event.horizon === '24h')
          .map((event) => event.instrument)
      )
      for (const instrumentVerdict of revision.instruments) {
        const instrument = instrumentVerdict.instrument
        if (input.instrument !== undefined && instrument !== input.instrument) continue
        const main = instrumentVerdict.horizons.find((horizon) => horizon.horizon === '24h')
        if (main === undefined) continue
        if (input.direction !== undefined && main.direction !== input.direction) continue
        const status = verdictStatusOf({
          expiresAt: main.expiresAt,
          invalidated: invalidatedInstruments.has(instrument),
          now
        })
        if (input.status !== undefined && status !== input.status) continue
        rows.push({
          recordId: revision.recordId,
          version: revision.version,
          scheduledFor: revision.scheduledFor,
          publishedAt: revision.publishedAt,
          manualRefresh: revision.manualRefresh === true,
          instrument,
          direction: main.direction,
          allocation: main.allocation,
          status,
          noCallReason: main.noCallReason
        })
      }
    }
    rows.sort(compareRecords)
    const afterCursor = cursor === undefined ? rows : rows.filter((row) => compareRecords(row, cursor) > 0)
    const limit = input.limit === undefined || !Number.isInteger(input.limit) || input.limit < 1
      ? 20
      : Math.min(100, input.limit)
    const page = afterCursor.slice(0, limit)
    const hasMore = afterCursor.length > page.length
    const last = page[page.length - 1]
    return {
      state: 'available',
      rows: page,
      ...(hasMore && last !== undefined ? { nextCursor: encodeCursor(last) } : {})
    }
  },

  /** 给午马（retrospect）复盘用：按 scheduledFor 窗读所有版本 + 每条失效事件。只读、分页交给调用方。 */
  async queryMarketOpenVerdicts(input: Readonly<{ from?: string; to?: string; recordId?: string }> = {}): Promise<
    | { state: 'available'; revisions: readonly RecordRevision[]; invalidations: readonly InvalidationEvent[] }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = configuredStore
    if (store === undefined) return UNREADABLE_MISSING_STORE
    const all = store.listRevisionsOutcome(input)
    if (all.state === 'unreadable') return UNREADABLE_STORE_READ
    const invalidations: InvalidationEvent[] = []
    for (const revision of all.revisions) {
      const events = store.listInvalidationEventsOutcome(revision.recordId, revision.version)
      if (events.state === 'unreadable') return UNREADABLE_STORE_READ
      invalidations.push(...events.rows)
    }
    return { state: 'available', revisions: all.revisions, invalidations }
  },

  async queryMarketOpenInvalidationChecks(input: Readonly<{ recordId: string; version: number }>): Promise<
    | { state: 'available'; checks: readonly InvalidationCheck[] }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = configuredStore
    if (store === undefined) return UNREADABLE_MISSING_STORE
    const outcome = store.listInvalidationChecksOutcome(input.recordId, input.version)
    return outcome.state === 'unreadable' ? UNREADABLE_STORE_READ : { state: 'available', checks: outcome.rows }
  },

  async queryMarketOpenIntradayReviews(input: Readonly<{ recordId: string; version: number }>): Promise<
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
    const store = configuredStore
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
  },

  /**
   * 今日槽位状态（产品读模型 today 要用：区分「还没出 / 进行中·再试 / 没出来」）：
   * 每个读者本地日的 08:00 档一条。published 由判断记录 store 的最新已发布版本派生；
   * running / retrying / failed / missed 由 `schedule.daily.open` 的运行行（08:00–10:00 窗口）派生。
   */
  async queryMarketOpenSlotStatus(input: Readonly<{ from: string; to: string }>): Promise<
    | { state: 'available'; slots: readonly MarketOpenSlotStatus[] }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = configuredStore
    if (store === undefined) return UNREADABLE_MISSING_STORE
    const fromMs = Date.parse(input.from)
    const toMs = Date.parse(input.to)
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return { state: 'unreadable', reasonCode: 'invalid-window' }
    const timeZone = configuredTimeZone()
    const nowIso = configuredNow()
    const nowMs = Date.parse(nowIso)
    const runs = configuredRuns?.() ?? []
    const dailyRuns = runs.filter((run) => run.triggerKey === MARKET_OPEN_DAILY_OPEN_TRIGGER_KEY)
    const localDays = new Map<string, { year: number; month: number; day: number }>()
    for (let ms = fromMs - 2 * 86_400_000; ms <= toMs + 2 * 86_400_000; ms += 86_400_000) {
      const wall = wallClockAt(ms, timeZone)
      if (wall === null) continue
      const key = `${wall.year}-${String(wall.month).padStart(2, '0')}-${String(wall.day).padStart(2, '0')}`
      if (!localDays.has(key)) localDays.set(key, { year: wall.year, month: wall.month, day: wall.day })
    }
    const slots: MarketOpenSlotStatus[] = []
    for (const day of localDays.values()) {
      const instant = dailyOpenInstantOfLocalDay(day, timeZone)
      if (instant === null) continue
      if (instant.atMs < fromMs || instant.atMs > toMs) continue
      const recordId = marketOpenRecordIdOf(slotDedupeDayOfInstant(instant.at))
      const recordOutcome = store.versionsOfOutcome(recordId)
      if (recordOutcome.state === 'unreadable') return UNREADABLE_STORE_READ
      if (recordOutcome.versions.length > 0) {
        const latest = recordOutcome.versions[recordOutcome.versions.length - 1]!
        slots.push({ scheduledFor: instant.at, state: 'published', recordId, latestVersion: latest.version })
        continue
      }
      const windowRuns = dailyRuns.filter((run) => {
        const ms = Date.parse(run.queuedAt)
        return Number.isFinite(ms) && ms >= instant.atMs && ms < instant.atMs + marketOpenSchedulePolicy.dailyCutoffAfterMs
      })
      const inFlight = windowRuns.some((run) => run.status === 'queued' || run.status === 'running')
      const attempts = windowRuns.length
      const cutoffAt = instant.atMs + marketOpenSchedulePolicy.dailyCutoffAfterMs
      if (inFlight) {
        slots.push({ scheduledFor: instant.at, state: 'running' })
        continue
      }
      if (nowMs >= cutoffAt) {
        if (attempts === 0) {
          slots.push({ scheduledFor: instant.at, state: 'missed' })
        } else {
          const last = windowRuns[windowRuns.length - 1]!
          slots.push({
            scheduledFor: instant.at, state: 'failed',
            failureCode: last.failureCode ?? last.failureDetailCode ?? 'analysis-failed'
          })
        }
        continue
      }
      if (attempts >= marketOpenSchedulePolicy.dailyAttemptOffsetsMs.length) {
        const last = windowRuns[windowRuns.length - 1]!
        slots.push({
          scheduledFor: instant.at, state: 'failed',
          failureCode: last.failureCode ?? last.failureDetailCode ?? 'analysis-failed'
        })
        continue
      }
      if (attempts > 0) {
        const nextOffset = marketOpenSchedulePolicy.dailyAttemptOffsetsMs[attempts] ?? 0
        slots.push({
          scheduledFor: instant.at, state: 'retrying',
          retry: { attempt: attempts, nextAt: new Date(instant.atMs + nextOffset).toISOString() }
        })
        continue
      }
      // 尚未有第一次运行行：到点后是「进行中/等待首跑」，不显示「正在自动再试（第 0 次）」。
      slots.push({ scheduledFor: instant.at, state: nowMs < instant.atMs ? 'not-due' : 'running' })
    }
    slots.sort((left, right) => Date.parse(left.scheduledFor) - Date.parse(right.scheduledFor))
    return { state: 'available', slots }
  },

  /** 发布路径用：即将发布的下一个版本号（空记录从 1 起）。 */
  async queryMarketOpenNextVersion(input: Readonly<{ recordId: string }>): Promise<
    | { state: 'available'; version: number }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = configuredStore
    if (store === undefined) return UNREADABLE_MISSING_STORE
    return { state: 'available', version: store.nextVersionOf(input.recordId) }
  },

  /**
   * 快照/发布路径用「上一次判断」：即将发布的这一版该和谁比——
   * 同一条记录已有已发布版本 → 它的最新版（手动刷新第 N+1 版比第 N 版）；
   * 否则 → 上一日最新记录的最新版（次日 08:00 比昨天）；没有就是 none。
   * 参数 `recordId` 是即将发布的记录 id（`marketOpenRecordIdOf(UTC 日)`）。
   */
  async queryMarketOpenPreviousForNewRevision(input: Readonly<{ recordId: string }>): Promise<
    | { state: 'available'; revision: RecordRevision }
    | { state: 'none' }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = configuredStore
    if (store === undefined) return UNREADABLE_MISSING_STORE
    const latest = store.latestRevisionOf(input.recordId)
    if (latest !== undefined) return { state: 'available', revision: latest }
    const all = store.listRevisionsOutcome()
    if (all.state === 'unreadable') return UNREADABLE_STORE_READ
    // 当前记录还没有版本：本次是 v1，比上一日（scheduledFor 早于今天这一档）的最新记录最新版。
    const todayMs = recordScheduledMsOf(input.recordId)
    if (todayMs === undefined) return { state: 'none' }
    const earlier = all.revisions.filter((entry) => Date.parse(entry.scheduledFor) < todayMs)
    if (earlier.length === 0) return { state: 'none' }
    const latestMs = Math.max(...earlier.map((entry) => Date.parse(entry.scheduledFor)))
    const day = earlier.filter((entry) => Date.parse(entry.scheduledFor) === latestMs)
    return { state: 'available', revision: day[day.length - 1]! }
  },

  /**
   * 盘中复判快照/落库用：从运行行的 triggerEventKey（优先）或 eventGroupId 解出 reviewId，
   * 读回复判条目、关联异动事实与它所挂的原始版本（recordId/version）。认不出就是 missing。
   */
  async queryMarketOpenIntradayReviewForRun(input: Readonly<{ triggerEventKey?: string | null; eventGroupId?: string | null }>): Promise<
    | { state: 'available'; review: IntradayReview; anomalies: readonly IntradayAnomaly[]; revision: RecordRevision }
    | { state: 'missing' }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = configuredStore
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
  },

  async queryMarketOpenReadings(input: Readonly<{ recordId: string; version: number }>): Promise<
    | { state: 'available'; readings: ReadingsBlock }
    | { state: 'missing' }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = configuredStore
    if (store === undefined) return UNREADABLE_MISSING_STORE
    const outcome = store.readReadingsBlockOutcome(input.recordId, input.version)
    if (outcome.state === 'unreadable') return UNREADABLE_STORE_READ
    if (outcome.state === 'missing') return { state: 'missing' }
    return { state: 'available', readings: outcome.block }
  },

  /**
   * 引用出处解析：把该版 `why / counterEvidence / flipConditions / changeSinceLast / transmission`
   * 里冻结的 fact 句柄（`readingRefs`）解析成冻结读数名（metric/subject，按展示层词表出中英）、
   * 原主能力 `owner`、归属读数卡 `group`、来源 `sourceId/sourceLabel` 与数据截至 `observedAt`。
   * 只读该版冻结的读数块；解析不到的 ref 明确标 `missing`（不编来源）。
   */
  async queryMarketOpenReadingSources(input: Readonly<{ recordId: string; version: number; refs: readonly string[] }>): Promise<
    | { state: 'available'; sources: readonly MarketOpenReadingSourceView[] }
    | { state: 'missing' }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = configuredStore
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
  },

  async queryMarketOpenChartSeries(input: Readonly<{ recordId: string; version: number }>): Promise<
    | { state: 'available'; charts: ChartSeriesBlock }
    | { state: 'missing' }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = configuredStore
    if (store === undefined) return UNREADABLE_MISSING_STORE
    const outcome = store.readChartSeriesBlockOutcome(input.recordId, input.version)
    if (outcome.state === 'unreadable') return UNREADABLE_STORE_READ
    if (outcome.state === 'missing') return { state: 'missing' }
    return { state: 'available', charts: outcome.block }
  }
})

export const marketOpenReadPorts = marketOpenReadPortsObject
export type MarketOpenReadPorts = typeof marketOpenReadPortsObject
