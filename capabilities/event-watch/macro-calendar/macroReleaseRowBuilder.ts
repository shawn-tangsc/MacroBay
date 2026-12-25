import { metricConceptByMetricKey, polymarketConsensusPolicy } from '@capabilities/macro-research/browser'

import type { MacroEconomicCalendarEventView } from '../contracts/economicCalendarQueryContracts'
import type {
  MacroReleaseBranchTemplateEntry, MacroReleaseFomcDecisionState, MacroReleaseFactValueState, MacroReleaseMeasure,
  MacroReleasePolymarketConsensusState, MacroReleasePublishedAtState, MacroReleaseRow, MacroReleaseThreshold
} from '../contracts/macroReleaseReadContracts'
import {
  EVENT_TRADE_MACRO_RELEASE_ELIGIBILITY_RULE, MACRO_RELEASE_DATA_BRANCH_TEMPLATE,
  MACRO_RELEASE_ELIGIBILITY_RULE, MACRO_RELEASE_FOMC_BRANCH_TEMPLATE
} from '../contracts/macroReleaseReadContracts'
import type { MarketCalendarEvent } from '../contracts/marketCalendarEventContracts'
import type { MarketCalendarValue } from '../contracts/marketCalendarQueryContracts'
import { assessMarketCalendarSurprise, marketCalendarSurprisePolicy } from '../contracts/marketCalendarSurprise'
import { normalizeCalendarPeriodKey } from '../schema/marketCalendarPeriodKey'
import { macroCalendarReleaseValueMappings } from './macroCalendarReleaseValueMappingPolicy'
import { nameForMetricKey } from './marketCalendarCodeNames'
import type { PolymarketConsensusReading } from './polymarketConsensus'
import { fomcDecisionReleaseGroup, releaseGroupOfEvent } from './marketCalendarReleaseGroupAliases'
import { isEventTradeExtendedReleaseMetricKey } from './eventTradeExtendedReleases'
import {
  marketCalendarReleaseGroupByMetricKey, marketCalendarReleaseGroupPrimary, tierOfMetricKey
} from './marketCalendarReleaseGroups'

export type OfficialPublishedAtLookup =
  | Readonly<{ state: 'available'; byMetricPeriod: ReadonlyMap<string, string>; byFomcDate: ReadonlyMap<string, string> }>
  | Readonly<{ state: 'unavailable'; reason: 'calendar-unavailable' | 'not-wired' }>

export type MacroReleaseMarketConsensusReader = (input: Readonly<{
  metricKey: string; period: string; releaseAt: string; asOf: string
}>) => Promise<MacroReleasePolymarketConsensusState>

export type MacroReleaseBuildInput = Readonly<{
  events: readonly MarketCalendarEvent[]
  from: string
  to: string
  asOf: string
  locale: 'zh' | 'en'
  scope?: 'event-trade'
  officialPublishedAt: OfficialPublishedAtLookup
  readMarketConsensus?: MacroReleaseMarketConsensusReader
}>

type Draft = {
  group: string
  periodKey: string
  isFomc: boolean
  events: MarketCalendarEvent[]
}

/** 官方日历已发布的时刻 → 标准发布查找表；只认有 `publishedAt` 的已发布官方事件。 */
export function buildOfficialPublishedAtLookup(
  events: readonly MacroEconomicCalendarEventView[]
): OfficialPublishedAtLookup {
  const byMetricPeriod = new Map<string, string>()
  const byFomcDate = new Map<string, string>()
  for (const event of events) {
    const publishedAt = event.publishedAt
    if (event.lifecycleState !== 'released' || typeof publishedAt !== 'string' || publishedAt === '') continue
    const fomc = /^US\.FOMC\.(\d{4}-\d{2}-\d{2})$/u.exec(event.eventKey)
    if (fomc?.[1] !== undefined) {
      byFomcDate.set(fomc[1], publishedAt)
      continue
    }
    const period = normalizeCalendarPeriodKey(event.periodKey)
    for (const mapping of macroCalendarReleaseValueMappings) {
      if (event.eventKey === mapping.eventKeyPrefix || event.eventKey.startsWith(`${mapping.eventKeyPrefix}.`)) {
        byMetricPeriod.set(`${mapping.metricKey}|${period}`, publishedAt)
      }
    }
  }
  return Object.freeze({ state: 'available' as const, byMetricPeriod, byFomcDate })
}

/** 只把源给的值包成三态；缺席按 releaseStatus 分「确实没有」与「拿不到（待回补）」。 */
function factStateOf(event: MarketCalendarEvent, field: 'actual' | 'consensus' | 'previous'): MacroReleaseFactValueState {
  const raw: MarketCalendarValue = field === 'actual' ? event.providerActual
    : field === 'consensus' ? event.consensus : event.providerPrevious
  const value = raw?.displayValue
  if (value !== undefined && value !== '') {
    const origin = event.valueSources?.[field] ?? 'source'
    const backfilled = origin === 'web-backfill' ? event.webBackfill?.[field]?.fetchedAt : undefined
    return {
      state: 'present', value, origin,
      ...(backfilled === undefined ? (event.sourceObservedAt === undefined ? {} : { observedAt: event.sourceObservedAt })
        : { observedAt: backfilled })
    }
  }
  if (event.releaseStatus === 'backfilling') return { state: 'unavailable', reason: 'source-value-pending' }
  return { state: 'missing' }
}

function unitOfMetric(metricKey: string | undefined): string | undefined {
  if (metricKey === undefined) return undefined
  return macroCalendarReleaseValueMappings.find((mapping) => mapping.metricKey === metricKey)?.unit
}

function thresholdOf(primary: MacroReleaseMeasure): MacroReleaseThreshold | null {
  const trigger = marketCalendarSurprisePolicy.trigger
  if (primary.consensus.state === 'present') {
    const text = primary.consensus.value.trim()
    if (/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)%$/u.test(text)) return { kind: 'pp', value: trigger.percentPoints }
    if (/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/u.test(text)) return { kind: 'relative-percent', value: trigger.relativeFraction * 100 }
    return null
  }
  if (primary.polymarketConsensus.state === 'ok') {
    const unit = unitOfMetric(primary.eventNameKey)
    if (unit !== undefined && unit.includes('percent')) return { kind: 'pp', value: trigger.percentPoints }
    if (unit === 'thousands') return { kind: 'relative-percent', value: trigger.relativeFraction * 100 }
  }
  return null
}

function consensusKindOf(measure: Pick<MacroReleaseMeasure, 'consensus' | 'polymarketConsensus'>):
'vendor' | 'market' | 'none' {
  if (measure.consensus.state === 'present' && measure.consensus.origin === 'source') return 'vendor'
  if (measure.polymarketConsensus.state === 'ok') return 'market'
  return 'none'
}

function isTimed(event: MarketCalendarEvent): boolean {
  return event.timePrecision !== 'date' && typeof event.scheduledAt === 'string' && event.scheduledAt !== ''
}

function scheduledDateOf(event: MarketCalendarEvent): string | undefined {
  return /^\d{4}-\d{2}-\d{2}/u.test(event.scheduledAt) ? event.scheduledAt.slice(0, 10) : undefined
}

function fomcMeetingDateOf(event: MarketCalendarEvent): string | undefined {
  const key = event.eventNameKey
  const dated = key === undefined ? null : /^US\.FOMC\.(\d{4}-\d{2}-\d{2})$/u.exec(key)
  if (dated?.[1] !== undefined) return dated[1]
  return scheduledDateOf(event)
}

function parseRateBand(value: string): { lowerPercent: number; upperPercent: number } | undefined {
  const match = /(\d+(?:\.\d+)?)\s*%\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)\s*%/u.exec(value)
  if (match?.[1] === undefined || match[2] === undefined) return undefined
  const lower = Number(match[1])
  const upper = Number(match[2])
  if (!Number.isFinite(lower) || !Number.isFinite(upper) || lower > upper) return undefined
  return { lowerPercent: lower, upperPercent: upper }
}

function fomcDecisionOf(members: readonly MarketCalendarEvent[]): MacroReleaseFomcDecisionState {
  const decision = members.find((event) => event.eventNameKey?.startsWith('US.FEDERAL_FUNDS_BENCHMARK.') === true)
    ?? members.find((event) => event.eventNameKey !== undefined && /^US\.FOMC\.\d{4}-\d{2}-\d{2}$/u.test(event.eventNameKey))
  if (decision === undefined) return { state: 'unavailable', reason: 'value-row-missing' }
  const actual = decision.providerActual?.displayValue
  const previous = decision.providerPrevious?.displayValue
  if (actual === undefined || actual === '') return { state: 'missing' }
  const actualBand = parseRateBand(actual)
  const previousBand = previous === undefined ? undefined : parseRateBand(previous)
  if (actualBand === undefined || previousBand === undefined) return { state: 'unavailable', reason: 'range-unreadable' }
  const steps = Math.round((actualBand.lowerPercent - previousBand.lowerPercent) / 0.25)
  return {
    state: 'present', previous: previousBand, actual: actualBand, steps,
    bucket: steps >= 2 ? 'hike-50-plus' : steps === 1 ? 'hike-25' : steps === 0 ? 'hold' : 'cut'
  }
}

function aggregateReleaseStatus(members: readonly MarketCalendarEvent[]): MacroReleaseRow['releaseStatus'] {
  const statuses = members.map((event) => event.releaseStatus).filter((value): value is NonNullable<typeof value> => value !== undefined)
  if (statuses.includes('published')) return 'published'
  if (statuses.includes('backfilling')) return 'backfilling'
  if (statuses.includes('scheduled')) return 'scheduled'
  if (statuses.includes('cancelled')) return 'cancelled'
  if (statuses.includes('missing')) return 'missing'
  return statuses.includes('unknown') ? 'unknown' : undefined
}

export function mapMarketConsensus(reading: PolymarketConsensusReading): MacroReleasePolymarketConsensusState {
  if (reading.state === 'unavailable') return { state: 'unavailable', reason: reading.reason }
  return {
    state: 'ok', value: reading.value, asOf: reading.asOf, provenance: reading.provenance,
    marketVolume: reading.marketVolume, marketUrl: reading.marketUrl,
    buckets: reading.buckets.map((bucket) => ({
      label: bucket.label, probability: bucket.yes,
      ...(bucket.lower === undefined ? {} : { lower: bucket.lower }),
      ...(bucket.upper === undefined ? {} : { upper: bucket.upper })
    }))
  }
}

async function marketConsensusForMeasure(input: Readonly<{
  metricKey: string | undefined; period: string; scheduledAt?: string; timePrecision?: 'minute' | 'date'; asOf: string
  reader?: MacroReleaseMarketConsensusReader
  cache: Map<string, Promise<MacroReleasePolymarketConsensusState>>
}>): Promise<MacroReleasePolymarketConsensusState> {
  if (input.metricKey === undefined) return { state: 'not-applicable' }
  const concept = metricConceptByMetricKey[input.metricKey]
  const template = concept === undefined ? undefined
    : (polymarketConsensusPolicy.slugTemplateByConcept as Readonly<Record<string, string>>)[concept]
  if (template === undefined) return { state: 'not-applicable' }
  if (input.scheduledAt === undefined || input.timePrecision === 'date') {
    return { state: 'unavailable', reason: 'release-time-unavailable' }
  }
  if (Date.parse(input.asOf) >= Date.parse(input.scheduledAt)) return { state: 'unavailable', reason: 'after-release' }
  if (input.reader === undefined) return { state: 'unavailable', reason: 'not-wired' }
  const key = `${input.metricKey}|${input.period}|${input.scheduledAt}`
  const cached = input.cache.get(key)
  if (cached !== undefined) return cached
  const request = input.reader({ metricKey: input.metricKey, period: input.period, releaseAt: input.scheduledAt, asOf: input.asOf })
    .catch((): MacroReleasePolymarketConsensusState => ({ state: 'unavailable', reason: 'read-failed' }))
  input.cache.set(key, request)
  return request
}

function draftsOf(events: readonly MarketCalendarEvent[]): Draft[] {
  const byKey = new Map<string, Draft>()
  const push = (draft: Draft, event: MarketCalendarEvent): void => {
    const key = `${draft.group}|${draft.periodKey}`
    const existing = byKey.get(key)
    if (existing === undefined) byKey.set(key, { ...draft, events: [event] })
    else existing.events.push(event)
  }
  for (const event of events) {
    const group = releaseGroupOfEvent(event)
    if (group === fomcDecisionReleaseGroup) {
      const periodKey = fomcMeetingDateOf(event)
      if (periodKey !== undefined) push({ group, periodKey, isFomc: true, events: [] }, event)
      continue
    }
    if (event.eventType !== 'economic-indicator' || event.eventNameKey === undefined || event.periodKey === undefined) continue
    const metricGroup = marketCalendarReleaseGroupByMetricKey[event.eventNameKey]
    if (metricGroup === undefined) continue
    push({ group: metricGroup, periodKey: normalizeCalendarPeriodKey(event.periodKey), isFomc: false, events: [] }, event)
  }
  return [...byKey.values()]
}

function pickPrimaryEvent(draft: Draft): MarketCalendarEvent | undefined {
  if (draft.isFomc) {
    return draft.events.find((event) => event.eventNameKey?.startsWith('US.FEDERAL_FUNDS_BENCHMARK.') === true)
      ?? draft.events.find((event) => event.eventNameKey !== undefined && /^US\.FOMC\.\d{4}-\d{2}-\d{2}$/u.test(event.eventNameKey))
      ?? draft.events.find((event) => event.eventNameKey === 'evt.monetary-policy-statement')
      ?? draft.events[0]
  }
  const primaryCode = marketCalendarReleaseGroupPrimary[draft.group]
  return draft.events.find((event) => event.eventNameKey === primaryCode) ?? draft.events[0]
}

function scheduleOf(draft: Draft, primaryEvent: MarketCalendarEvent | undefined): {
  scheduledAt?: string; scheduledDate?: string; timePrecision?: 'minute' | 'date'
} {
  if (draft.isFomc) {
    const timed = draft.events.filter(isTimed)
    const chosen = timed.find((event) => event.eventNameKey?.startsWith('US.FEDERAL_FUNDS_BENCHMARK.') === true)
      ?? timed.find((event) => event.eventNameKey === 'evt.monetary-policy-statement')
      ?? [...timed].sort((left, right) => Date.parse(left.scheduledAt) - Date.parse(right.scheduledAt))[0]
    if (chosen !== undefined) {
      return {
        scheduledAt: chosen.scheduledAt,
        ...(scheduledDateOf(chosen) === undefined ? {} : { scheduledDate: scheduledDateOf(chosen) }),
        timePrecision: 'minute'
      }
    }
    return { scheduledDate: draft.periodKey, timePrecision: 'date' }
  }
  if (primaryEvent === undefined) return {}
  const date = scheduledDateOf(primaryEvent)
  if (primaryEvent.timePrecision === 'date' || !isTimed(primaryEvent)) {
    return { ...(date === undefined ? {} : { scheduledDate: date }), timePrecision: 'date' }
  }
  return {
    scheduledAt: primaryEvent.scheduledAt,
    ...(date === undefined ? {} : { scheduledDate: date }),
    timePrecision: 'minute'
  }
}

function publishedAtOf(input: Readonly<{
  lookup: OfficialPublishedAtLookup; isFomc: boolean; periodKey: string; measures: readonly MacroReleaseMeasure[]
}>): MacroReleasePublishedAtState {
  if (input.lookup.state === 'unavailable') return { state: 'unavailable', reason: input.lookup.reason }
  const byFomcDate = input.lookup.byFomcDate
  const byMetricPeriod = input.lookup.byMetricPeriod
  const found = input.isFomc
    ? byFomcDate.get(input.periodKey)
    : input.measures.flatMap((measure) => measure.eventNameKey === undefined ? []
        : [byMetricPeriod.get(`${measure.eventNameKey}|${normalizeCalendarPeriodKey(input.periodKey)}`)]).find((value) => value !== undefined)
  return found === undefined ? { state: 'missing' } : { state: 'present', value: found, origin: 'source' }
}

/** 一次发布 → 一行；只做组装与判定，不取数。 */
export async function buildMacroReleaseRows(input: MacroReleaseBuildInput): Promise<readonly MacroReleaseRow[]> {
  const cache = new Map<string, Promise<MacroReleasePolymarketConsensusState>>()
  const rows: MacroReleaseRow[] = []
  for (const draft of draftsOf(input.events)) {
    const primaryEvent = pickPrimaryEvent(draft)
    if (primaryEvent === undefined) continue
    const schedule = scheduleOf(draft, primaryEvent)
    const measureEvents = draft.events.filter((event) => event.eventNameKey !== undefined
      && (draft.isFomc || event.periodKey !== undefined))
    const uniqueMeasureEvents = [...new Map(measureEvents.map((event) => [event.observationKey ?? event.eventKey, event])).values()]
    const measures: MacroReleaseMeasure[] = []
    for (const event of uniqueMeasureEvents) {
      const poly = draft.isFomc
        ? { state: 'not-applicable' as const }
        : await marketConsensusForMeasure({
            metricKey: event.eventNameKey, period: draft.periodKey,
            ...(schedule.scheduledAt === undefined ? {} : { scheduledAt: schedule.scheduledAt }),
            ...(schedule.timePrecision === undefined ? {} : { timePrecision: schedule.timePrecision }),
            asOf: input.asOf,
            ...(input.readMarketConsensus === undefined ? {} : { reader: input.readMarketConsensus }), cache
          })
      const actual = factStateOf(event, 'actual')
      const consensus = factStateOf(event, 'consensus')
      const previous = factStateOf(event, 'previous')
      measures.push({
        observationKey: event.observationKey ?? event.eventKey,
        ...(event.eventNameKey === undefined ? {} : { eventNameKey: event.eventNameKey }),
        ...(event.periodKey === undefined ? {} : { periodKey: event.periodKey }),
        ...(event.firstScheduledDate === undefined ? {} : { firstScheduledDate: event.firstScheduledDate }),
        title: event.title,
        ...(unitOfMetric(event.eventNameKey) === undefined ? {} : { unit: unitOfMetric(event.eventNameKey)! }),
        actual, consensus, previous,
        consensusKind: consensusKindOf({ consensus, polymarketConsensus: poly }),
        surprise: actual.state === 'present' && consensus.state === 'present'
          ? assessMarketCalendarSurprise({ displayValue: actual.value }, { displayValue: consensus.value }) : null,
        polymarketConsensus: poly
      })
    }
    if (measures.length === 0) continue
    const primaryMeasure = draft.isFomc
      ? measures.find((measure) => measure.eventNameKey?.startsWith('US.FEDERAL_FUNDS_BENCHMARK.') === true)
        ?? measures.find((measure) => measure.eventNameKey !== undefined && /^US\.FOMC\.\d{4}-\d{2}-\d{2}$/u.test(measure.eventNameKey))
        ?? measures.find((measure) => measure.eventNameKey === 'evt.monetary-policy-statement') ?? measures[0]!
      : measures.find((measure) => measure.eventNameKey === marketCalendarReleaseGroupPrimary[draft.group]) ?? measures[0]!
    const countryCode = draft.isFomc ? (primaryEvent.countryCode ?? 'US') : primaryEvent.countryCode
    const tierOne = draft.isFomc || (countryCode === 'US'
      && measures.some((measure) => measure.eventNameKey !== undefined && tierOfMetricKey(measure.eventNameKey) === 1))
    const extendedTier2 = input.scope === 'event-trade' && countryCode === 'US'
      && measures.some((measure) => measure.eventNameKey !== undefined
        && isEventTradeExtendedReleaseMetricKey(measure.eventNameKey))
    const eligible = tierOne || extendedTier2
    let branchTemplate: readonly MacroReleaseBranchTemplateEntry[] = []
    let threshold: MacroReleaseThreshold | null = null
    let fomcDecision: MacroReleaseFomcDecisionState | undefined
    if (eligible && draft.isFomc) {
      branchTemplate = MACRO_RELEASE_FOMC_BRANCH_TEMPLATE
      fomcDecision = fomcDecisionOf(draft.events)
    } else if (eligible && (primaryMeasure.consensusKind === 'vendor' || primaryMeasure.consensusKind === 'market')) {
      threshold = thresholdOf(primaryMeasure)
      if (threshold !== null) branchTemplate = MACRO_RELEASE_DATA_BRANCH_TEMPLATE
    }
    const fromMs = Date.parse(input.from)
    const toMs = Date.parse(input.to)
    const inWindow = schedule.scheduledAt !== undefined
      ? Date.parse(schedule.scheduledAt) >= fromMs && Date.parse(schedule.scheduledAt) <= toMs
      : schedule.scheduledDate !== undefined
        && schedule.scheduledDate >= input.from.slice(0, 10) && schedule.scheduledDate <= input.to.slice(0, 10)
    if (!inWindow) continue
    const importance = [primaryEvent.importance, ...draft.events.map((event) => event.importance)].find((value) => value !== undefined)
    const title = draft.isFomc
      ? (nameForMetricKey('evt.fomc')?.[input.locale === 'en' ? 'enFull' : 'zhFull'] ?? primaryEvent.title)
      : primaryEvent.title
    const coverage = draft.events.some((event) => event.coverage === 'available') ? 'available' : primaryEvent.coverage
    const sourceFeedId = primaryEvent.sourceFeedId ?? draft.events.find((event) => event.sourceFeedId !== undefined)?.sourceFeedId
    rows.push({
      releaseKey: `${draft.group}|${draft.periodKey}`,
      title, countryCode,
      ...(importance === undefined ? {} : { importance }),
      isFomc: draft.isFomc,
      ...(schedule.scheduledAt === undefined ? {} : { scheduledAt: schedule.scheduledAt }),
      ...(schedule.scheduledDate === undefined ? {} : { scheduledDate: schedule.scheduledDate }),
      ...(schedule.timePrecision === undefined ? {} : { timePrecision: schedule.timePrecision }),
      publishedAt: publishedAtOf({ lookup: input.officialPublishedAt, isFomc: draft.isFomc, periodKey: draft.periodKey, measures }),
      eligibility: {
        eligible,
        rule: tierOne ? MACRO_RELEASE_ELIGIBILITY_RULE : extendedTier2 ? EVENT_TRADE_MACRO_RELEASE_ELIGIBILITY_RULE : MACRO_RELEASE_ELIGIBILITY_RULE,
        ...(input.scope === 'event-trade' && eligible ? { tier: tierOne ? 1 : 2 } : {})
      },
      primaryMeasure, measures,
      branchTemplate, threshold,
      polymarketConsensus: primaryMeasure.polymarketConsensus,
      ...(fomcDecision === undefined ? {} : { fomcDecision }),
      ...(aggregateReleaseStatus(draft.events) === undefined ? {} : { releaseStatus: aggregateReleaseStatus(draft.events) }),
      coverage,
      ...(sourceFeedId === undefined ? {} : { sourceFeedId }),
      sourceObservedAt: primaryEvent.sourceObservedAt,
      asOf: input.asOf
    })
  }
  return Object.freeze(rows.sort((left, right) => {
    const leftKey = left.scheduledAt ?? left.scheduledDate ?? ''
    const rightKey = right.scheduledAt ?? right.scheduledDate ?? ''
    return leftKey.localeCompare(rightKey) || left.releaseKey.localeCompare(right.releaseKey)
  }))
}
