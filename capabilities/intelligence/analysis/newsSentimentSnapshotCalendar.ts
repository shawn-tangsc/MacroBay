import type { AgentEvidenceRef, AgentFact } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import {
  MARKET_ANALYSIS_CONTEXT_CAVEATS,
  MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS,
  type AnalysisDomain
} from '@capabilities/briefing/browser'
import { fact, observation, type MarketAnalysisDomainObservation } from '@capabilities/shared-contracts'
import {
  assessMarketCalendarSurprise,
  calendarFactMetricNames,
  eventWatchAnalysisVocabulary,
  marketCalendarPublicPolicy
} from '@capabilities/event-watch/browser'
import type { MacroCalendarProviderObservation, MacroCalendarProviderObservationSet } from '@capabilities/event-watch'

/**
 * 新闻快照里 `macro` 域的日历投影（产品 `projectMacroCalendar` 的 provider 分支）。
 *
 * 为什么这一份在 intelligence 里而不是 import 产品：产品上下文装配里那份日历投影尚未迁入
 * event-watch 公开入口，而快照按「同一 run 与产品现快照字段相等」要保留日历事实的指标名、
 * 身份与缺口码。等 event-watch 的公开投影落库后改引它，这里只做委托。
 */

function hashEvidenceIdentity(value: unknown): string {
  let serialized = ''
  try { serialized = JSON.stringify(value) } catch { serialized = 'unavailable' }
  let hash = 2166136261
  for (let index = 0; index < serialized.length; index += 1) {
    hash = Math.imul(hash ^ serialized.charCodeAt(index), 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

const titleLocaleOf = (title: string): 'zh-CN' | 'en-US' => /[\u3400-\u9fff]/u.test(title) ? 'zh-CN' : 'en-US'

const machineValueOf = (value: Readonly<{ displayValue: string; numericValue?: number }> | null | undefined): string =>
  value === null || value === undefined ? 'null' : String(value.numericValue ?? value.displayValue)

/** 同一场发布的中英两次落库合并：同一天 + 同一分钟 + 三个数值全同才合并，标题按读者语言选。 */
function dedupeEventLanguages(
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

export function projectNewsSnapshotCalendar(
  provider: MacroCalendarProviderObservationSet | undefined,
  asOf: string,
  facts: AgentFact<AnalysisDomain>[],
  evidenceRefs: Map<string, AgentEvidenceRef>,
  caveats: Set<string>,
  observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>
): void {
  const providerEvents = provider?.observations ?? []
  for (const caveat of provider?.caveats ?? []) caveats.add(caveat)
  // 只有一路都没有事件时才报不可用；读到空与读不到分开。
  if (providerEvents.length === 0) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarUnavailable)
  const events = dedupeEventLanguages(providerEvents, 'zh-CN')
  if (events.length === 0) {
    const readable = provider?.readState === 'available'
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
    if (!evidenceRefs.has(evidenceRefId)) {
      evidenceRefs.set(evidenceRefId, {
        evidenceRefId, sourceId, sourceLabel: sourceId, itemId: event.eventKey,
        occurredAt: event.scheduledAt ?? event.publishedAt ?? event.detectedAt, publishedAt: event.publishedAt ?? null,
        detectedAt: event.detectedAt, computedAt: asOf, visibleAt: asOf,
        excerptHash: `macro-${hashEvidenceIdentity({
          eventKey: event.eventKey, detectedAt: event.detectedAt,
          actual: event.actual?.displayValue ?? null, previous: event.previous?.displayValue ?? null
        })}`
      })
    }
    const subjectLabel = calendarSubjectIsAKind(event.eventFamily)
      ? (eventWatchAnalysisVocabulary.eventName as Readonly<Record<string, string>>)[event.titleKey] ?? blankToUndefined(event.titleKey)
      : undefined
    const add = (metric: string, value: string | number | null, unit: string | null = null): void => {
      facts.push(fact<AnalysisDomain>('macro', event.eventFamily, metric, value, unit, sourceId,
        event.publishedAt ?? event.detectedAt, asOf, 'comparable', event.eventKey,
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
