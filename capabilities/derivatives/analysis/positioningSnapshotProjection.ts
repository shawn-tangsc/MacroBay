import type { AgentEvidenceRef, AgentFact } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { fact, observation, type AnalysisDomain, type MarketAnalysisDomainObservation } from '@capabilities/shared-contracts'
import { computeEtfCumulativeFlow, type CapitalConditionsSnapshotResult } from '@capabilities/funds-ledger'
import type { MarketDivergenceResult } from '@capabilities/market-watch/browser'
import {
  MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS,
  assessMarketCalendarSurprise,
  calendarFactMetricNames,
  eventWatchAnalysisVocabulary,
  marketCalendarPublicPolicy
} from '@capabilities/event-watch/browser'
import type { MacroCalendarProviderObservation, MacroCalendarProviderObservationSet } from '@capabilities/event-watch'

/**
 * derivatives 分析快照（positioning 档）的领域投影：宏观日历、资本、背离事实与查询证据。
 *
 * 这些都是产品 `buildMarketAnalysisContext` 现行口径的迁入副本（与 market-open / sentiment /
 * funds-ledger 的 buildSnapshot 同一条做法）：能力经本包与 dependsOn 公开入口取数，只有这里
 * 不跨能力 import 产品；等对应能力把投影提到公开入口后再改引。
 */
export const DERIVATIVES_SNAPSHOT_CAVEATS = Object.freeze({
  queryUnavailable: 'query-unavailable',
  queryEmpty: 'query-empty',
  queryStale: 'query-stale',
  notComparable: 'not-comparable',
  sourceHealthUnavailable: 'source-health-unavailable',
  macroCalendarUnavailable: 'macro-calendar-unavailable',
  macroCalendarEmpty: 'macro-calendar-empty',
  macroCalendarConsensusUnavailable: 'macro-calendar-consensus-unavailable',
  providerSurpriseNotComparable: 'provider-surprise-not-comparable',
  readerEnteredValue: 'reader-entered-value',
  etfUnavailable: 'etf-unavailable',
  maxItemsTruncated: 'max-items-truncated'
})

/** 与产品矩阵同序（missingDomains 使用）；事实排序用 CONTEXT_FACT_DOMAIN_ORDER。 */
export const POSITIONING_MATRIX_DOMAIN_ORDER: readonly AnalysisDomain[] = Object.freeze(['macro', 'capital', 'sentiment', 'funding', 'cross-asset'])
export const POSITIONING_FACT_DOMAIN_ORDER: readonly AnalysisDomain[] = Object.freeze(['macro', 'cross-asset', 'capital', 'sentiment', 'funding'])

const divergenceAnchorSource: Readonly<Record<string, string>> = Object.freeze({
  'liquidity-leverage': 'defillama-stablecoins',
  'flows-price': '0xrouter',
  'narrative-price': 'fear-greed'
})

function hashIdentity(value: unknown): string {
  let serialized = ''
  try { serialized = JSON.stringify(value) } catch { serialized = 'unavailable' }
  let hash = 2166136261
  for (let index = 0; index < serialized.length; index += 1) {
    hash = Math.imul(hash ^ serialized.charCodeAt(index), 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/** 与产品同一套查询证据身份：查询事实缺一证时补一条证据引用。 */
export function attachQueryEvidence(
  facts: AgentFact<AnalysisDomain>[],
  evidenceRefs: Map<string, AgentEvidenceRef>,
  asOf: string
): void {
  for (let index = 0; index < facts.length; index += 1) {
    const entry = facts[index]
    if (!entry || entry.evidenceRefId) continue
    const evidenceRefId = `query:${entry.sourceId}:${entry.domain}:${entry.subject}:${entry.metric}:${entry.observedAt ?? asOf}:${index}`
    const excerptHash = `query-${hashIdentity({
      sourceId: entry.sourceId,
      subject: entry.subject,
      metric: entry.metric,
      observedAt: entry.observedAt,
      value: entry.value
    })}`
    facts[index] = { ...entry, evidenceRefId }
    if (!evidenceRefs.has(evidenceRefId)) {
      evidenceRefs.set(evidenceRefId, {
        evidenceRefId,
        sourceId: entry.sourceId,
        sourceLabel: entry.sourceLabel,
        itemId: null,
        occurredAt: entry.observedAt,
        publishedAt: entry.observedAt,
        detectedAt: entry.observedAt,
        computedAt: asOf,
        visibleAt: asOf,
        excerptHash,
        ...(entry.sourceUrl ? { sourceUrl: entry.sourceUrl } : {})
      })
    }
  }
}

function pushDivergenceFacts(
  domain: AnalysisDomain,
  divergence: MarketDivergenceResult | undefined,
  asOf: string,
  facts: AgentFact<AnalysisDomain>[],
  pairs: readonly string[]
): number {
  if (!divergence || divergence.state !== 'available') return 0
  if (divergence.escalated) {
    facts.push(fact(domain, 'divergence', 'divergence-escalation', divergence.rows.length, null,
      'market-divergence', divergence.asOf, asOf, 'comparable', 'escalation', { identityFromEventOnly: true }))
  }
  let count = 0
  for (const row of divergence.rows) {
    if (!pairs.includes(row.pairId)) continue
    const oldest = row.legs.reduce<string>((instant, leg) => (leg.observedAt < instant ? leg.observedAt : instant), row.legs[0]!.observedAt)
    facts.push(fact(domain, 'divergence', `divergence-${row.pairId}`, row.direction, null,
      divergenceAnchorSource[row.pairId] ?? 'market-divergence', oldest, asOf, 'comparable', row.pairId, { identityFromEventOnly: true }))
    count += 1
  }
  return count + (divergence.escalated ? 1 : 0)
}

const ANALYSIS_ROWS_PER_ASSET = 5
const ETF_CUMULATIVE_WINDOWS = Object.freeze([3, 5, 20] as const)

/** 资本域投影（产品 `projectCapital` 同口径）：稳定币水平/变化 + ETF 日流/累计 + 资本域背离。 */
export function projectCapitalFacts(
  result: CapitalConditionsSnapshotResult | undefined,
  divergence: MarketDivergenceResult | undefined,
  asOf: string,
  facts: AgentFact<AnalysisDomain>[],
  caveats: Set<string>,
  observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>
): void {
  if (!result || result.state === 'unavailable') {
    observations.capital = observation('unavailable', 'unavailable', 0, 0, [DERIVATIVES_SNAPSHOT_CAVEATS.queryUnavailable])
    return
  }
  if (result.state === 'empty') {
    observations.capital = observation('empty', 'missing', 0, 0, [DERIVATIVES_SNAPSHOT_CAVEATS.queryEmpty])
    return
  }
  const core = result.coreStablecoins
  const rows: ReadonlyArray<readonly [string, string, number, string]> = [
    ['stablecoins', 'current-usd', core.currentUsd, 'USD'],
    ...([['1d', core.change1dUsd], ['7d', core.change7dUsd], ['30d', core.change30dUsd]] as const)
      .flatMap(([window, value]) => value === undefined ? [] : [['stablecoins', `change-${window}-usd`, value, 'USD'] as const])
  ]
  for (const [subject, metric, value, unit] of rows) {
    facts.push(fact('capital', subject, metric, value, unit, 'defillama-stablecoins', core.observedAt, asOf, 'comparable'))
  }
  let etfFactCount = 0
  if (result.etf.state === 'available') {
    for (const asset of [result.etf.btc, result.etf.eth]) {
      for (const row of asset.rows.slice(-ANALYSIS_ROWS_PER_ASSET)) {
        facts.push(fact('capital', asset.asset, 'etf-net-flow-usd', row.netFlowUsd, 'USD',
          result.etf.sourceId, row.observedAt, asOf, 'comparable', row.tradingDate))
        etfFactCount += 1
      }
      const windows = computeEtfCumulativeFlow(asset.rows, ETF_CUMULATIVE_WINDOWS)
      const newest = asset.rows.at(-1)
      if (windows === undefined || newest === undefined) continue
      for (const window of windows) {
        if (!window.complete) continue
        facts.push(fact('capital', asset.asset, `etf-net-flow-${window.windowDays}d-usd`, window.netFlowUsd, 'USD',
          result.etf.sourceId, newest.observedAt, asOf, 'comparable', `${window.windowDays}d`))
        etfFactCount += 1
      }
    }
  }
  const caveat = result.etf.state === 'unavailable' ? DERIVATIVES_SNAPSHOT_CAVEATS.etfUnavailable : undefined
  if (caveat) caveats.add(caveat)
  const divergenceFactCount = pushDivergenceFacts('capital', divergence, asOf, facts, ['liquidity-leverage', 'flows-price'])
  observations.capital = observation('available', 'fresh', rows.length + etfFactCount + divergenceFactCount, 0, caveat ? [caveat] : [])
}

const CALENDAR_TITLE_LOCALE = 'zh-CN'

function titleLocaleOf(title: string): 'zh-CN' | 'en-US' {
  return /[\u3400-\u9fff]/u.test(title) ? 'zh-CN' : 'en-US'
}

function machineValueOf(value: Readonly<{ displayValue: string; numericValue?: number }> | null | undefined): string {
  return value === null || value === undefined ? 'null' : String(value.numericValue ?? value.displayValue)
}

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

/** 宏观日历域（产品 `projectMacroCalendar` 同口径；event-watch 公开读口给原始观测）。 */
export function projectCalendarContext(
  provider: MacroCalendarProviderObservationSet | undefined,
  asOf: string,
  facts: AgentFact<AnalysisDomain>[],
  evidenceRefs: Map<string, AgentEvidenceRef>,
  caveats: Set<string>,
  observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>
): void {
  const providerEvents = provider?.observations ?? []
  for (const caveat of provider?.caveats ?? []) caveats.add(caveat)
  if (providerEvents.length === 0) caveats.add(DERIVATIVES_SNAPSHOT_CAVEATS.macroCalendarUnavailable)
  const events = dedupeEventLanguages(providerEvents, CALENDAR_TITLE_LOCALE)
  if (events.length === 0) {
    const readable = provider?.readState === 'available'
    observations.macro = readable
      ? observation('empty', 'missing', 0, 0, [DERIVATIVES_SNAPSHOT_CAVEATS.macroCalendarEmpty])
      : observation('unavailable', 'unavailable', 0, 0, [DERIVATIVES_SNAPSHOT_CAVEATS.macroCalendarUnavailable])
    caveats.add(readable ? DERIVATIVES_SNAPSHOT_CAVEATS.macroCalendarEmpty : DERIVATIVES_SNAPSHOT_CAVEATS.macroCalendarUnavailable)
    return
  }
  let factCount = 0
  for (const event of events) {
    if (!event.detectedAt || event.detectedAt > asOf || event.providerIds.length === 0) continue
    const sourceId = event.providerIds[0]!
    const evidenceRefId = `macro-calendar:${sourceId}:${event.eventKey}`
    if (!evidenceRefs.has(evidenceRefId)) {
      evidenceRefs.set(evidenceRefId, {
        evidenceRefId,
        sourceId,
        sourceLabel: sourceId,
        itemId: event.eventKey,
        occurredAt: event.scheduledAt ?? event.publishedAt ?? event.detectedAt,
        publishedAt: event.publishedAt ?? null,
        detectedAt: event.detectedAt,
        computedAt: asOf,
        visibleAt: asOf,
        excerptHash: `macro-${hashIdentity({
          eventKey: event.eventKey,
          detectedAt: event.detectedAt,
          actual: event.actual?.displayValue ?? null,
          previous: event.previous?.displayValue ?? null
        })}`
      })
    }
    const subjectLabel = calendarSubjectIsAKind(event.eventFamily)
      ? eventWatchAnalysisVocabulary.eventName[event.titleKey as keyof typeof eventWatchAnalysisVocabulary.eventName]
        ?? blankToUndefined(event.titleKey)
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
      caveats.add(DERIVATIVES_SNAPSHOT_CAVEATS.providerSurpriseNotComparable)
    }
    if (event.consensusState === 'unavailable') caveats.add(DERIVATIVES_SNAPSHOT_CAVEATS.macroCalendarConsensusUnavailable)
    if (names.readerEntered) caveats.add(DERIVATIVES_SNAPSHOT_CAVEATS.readerEnteredValue)
    for (const eventCaveat of event.caveats) caveats.add(eventCaveat)
  }
  if (factCount === 0) {
    observations.macro = observation('empty', 'missing', 0, 0, [DERIVATIVES_SNAPSHOT_CAVEATS.macroCalendarEmpty])
    caveats.add(DERIVATIVES_SNAPSHOT_CAVEATS.macroCalendarEmpty)
    return
  }
  observations.macro = observation('available', 'fresh', factCount, factCount, [])
}

/** 事实排序：产品上下文口径（域序 → observedAt 倒序 → factId 升序）。 */
export function sortPositioningFacts(facts: readonly AgentFact<AnalysisDomain>[]): readonly AgentFact<AnalysisDomain>[] {
  return [...facts].sort((left, right) =>
    POSITIONING_FACT_DOMAIN_ORDER.indexOf(left.domain) - POSITIONING_FACT_DOMAIN_ORDER.indexOf(right.domain)
    || (right.observedAt ?? '').localeCompare(left.observedAt ?? '')
    || left.factId.localeCompare(right.factId))
}
