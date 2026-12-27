/**
 * 酉鸡 · 产品读模型（主进程）：把 market-open 读口合并成渲染层要的形状。
 *
 * 唯一实现点：`today` / `revision` / `records` 都从这里出；渲染层只经产品 IPC 取。
 * 只读、不触发采集、不重算原主事实；读不到回 `unavailable`，不当空态、不造数。
 */
import type {
  RoosterChartsView,
  RoosterIntradayView,
  RoosterMainlineView,
  RoosterReadingsView,
  RoosterRecordsQuery,
  RoosterRecordsView,
  RoosterRevisionView,
  RoosterTapeView,
  RoosterTodayView
} from '../shared/rooster/roosterAnalysis'
import { mapCalls } from './roosterReadModelCalls'
import { mainlineDomainLabel, readableSources, readingSourceLabelOf } from './roosterReadModelLabels'
import { mapCharts, mapIntraday, mapReadings } from './roosterReadModelMap'
import { mapMeeting } from './roosterMeetingReadModel'
import { revisionDiffLinesOf } from './roosterRevisionDiff'
import {
  localDayKey,
  type MarketOpenReadPortShape,
  type RoosterReadDeps,
  type SlotShape
} from './roosterReadModelShapes'

export type { MarketOpenReadPortShape, RoosterReadDeps } from './roosterReadModelShapes'

type SlotLookup =
  | Readonly<{ state: 'available'; slot: SlotShape | null }>
  | Readonly<{ state: 'missing' }>
  | Readonly<{ state: 'unavailable'; reasonCode: string }>

async function slotOf(
  port: MarketOpenReadPortShape,
  deps: RoosterReadDeps,
  now: string
): Promise<SlotLookup> {
  if (port.queryMarketOpenSlotStatus === undefined) return { state: 'missing' }
  const from = new Date(Date.parse(now) - 24 * 60 * 60 * 1000).toISOString()
  const to = new Date(Date.parse(now) + 24 * 60 * 60 * 1000).toISOString()
  const result = await port.queryMarketOpenSlotStatus({ from, to })
  const slots: readonly SlotShape[] = Array.isArray(result)
    ? result
    : 'state' in result && result.state === 'available' ? result.slots : []
  if (!Array.isArray(result) && 'state' in result && result.state === 'unreadable') {
    return { state: 'unavailable', reasonCode: result.reasonCode }
  }
  const today = localDayKey(now, deps.timeZone)
  return { state: 'available', slot: slots.find((slot) => localDayKey(slot.scheduledFor, deps.timeZone) === today) ?? null }
}

type ManualRefreshLookup =
  | Readonly<{ status: 'running' | 'failed' | 'none'; failureCode?: string }>
  | null

async function manualRefreshOf(port: MarketOpenReadPortShape, recordId: string): Promise<ManualRefreshLookup> {
  if (port.queryMarketOpenManualRefreshStatus === undefined) return null
  try {
    const result = await port.queryMarketOpenManualRefreshStatus({ recordId })
    return result.state === 'available' ? result : null
  } catch {
    return null
  }
}

export async function readRoosterToday(deps: RoosterReadDeps): Promise<RoosterTodayView> {
  await deps.getLanguage()
  const port = deps.readPorts.get<MarketOpenReadPortShape>('market-open')
  if (port?.listMarketOpenRecords === undefined) return { state: 'unavailable', reasonCode: 'read-port-missing' }
  const now = deps.now()
  const today = localDayKey(now, deps.timeZone)
  const listed = await port.listMarketOpenRecords({ limit: 100 })
  if (listed.state !== 'available') return { state: 'unavailable', reasonCode: listed.reasonCode }
  const rows = listed.rows.filter((row) => localDayKey(row.scheduledFor, deps.timeZone) === today)
  const lookup = await slotOf(port, deps, now)
  const slot = lookup.state === 'available' ? lookup.slot : null
  if (rows.length > 0) {
    const recordId = rows[0]!.recordId
    const latestVersion = Math.max(...rows.filter((row) => row.recordId === recordId).map((row) => row.version))
    const manual = await manualRefreshOf(port, recordId)
    return {
      state: 'published',
      recordId,
      latestVersion,
      generating: slot?.state === 'running' || slot?.state === 'retrying' || manual?.status === 'running',
      ...(manual?.status === 'failed' && manual.failureCode !== undefined ? { manualFailureCode: manual.failureCode } : {})
    }
  }
  if (lookup.state === 'unavailable') return { state: 'unavailable', reasonCode: lookup.reasonCode }
  if (lookup.state === 'missing' || slot === null) return { state: 'not-yet', scheduledFor: now }
  switch (slot.state) {
    case 'failed':
      return { state: 'failed', scheduledFor: slot.scheduledFor, failureCode: slot.failureCode ?? 'analysis-failed' }
    case 'missed':
      return { state: 'failed', scheduledFor: slot.scheduledFor, failureCode: 'missed' }
    case 'running':
      return {
        state: 'running',
        scheduledFor: slot.scheduledFor,
        ...(slot.retry === undefined ? {} : { attempt: slot.retry.attempt })
      }
    case 'retrying':
      return {
        state: 'retrying',
        scheduledFor: slot.scheduledFor,
        attempt: slot.retry?.attempt ?? 0,
        ...(slot.retry?.nextAt === undefined ? {} : { nextAt: slot.retry.nextAt })
      }
    case 'published':
      return slot.recordId === undefined
        ? { state: 'not-yet', scheduledFor: slot.scheduledFor }
        : { state: 'published', recordId: slot.recordId, latestVersion: slot.latestVersion ?? 1, generating: false }
    case 'not-due':
      return { state: 'not-yet', scheduledFor: slot.scheduledFor }
  }
}

export async function readRoosterRevision(
  deps: RoosterReadDeps,
  request: Readonly<{ recordId: string; version: number }>
): Promise<RoosterRevisionView | null> {
  const port = deps.readPorts.get<MarketOpenReadPortShape>('market-open')
  if (port?.queryMarketOpenRevision === undefined || port.queryMarketOpenRecord === undefined) return null
  const [record, revisionOutcome, previousOutcome, readingsOutcome, chartsOutcome, intradayOutcome, slot] = await Promise.all([
    port.queryMarketOpenRecord({ recordId: request.recordId }),
    port.queryMarketOpenRevision({ recordId: request.recordId, version: request.version }),
    port.queryMarketOpenPreviousRevision === undefined
      ? Promise.resolve({ state: 'none' as const })
      : port.queryMarketOpenPreviousRevision({ recordId: request.recordId, version: request.version }),
    port.queryMarketOpenReadings === undefined
      ? Promise.resolve({ state: 'unreadable' as const, reasonCode: 'read-port-missing' })
      : port.queryMarketOpenReadings({ recordId: request.recordId, version: request.version }),
    port.queryMarketOpenChartSeries === undefined
      ? Promise.resolve({ state: 'unreadable' as const, reasonCode: 'read-port-missing' })
      : port.queryMarketOpenChartSeries({ recordId: request.recordId, version: request.version }),
    port.queryMarketOpenIntradayReviews === undefined
      ? Promise.resolve({ state: 'unreadable' as const, reasonCode: 'read-port-missing' })
      : port.queryMarketOpenIntradayReviews({ recordId: request.recordId, version: request.version }),
    slotOf(port, deps, deps.now())
  ])
  if (revisionOutcome.state !== 'available' || record.state !== 'available') return null
  const language = await deps.getLanguage()
  const revision = revisionOutcome.revision
  const previous = previousOutcome.state === 'available' ? previousOutcome.revision : null
  const now = deps.now()
  const readingFacts = readingsOutcome.state === 'available' ? (readingsOutcome.readings.facts ?? []) : []
  const readingItems = readingsOutcome.state === 'available' ? readingsOutcome.readings.domains.flatMap((domain) => domain.items) : []
  const sourceByRef = new Map(readingFacts.map((fact) => [fact.factRef, readingSourceLabelOf(fact, language, deps.timeZone)]))
  const factGroupByRef = new Map(readingFacts.map((fact) => [fact.factRef, fact.group]))
  const calls = mapCalls(revision, previous, previousOutcome.state === 'unreadable', revisionOutcome.invalidations, revisionOutcome.invalidationChecks, language, now, sourceByRef)
  const readings = mapReadings(
    readingsOutcome.state === 'available' ? readingsOutcome.readings : null,
    readingsOutcome.state === 'unreadable' ? readingsOutcome.reasonCode : 'missing-block',
    language,
    sourceByRef
  )
  const { charts, tape } = mapCharts(
    revision,
    chartsOutcome.state === 'available' ? chartsOutcome.charts : null,
    chartsOutcome.state === 'unreadable' ? chartsOutcome.reasonCode : 'missing-block',
    language,
    deps.timeZone,
    readingItems
  )
  const intradayOptions = intradayOutcome.state === 'available'
    ? {
      fallbackChecked: revisionOutcome.invalidationChecks.length > 0,
      fallbackLastCheckedAt: revisionOutcome.invalidationChecks.map((check) => check.checkedAt).sort().at(-1) ?? null,
      ...(intradayOutcome.checked === undefined ? {} : { portChecked: intradayOutcome.checked }),
      ...(intradayOutcome.lastCheckedAt === undefined && intradayOutcome.checkedAt === undefined
        ? {}
        : { portLastCheckedAt: intradayOutcome.lastCheckedAt ?? intradayOutcome.checkedAt ?? null }),
      ...(intradayOutcome.checked === undefined && (intradayOutcome.lastCheckedAt ?? intradayOutcome.checkedAt) != null
        ? { portChecked: true }
        : {}),
      ...(intradayOutcome.uncheckedCategories === undefined ? {} : { uncheckedCategories: intradayOutcome.uncheckedCategories })
    }
    : { fallbackChecked: revisionOutcome.invalidationChecks.length > 0, fallbackLastCheckedAt: null }
  const intraday = mapIntraday(
    intradayOutcome.state === 'available' ? intradayOutcome.reviews : null,
    intradayOutcome.state === 'available' ? intradayOutcome.count : 0,
    intradayOutcome.state === 'unreadable' ? intradayOutcome.reasonCode : 'missing-block',
    language,
    deps.timeZone,
    intradayOptions
  )
  const mainline: RoosterMainlineView = revision.transmission === undefined
    ? { state: 'unavailable', links: [], dominantDriver: null, impacts: [], reasonCode: 'no-transmission' }
    : {
      state: 'available',
      links: revision.transmission.links.map((link) => {
        const domain = link.readingRefs
          .map((ref) => factGroupByRef.get(ref))
          .filter((group): group is string => group !== undefined)
          .map((group) => mainlineDomainLabel(group, language))
          .find((label): label is string => label !== null)
        return { text: link.text, sources: readableSources(link.readingRefs, language, sourceByRef), domain: domain ?? null }
      }),
      dominantDriver: { text: revision.transmission.dominantDriver.text, sources: readableSources(revision.transmission.dominantDriver.readingRefs, language, sourceByRef) },
      impacts: revision.instruments.flatMap((instrument) =>
        instrument.impactOnInstrument === undefined
          ? []
          : [{ instrument: instrument.instrument, text: instrument.impactOnInstrument }]
      )
    }
  const latestVersion = record.record.latestPublishedVersion
  const today = localDayKey(now, deps.timeZone)
  const isToday = localDayKey(revision.scheduledFor, deps.timeZone) === today
  const slotState = slot.state === 'available' ? slot.slot : null
  const manual = await manualRefreshOf(port, revision.recordId)
  const generating = slotState?.state === 'running' || slotState?.state === 'retrying' || manual?.status === 'running'
  const previousSameRecord = previousOutcome.state === 'available'
    && previousOutcome.revision.recordId === revision.recordId
    && previousOutcome.revision.version === revision.version - 1
    ? previousOutcome.revision
    : null
  const diff = revision.version <= 1
    ? null
    : previousSameRecord !== null
      ? { fromVersion: previousSameRecord.version, toVersion: revision.version, lines: revisionDiffLinesOf(previousSameRecord, revision, language) }
      : { unavailable: true as const, fromVersion: revision.version - 1, toVersion: revision.version }
  const missingData = [
    ...readings.state === 'available'
      ? readings.domains.filter((domain) => domain.state !== 'available').map((domain) => ({
        label: domain.label,
        state: domain.state as never,
        ...(domain.reasonCode === undefined ? {} : { reasonCode: domain.reasonCode }),
        ...(domain.reasonText === undefined ? {} : { reasonText: domain.reasonText })
      }))
      : [],
    ...charts.state === 'available'
      ? charts.domains.filter((domain) => domain.state !== 'available').map((domain) => ({
        label: domain.label,
        state: 'missing' as const,
        ...(domain.reasonCode === undefined ? {} : { reasonCode: domain.reasonCode }),
        ...(domain.reasonText === undefined ? {} : { reasonText: domain.reasonText })
      }))
      : []
  ]
  return {
    recordId: revision.recordId,
    version: revision.version,
    latestVersion,
    versions: record.record.versions.map((entry) => ({ version: entry.version, publishedAt: entry.publishedAt, manualRefresh: entry.manualRefresh })),
    scheduledFor: revision.scheduledFor,
    publishedAt: revision.publishedAt,
    dataCutoff: revision.dataCutoff,
    manualRefresh: revision.manualRefresh === true,
    canRefresh: revision.version === latestVersion && isToday && !generating,
    generating,
    snapshot: { id: revision.snapshot.id, sha256: revision.snapshot.sha256 },
    calls,
    mainline,
    tape,
    meeting: mapMeeting(revision, language),
    readings,
    charts,
    intraday,
    reviewSummary: { state: 'illustrative' },
    missingData,
    ...(manual?.status === 'failed' && manual.failureCode !== undefined ? { manualFailureCode: manual.failureCode } : {}),
    diff
  }
}

export async function readRoosterRecords(
  deps: RoosterReadDeps,
  query: RoosterRecordsQuery
): Promise<RoosterRecordsView> {
  const port = deps.readPorts.get<MarketOpenReadPortShape>('market-open')
  if (port?.listMarketOpenRecords === undefined) return { state: 'unavailable', reasonCode: 'read-port-missing' }
  const listed = await port.listMarketOpenRecords(query)
  if (listed.state !== 'available') return { state: 'unavailable', reasonCode: listed.reasonCode }
  if (listed.rows.length === 0 && query.cursor === undefined) return { state: 'empty' }
  return {
    state: 'available',
    rows: listed.rows.map((row) => ({
      recordId: row.recordId,
      version: row.version,
      latestVersion: row.version,
      scheduledFor: row.scheduledFor,
      publishedAt: row.publishedAt,
      manualRefresh: row.manualRefresh,
      instrument: row.instrument,
      direction24h: row.direction,
      allocation24h: row.allocation,
      status: row.status
    })),
    nextCursor: listed.nextCursor ?? null
  }
}
