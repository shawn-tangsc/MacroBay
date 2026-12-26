/**
 * 酉鸡读口：记录 / 版本 / 失效读口 / 往期分页（从 marketOpenReadPorts 抽出，行为不变）。
 */
import type { IntradayReview, InvalidationCheck, InvalidationEvent, RecordRevision, VerdictStatus } from '../contracts/verdictRecord'
import { marketOpenRecordIdOf, verdictStatusOf } from '../contracts/verdictRecord'
import {
  compareRecords, decodeCursor, encodeCursor, horizon24hOf, recordScheduledMsOf,
  type Cursor, type MarketOpenIntradayReviewView, type MarketOpenReadingSourceView, type MarketOpenRecordRow, type MarketOpenSlotStatus
} from './marketOpenReadPortsModel'
import { UNREADABLE_MISSING_STORE, UNREADABLE_STORE_READ, readPortNow, readPortRuns, readPortStore, readPortTimeZone } from './marketOpenReadPortsState'

export async function queryMarketOpenRecord(input: Readonly<{ recordId: string }>): Promise<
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
    const store = readPortStore()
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
 }

export async function queryMarketOpenRevision(input: Readonly<{ recordId: string; version: number }>): Promise<
    | { state: 'available'; revision: RecordRevision; invalidations: readonly InvalidationEvent[]; invalidationChecks: readonly InvalidationCheck[]; intradayReviews: readonly IntradayReview[] }
    | { state: 'missing' }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = readPortStore()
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
 }

export async function queryMarketOpenPreviousRevision(input: Readonly<{ recordId: string; version: number }>): Promise<
    | { state: 'available'; revision: RecordRevision }
    | { state: 'none' }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = readPortStore()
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
 }

export async function listMarketOpenRecords(input: Readonly<{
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
    const store = readPortStore()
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
    const now = readPortNow()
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
 }

export async function queryMarketOpenVerdicts(input: Readonly<{ from?: string; to?: string; recordId?: string }> = {}): Promise<
    | { state: 'available'; revisions: readonly RecordRevision[]; invalidations: readonly InvalidationEvent[] }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = readPortStore()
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
 }

export async function queryMarketOpenNextVersion(input: Readonly<{ recordId: string }>): Promise<
    | { state: 'available'; version: number }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = readPortStore()
    if (store === undefined) return UNREADABLE_MISSING_STORE
    return { state: 'available', version: store.nextVersionOf(input.recordId) }
 }

export async function queryMarketOpenPreviousForNewRevision(input: Readonly<{ recordId: string }>): Promise<
    | { state: 'available'; revision: RecordRevision }
    | { state: 'none' }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = readPortStore()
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
 }
