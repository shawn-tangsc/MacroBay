import type { AgentEvidenceRef, AgentFact } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import {
  MARKET_ANALYSIS_CONTEXT_CAVEATS,
  type AnalysisDomain
} from '@capabilities/briefing/browser'
import { fact, observation, type MarketAnalysisDomainObservation } from '@capabilities/shared-contracts'

import { MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS } from '../contracts/calendarFactMetrics'
import { calendarFactMetricNames } from '../contracts/calendarReaderEnteredFacts'
import {
  assessMarketCalendarSurprise
} from '../contracts/marketCalendarSurprise'
import { marketCalendarPublicPolicy } from '../contracts/marketCalendarQueryContracts'
import type {
  MacroCalendarProviderObservation,
  MacroCalendarProviderObservationSet
} from '../macro-calendar/marketCalendarObservationNormalization'
import type { MacroEconomicCalendarMonthResult } from '../macro-calendar/macroEconomicCalendarQueryService'
import { eventWatchAnalysisVocabulary } from './analysisVocabulary'

/**
 * 日历域的上下文投影（产品 `projectMacroCalendar` 的迁入副本，字段与缺口逐值一致）。
 * 0xRouter/官方月页的原始观测 → 分析事实/证据引用/缺口码；只读日历自己的观测，不碰别的域。
 */
function hashSafeEvidenceIdentity(value: unknown): string {
  let serialized = ''
  try { serialized = JSON.stringify(value) } catch { serialized = 'unavailable' }
  let hash = 2166136261
  for (let index = 0; index < serialized.length; index += 1) hash = Math.imul(hash ^ serialized.charCodeAt(index), 16777619)
  return (hash >>> 0).toString(16).padStart(8, '0')
}

const titleLocaleOf = (title: string): 'zh-CN' | 'en-US' => /[\u3400-\u9fff]/u.test(title) ? 'zh-CN' : 'en-US'

const machineValueOf = (value: Readonly<{ displayValue: string; numericValue?: number }> | null | undefined): string =>
  value === null || value === undefined ? 'null' : String(value.numericValue ?? value.displayValue)

/** 同一场发布的中英两次落库合并（同一天 + 同一分钟 + 三个数值全同才合并，标题按读者语言选）。 */
export function dedupeCalendarEventLanguages(
  events: readonly MacroCalendarProviderObservation[],
  preferred: 'zh-CN' | 'en-US'
): readonly MacroCalendarProviderObservation[] {
  const kept: MacroCalendarProviderObservation[] = []
  const firstByKey = new Map<string, MacroCalendarProviderObservation>()
  for (const event of events) {
    const key = [event.scheduledDate, (event.scheduledAt ?? '').slice(0, 16),
      machineValueOf(event.actual as never), machineValueOf(event.consensus as never), machineValueOf(event.previous as never)].join('|')
    const first = firstByKey.get(key)
    if (first === undefined) { firstByKey.set(key, event); kept.push(event); continue }
    if (titleLocaleOf(first.titleKey) === titleLocaleOf(event.titleKey)) { kept.push(event); continue }
    if (titleLocaleOf(event.titleKey) === preferred) {
      const at = kept.indexOf(first)
      if (at >= 0) kept.splice(at, 1, event)
      firstByKey.set(key, event)
    }
  }
  return kept
}

function calendarSubjectIsAKind(family: string): boolean {
  return (marketCalendarPublicPolicy.kinds as readonly string[]).includes(family)
}

function blankToUndefined(value: string): string | undefined {
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

export function projectCalendarContext(
  input: Readonly<{
    official: MacroEconomicCalendarMonthResult | undefined
    provider: MacroCalendarProviderObservationSet | undefined
    /** 标题按读者语言选（缺省中文：产品默认界面语言）。 */
    titleLocale?: 'zh-CN' | 'en-US'
  }>,
  asOf: string,
  facts: AgentFact<AnalysisDomain>[],
  evidenceRefs: Map<string, AgentEvidenceRef>,
  caveats: Set<string>,
  observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>
): void {
  const official = input.official
  const officialEvents = official && official.state === 'available' && official.asOf === asOf ? official.events : undefined
  const providerEvents = input.provider?.observations ?? []
  for (const caveat of input.provider?.caveats ?? []) caveats.add(caveat)
  if (!officialEvents && providerEvents.length === 0) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarUnavailable)
  const events: readonly MacroCalendarProviderObservation[] = dedupeCalendarEventLanguages(
    [...(officialEvents ?? []), ...providerEvents],
    input.titleLocale ?? 'zh-CN'
  )
  if (events.length === 0) {
    const readable = officialEvents !== undefined || input.provider?.readState === 'available'
    observations.macro = readable
      ? observation('empty', 'missing', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarEmpty])
      : observation('unavailable', 'unavailable', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarUnavailable])
    caveats.add(readable ? MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarEmpty : MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarUnavailable)
    return
  }
  let factCount = 0
  for (const event of events) {
    if (!event.detectedAt || event.detectedAt > asOf || event.providerIds.length === 0) continue
    const sourceId = event.providerIds[0]!
    const evidenceRefId = `macro-calendar:${sourceId}:${event.eventKey}`
    if (!evidenceRefs.has(evidenceRefId)) evidenceRefs.set(evidenceRefId, {
      evidenceRefId, sourceId, sourceLabel: sourceId, itemId: event.eventKey,
      occurredAt: event.scheduledAt ?? event.publishedAt ?? event.detectedAt, publishedAt: event.publishedAt ?? null,
      detectedAt: event.detectedAt, computedAt: asOf, visibleAt: asOf,
      excerptHash: `macro-${hashSafeEvidenceIdentity({ eventKey: event.eventKey, detectedAt: event.detectedAt, actual: event.actual?.displayValue ?? null, previous: event.previous?.displayValue ?? null })}`
    })
    const eventNames = eventWatchAnalysisVocabulary.eventName as Readonly<Record<string, string>>
    const subjectLabel = calendarSubjectIsAKind(event.eventFamily)
      ? eventNames[event.titleKey] ?? blankToUndefined(event.titleKey)
      : undefined
    const add = (metric: string, value: string | number | null, unit: string | null = null): void => {
      facts.push(fact('macro', event.eventFamily, metric, value, unit, sourceId, event.publishedAt ?? event.detectedAt, asOf, 'comparable', event.eventKey,
        { identityFromEventOnly: true, ...(subjectLabel ? { subjectLabel } : {}) }))
      facts[facts.length - 1] = { ...facts[facts.length - 1]!, evidenceRefId }
      factCount += 1
    }
    add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.eventName, event.titleKey)
    add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.lifecycleState, event.lifecycleState)
    add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.scheduledDate, event.scheduledDate, 'date')
    if (event.scheduledAt) add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.scheduledAt, event.scheduledAt, 'UTC')
    if (event.officialReleaseDate) add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.officialReleaseDate, event.officialReleaseDate, 'date')
    if (event.importance !== undefined) add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.importance, event.importance)
    const names = calendarFactMetricNames(event.valueSources)
    if (event.actual) add(names.actual, event.actual.displayValue, event.actual.unit ?? null)
    if (event.previous) add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.previous, event.previous.displayValue, event.previous.unit ?? null)
    if (event.consensus) add(names.consensus, event.consensus.displayValue, event.consensus.unit ?? null)
    const surprise = assessMarketCalendarSurprise(event.actual, event.consensus)
    if (surprise.presentation) {
      add(names.surprise, surprise.presentation.value, surprise.presentation.unit)
    } else if (event.actual && event.consensus) {
      caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.providerSurpriseNotComparable)
    }
    if (event.consensusState === 'unavailable') caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarConsensusUnavailable)
    if (names.readerEntered) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.readerEnteredValue)
    for (const eventCaveat of event.caveats) caveats.add(eventCaveat)
  }
  if (factCount === 0) {
    observations.macro = observation('empty', 'missing', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarEmpty])
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarEmpty)
    return
  }
  observations.macro = observation('available', 'fresh', factCount, factCount, [])
}
