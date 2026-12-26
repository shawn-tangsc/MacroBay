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
  ReadingsBlock,
  RecordRevision,
  VerdictStatus
} from '../contracts/verdictRecord'
import { verdictStatusOf } from '../contracts/verdictRecord'
import type { MarketOpenVerdictStore } from '../store/marketOpenVerdictStore'

let configuredStore: MarketOpenVerdictStore | undefined
let configuredNow: () => string = () => new Date().toISOString()

export function configureMarketOpenReadPorts(input: Readonly<{
  store?: MarketOpenVerdictStore | undefined
  now?: () => string
}> | undefined): void {
  configuredStore = input?.store
  configuredNow = input?.now ?? (() => new Date().toISOString())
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

const INSTRUMENT_ORDER: Readonly<Record<'btc' | 'eth', number>> = Object.freeze({ btc: 0, eth: 1 })

type Cursor = Readonly<{ scheduledFor: string; recordId: string; instrument: 'btc' | 'eth' }>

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
    return {
      state: 'available',
      revision: outcome.revision,
      invalidations: store.listInvalidationEvents(input.recordId, input.version),
      invalidationChecks: store.listInvalidationChecks(input.recordId, input.version),
      intradayReviews: store.listIntradayReviews(input.recordId, input.version)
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
    const cursor = input.cursor === undefined ? undefined : decodeCursor(input.cursor)
    if (input.cursor !== undefined && cursor === null) return { state: 'unreadable', reasonCode: 'invalid-cursor' }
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
      const invalidatedInstruments = new Set(
        store.listInvalidationEvents(revision.recordId, revision.version)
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
    const invalidations = all.revisions.flatMap((revision) =>
      store.listInvalidationEvents(revision.recordId, revision.version)
    )
    return { state: 'available', revisions: all.revisions, invalidations }
  },

  async queryMarketOpenInvalidationChecks(input: Readonly<{ recordId: string; version: number }>): Promise<
    | { state: 'available'; checks: readonly InvalidationCheck[] }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = configuredStore
    if (store === undefined) return UNREADABLE_MISSING_STORE
    return { state: 'available', checks: store.listInvalidationChecks(input.recordId, input.version) }
  },

  async queryMarketOpenIntradayReviews(input: Readonly<{ recordId: string; version: number }>): Promise<
    | { state: 'available'; count: number; anomalies: readonly IntradayAnomaly[]; reviews: readonly MarketOpenIntradayReviewView[] }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = configuredStore
    if (store === undefined) return UNREADABLE_MISSING_STORE
    const anomalies = store.listIntradayAnomalies(input.recordId, input.version)
    const reviews = store.listIntradayReviews(input.recordId, input.version)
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
    return { state: 'available', count: anomalies.length, anomalies, reviews: views }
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
