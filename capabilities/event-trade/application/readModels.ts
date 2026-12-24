/**
 * 事件交易 · 读模型（辰龙技术契约 §9.4 / §9.5）：当前建议、记录、详情、首页结论卡。
 *
 * 只读 store 已发布的版本与核对行；状态 / outcome / Brier 在这里一处派生，不写回 revision。
 */
import { usEquitySymbols } from '@capabilities/market-watch'

import type {
  CurrentEventTradeItem,
  CurrentEventTradesView,
  EventTradeDetailView,
  EventTradeQuote,
  EventTradeRecordRow,
  EventTradeRecordsView,
  EventTradeReviewRecord,
  EventTradeRevision,
  HomeEventTradeConclusionCard
} from '../contracts/eventTradeRecords'
import type { EventTradeInstrument } from '../contracts/assetConfig'
import type { EventTradeStore } from '../store/eventTradeStore'
import { brierScore, summarizeOutcomes } from './scoring'
import { readLiveInstrumentPrice } from './instrumentPriceReader'

let configuredStore: EventTradeStore | undefined

export function configureEventTradeStore(store: EventTradeStore | undefined): void {
  configuredStore = store
}

/** 发布路径 / 接收端共用的已接线 store（未接线回 undefined，由调用方回 not-wired）。 */
export function configuredEventTradeStore(): EventTradeStore | undefined {
  return configuredStore
}

function instrumentRank(instrument: EventTradeInstrument): number {
  if (instrument === 'btc') return 0
  if (instrument === 'eth') return 1
  return 2 + usEquitySymbols.indexOf(instrument)
}

function latestRevisions(revisions: readonly EventTradeRevision[]): readonly EventTradeRevision[] {
  const map = new Map<string, EventTradeRevision>()
  for (const revision of revisions) {
    const previous = map.get(revision.recordId)
    if (previous === undefined || revision.version > previous.version) map.set(revision.recordId, revision)
  }
  return [...map.values()]
}

function latestReviewsByRecord(reviews: readonly EventTradeReviewRecord[]): ReadonlyMap<string, EventTradeReviewRecord> {
  const map = new Map<string, EventTradeReviewRecord>()
  for (const review of reviews) {
    const key = `${review.recordId}:${review.version}`
    const previous = map.get(key)
    if (previous === undefined || review.attempt > previous.attempt) map.set(key, review)
  }
  return map
}

function reviewKey(recordId: string, version: number): string {
  return `${recordId}:${version}`
}

function isCanonicalTime(value: string): boolean {
  return Number.isFinite(Date.parse(value))
}

function currentItems(asOf: string, revisions: readonly EventTradeRevision[], reviews: readonly EventTradeReviewRecord[]): readonly CurrentEventTradeItem[] {
  const at = Date.parse(asOf)
  if (!Number.isFinite(at)) return []
  const reviewMap = latestReviewsByRecord(reviews)
  return latestRevisions(revisions)
    .filter((revision) => revision.expiryDueAt > asOf && !reviewMap.has(reviewKey(revision.recordId, revision.version)))
    .sort((left, right) => {
      if (left.expiryDueAt !== right.expiryDueAt) return left.expiryDueAt < right.expiryDueAt ? -1 : 1
      if (left.publishedAt !== right.publishedAt) return left.publishedAt > right.publishedAt ? -1 : 1
      return instrumentRank(left.instrument) - instrumentRank(right.instrument) || left.recordId.localeCompare(right.recordId)
    })
    .map((revision) => Object.freeze({
      recordId: revision.recordId,
      version: revision.version,
      eventName: revision.eventName,
      eventSourceType: revision.eventSourceType,
      action: revision.action,
      instrument: revision.instrument,
      instrumentKind: revision.instrumentKind,
      directionProbability: revision.directionProbability,
      directionProbabilityBasis: revision.directionProbabilityBasis,
      confidence: revision.confidence,
      confidenceBasis: revision.confidenceBasis,
      allocation: revision.allocation,
      stop: revision.stop,
      priceBasis: revision.priceBasis,
      entry: revision.entry,
      publishedAt: revision.publishedAt,
      expiresAt: revision.expiryDueAt
    }))
}

function readStore(): Readonly<{ revisions: readonly EventTradeRevision[]; reviews: readonly EventTradeReviewRecord[] }> | undefined {
  if (configuredStore === undefined) return undefined
  const revisions = configuredStore.readRevisions()
  const reviews = configuredStore.readReviews()
  if (revisions === undefined || reviews === undefined) return undefined
  return { revisions, reviews }
}

export function queryCurrentEventTrades(input: Readonly<{ asOf: string }>): CurrentEventTradesView {
  if (!isCanonicalTime(input.asOf)) return { state: 'unavailable', reason: 'invalid-as-of' }
  const data = readStore()
  if (data === undefined) return { state: 'unavailable', reason: configuredStore === undefined ? 'not-wired' : 'store-unreadable' }
  const items = currentItems(input.asOf, data.revisions, data.reviews)
  return items.length === 0 ? { state: 'empty', asOf: input.asOf } : { state: 'available', asOf: input.asOf, items }
}

async function withLiveQuote(item: CurrentEventTradeItem): Promise<CurrentEventTradeItem> {
  let quote: EventTradeQuote
  try {
    const reading = await readLiveInstrumentPrice({ priceBasis: item.priceBasis })
    quote = reading.ok
      ? {
          state: 'available',
          price: reading.price,
          observedAt: reading.observedAt,
          dataState: reading.dataState
        }
      : { state: 'unavailable', reason: reading.reason }
  } catch {
    quote = { state: 'unavailable', reason: 'provider-unavailable' }
  }
  const direction = item.action === 'buy' ? 1 : -1
  const raw = quote.state === 'available' && item.entry.price > 0
    ? direction * (quote.price - item.entry.price) / item.entry.price * 100
    : Number.NaN
  const pnlPercent = Number.isFinite(raw) ? Math.round(raw * 100) / 100 : undefined
  return Object.freeze({
    ...item,
    quote,
    ...(pnlPercent === undefined ? {} : { pnlPercent })
  })
}

/** 当前建议 + 同源现价 / 纸面浮动盈亏（页面卡片用；读不到现价只影响那两格）。 */
export async function queryCurrentEventTradesWithQuotes(input: Readonly<{ asOf: string }>): Promise<CurrentEventTradesView> {
  const base = queryCurrentEventTrades(input)
  if (base.state !== 'available') return base
  const items = await Promise.all(base.items.map(withLiveQuote))
  return { state: 'available', asOf: base.asOf, items }
}

export function queryHomeEventTradeConclusionCard(input: Readonly<{ asOf: string }>): HomeEventTradeConclusionCard {
  if (!isCanonicalTime(input.asOf)) return { state: 'unavailable', reason: 'invalid-as-of' }
  const data = readStore()
  if (data === undefined) return { state: 'unavailable', reason: configuredStore === undefined ? 'not-wired' : 'store-unreadable' }
  const items = currentItems(input.asOf, data.revisions, data.reviews)
  if (items.length === 0) return { state: 'empty' }
  return { state: 'available', asOf: input.asOf, totalCount: items.length, items: items.slice(0, 2) }
}

export function queryEventTradeRecords(): EventTradeRecordsView {
  const data = readStore()
  if (data === undefined) return { state: 'unavailable', reason: configuredStore === undefined ? 'not-wired' : 'store-unreadable' }
  const reviewMap = latestReviewsByRecord(data.reviews)
  const rows: EventTradeRecordRow[] = []
  for (const revision of latestRevisions(data.revisions)) {
    const review = reviewMap.get(reviewKey(revision.recordId, revision.version))
    if (review === undefined) continue
    const brier = brierScore(revision.directionProbability, review.outcome)
    rows.push(Object.freeze({
      recordId: revision.recordId,
      version: revision.version,
      eventName: revision.eventName,
      action: revision.action,
      instrument: revision.instrument,
      entryPrice: revision.entry.price,
      ...(review.exitPrice === undefined ? {} : { exitPrice: review.exitPrice }),
      ...(review.returnPercent === undefined ? {} : { returnPercent: review.returnPercent }),
      outcome: review.outcome,
      ...(brier === undefined ? {} : { brier }),
      closedAt: review.computedAt
    }))
  }
  rows.sort((left, right) => (left.closedAt === right.closedAt ? left.recordId.localeCompare(right.recordId) : left.closedAt > right.closedAt ? -1 : 1))
  return { state: 'available', records: rows, counts: summarizeOutcomes(rows.map((row) => row.outcome)) }
}

export function queryEventTradeDetail(input: Readonly<{ recordId: string; version?: number; asOf?: string }>): EventTradeDetailView {
  const data = readStore()
  if (data === undefined) return { state: 'unavailable', reason: configuredStore === undefined ? 'not-wired' : 'store-unreadable' }
  const candidates = data.revisions.filter((revision) => revision.recordId === input.recordId)
    .filter((revision) => input.version === undefined || revision.version === input.version)
  const revision = candidates.sort((left, right) => right.version - left.version)[0]
  if (revision === undefined) return { state: 'unavailable', reason: 'not-found' }
  const review = latestReviewsByRecord(data.reviews).get(reviewKey(revision.recordId, revision.version))
  const now = input.asOf === undefined ? Date.now() : Date.parse(input.asOf)
  const closed = review !== undefined || (Number.isFinite(now) && Date.parse(revision.expiryDueAt) <= now)
  const brier = review === undefined ? undefined : brierScore(revision.directionProbability, review.outcome)
  return {
    state: 'available',
    phase: closed ? 'closed' : 'open',
    revision,
    ...(review === undefined ? {} : { review }),
    ...(brier === undefined ? {} : { brier })
  }
}
