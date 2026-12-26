/**
 * 监听作业的纯值/读口形状与通用小工具（从 verdictWatch 抽出，行为不变）。
 */
import { createHash } from 'node:crypto'

import type { PriceConfirmation as TradePriceConfirmation, TradeCondition } from '@capabilities/event-trade/browser'
import type { PriceFailureReason } from '@capabilities/shared-contracts'

import type {
  InstrumentVerdict,
  IntradayAnomaly,
  InvalidationCondition,
  RecordRevision,
  ResolvedInvalidation,
  VerdictInstrument
} from '../contracts/verdictRecord'
import { INTRADAY_ANOMALY_RULES_VERSION } from '../contracts/anomalyRules'
import type { MarketOpenListOutcome, MarketOpenVerdictStore } from '../store/marketOpenVerdictStore'

export const HOUR_MS = 60 * 60 * 1_000
export const DAY_MS = 24 * HOUR_MS
export const INTRADAY_RULE_VERSION = INTRADAY_ANOMALY_RULES_VERSION
export const CALENDAR_METRICS = new Set(['scheduled-at', 'scheduled-date', 'event-name', 'importance'])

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

export type Capture = { value: number; observedAt: string; sourceId: string }

export function rowsOrThrow<T>(outcome: MarketOpenListOutcome<T>): readonly T[] {
  if (outcome.state === 'unreadable') throw new Error('market-open-store-read-failed')
  return outcome.rows
}

export function sha1Hex(text: string): string {
  return createHash('sha1').update(text).digest('hex')
}

export function canonicalUtc(ms: number): string {
  return new Date(ms).toISOString()
}

export function dueCloseMsOf(confirmation: '1h-close' | 'utc-day-close', nowMs: number): number {
  return confirmation === '1h-close' ? Math.floor(nowMs / HOUR_MS) * HOUR_MS : Math.floor(nowMs / DAY_MS) * DAY_MS
}

export function latestRevisions(store: MarketOpenVerdictStore): readonly RecordRevision[] {
  const outcome = store.listRevisionsOutcome()
  if (outcome.state !== 'available') return []
  const latest = new Map<string, RecordRevision>()
  for (const revision of outcome.revisions) {
    const existing = latest.get(revision.recordId)
    if (existing === undefined || revision.version > existing.version) latest.set(revision.recordId, revision)
  }
  return [...latest.values()]
}

export function main24hOf(instrument: InstrumentVerdict) {
  return instrument.horizons.find((horizon) => horizon.horizon === '24h')
}

export function isActiveRevision(revision: RecordRevision, nowMs: number): boolean {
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

export function levelsOf(instrument: InstrumentVerdict): Readonly<{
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

export function resolvePriceLevelOf(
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

export function tradeConditionOf(condition: InvalidationCondition): TradeCondition {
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

export function conditionConfirmationOf(condition: InvalidationCondition): 'quote' | '1h-close' | 'utc-day-close' | 'reading' {
  return condition.kind === 'price' ? condition.confirmation : 'reading'
}

export interface AnomalyCandidate {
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

export function anomalyOf(candidate: AnomalyCandidate, anomalyId: string): IntradayAnomaly {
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

export function anomalyIdOf(dedupeKey: string): string {
  return `mi-ia-${sha1Hex(dedupeKey).slice(0, 24)}`
}

export function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export function parseNumberText(value: string): number | undefined {
  const cleaned = value.replace(/[%％,\s]/gu, '')
  if (cleaned === '') return undefined
  const parsed = Number(cleaned)
  return Number.isFinite(parsed) ? parsed : undefined
}

export function percentileValue(sortedAsc: readonly number[], fraction: number): number | undefined {
  if (sortedAsc.length === 0) return undefined
  const index = Math.min(sortedAsc.length - 1, Math.max(0, Math.ceil(fraction * sortedAsc.length) - 1))
  return sortedAsc[index]
}

/**
 * 建一个监听器实例：内存里只记「当前 1 小时收线已评估过」这类拍内水位（重启后由异常去重键兜底，
 * 重复读一次同一根收线不会产生第二条异动 / 复判）。
 */

export function createFrozenScheduleReader(
  getSnapshot?: (id: string) => Readonly<{ facts?: readonly unknown[] }> | undefined
) {
  const snapshotCache = new Map<string, ReturnType<NonNullable<typeof getSnapshot>> | null>()
  return (revision: RecordRevision): readonly Readonly<{
    name: string
    scheduledAt?: string
    scheduledDate?: string
    high: boolean
  }>[] | undefined => {
    const snapshotId = revision.snapshot.id
    let snapshot = snapshotCache.get(snapshotId)
    if (snapshot === undefined) {
      const read = getSnapshot?.(snapshotId)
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
}
