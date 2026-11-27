import { expect, it } from 'vitest'

import type { AgentFact } from '../../../contracts/marketAnalysisContracts'
import { MARKET_ANALYSIS_CONTEXT_CAVEATS, MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS } from '../../../contracts/marketAnalysisContracts'
import type { MacroEconomicCalendarMonthResult } from '../macro-calendar/macroEconomicCalendarQueryService'
import { createMacroEconomicCalendarQueryService, macroEconomicCalendarQueryPolicy } from '../macro-calendar/macroEconomicCalendarQueryService'
import type { MacroCalendarRevision } from '../macro-calendar/macroCalendarContracts'
import { createMacroCalendarValueOverrideCache, createMacroCalendarValueOverrideStore } from '../macro-calendar/macroCalendarValueOverrideStore'
import type { MarketAnalysisDomainObservation } from './marketAnalysisContextProjection'
import { projectMacroCalendar } from './marketAnalysisContextProjection'

/**
 * 读者自己填的数进不进分析（技术方案 §5）。
 *
 * include 的理由：读者填这两个数就是为了让预期差成立；分析看不到，详情说 `beat`、分析说「没有预期」，
 * 两处矛盾。但人工值必须以「读者录入」的身份进——它既不是官方发布，也不是市场共识。
 */
const asOf = '2026-11-28T06:00:00.000Z'

function observation(overrides: Record<string, unknown> = {}) {
  return {
    eventKey: 'US.CORE_CPI.RELEASE.2026-M09', releaseGroupKey: 'US.CORE_CPI.RELEASE.2026-M09',
    eventFamily: 'consumer-price-index', titleKey: 'cpi', countryCode: 'US', importance: 'high' as const,
    periodKey: '2026-M09', lifecycleState: 'released' as const, coverage: 'available' as const,
    scheduledDate: '2026-10-15', detectedAt: '2026-10-15T11:31:00.000Z', publishedAt: '2026-10-15T12:31:00.000Z',
    providerIds: ['macro-calendar-bls'], caveats: [] as readonly string[],
    actual: { displayValue: '3.1%' }, consensus: null, consensusState: 'unavailable' as const, surprise: 'consensus-unavailable' as const,
    ...overrides
  }
}

function project(events: readonly Record<string, unknown>[], at = asOf): Readonly<{
  facts: readonly AgentFact[]; caveats: ReadonlySet<string>
}> {
  const facts: AgentFact[] = []
  const evidenceRefs = new Map()
  const caveats = new Set<string>()
  const observations: Partial<Record<string, MarketAnalysisDomainObservation>> = {}
  projectMacroCalendar(
    { official: { state: 'available', asOf: at, events } as unknown as MacroEconomicCalendarMonthResult, provider: undefined },
    at, facts, evidenceRefs as never, caveats, observations as never)
  return { facts, caveats }
}

const valueOf = (facts: readonly AgentFact[], metric: string) =>
  facts.find(fact => fact.metric === metric)?.value

it('carries the reader-entered value into the facts, and names it as the reader\'s rather than the source\'s', () => {
  const { facts, caveats } = project([observation({
    actual: { displayValue: '3.5%' }, consensus: { displayValue: '3.4%' }, consensusState: 'available', surprise: 'beat',
    valueSources: { actual: 'manual', consensus: 'manual', updatedAt: '2026-11-28T04:10:00.000Z' }
  })])

  expect(valueOf(facts, MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.actual)).toBe('3.5%')
  expect(valueOf(facts, MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.consensus)).toBe('3.4%')
  // One caveat, on the context: it says these numbers are not official.
  expect(caveats.has(MARKET_ANALYSIS_CONTEXT_CAVEATS.readerEnteredValue)).toBe(true)
})

it('raises the same caveat when only the expectation was entered by hand', () => {
  const { caveats } = project([observation({
    consensus: { displayValue: '3.4%' }, consensusState: 'available', surprise: 'miss',
    valueSources: { actual: 'source', consensus: 'manual', updatedAt: '2026-11-28T04:10:00.000Z' }
  })])

  expect(caveats.has(MARKET_ANALYSIS_CONTEXT_CAVEATS.readerEnteredValue)).toBe(true)
})

it('stays silent for an event nobody edited, so the caveat means something', () => {
  const { caveats } = project([observation()])

  expect(caveats.has(MARKET_ANALYSIS_CONTEXT_CAVEATS.readerEnteredValue)).toBe(false)
})

it('shows history the source value when the reader wrote the number later, with no caveat', () => {
  // 端到端：查询服务负责 as-of 过滤，投影只是读那一份视图——它不重新判优先级。
  const eventKey = 'US.FOMC.2026-12-09'
  const revision: MacroCalendarRevision = {
    revisionId: 'fed-1', eventKey, releaseGroupKey: eventKey, eventFamily: 'fomc', eventNameKey: 'fomc', countryCode: 'US',
    importance: 'high', periodKey: '2026-12-09', scheduledDate: '2026-12-09', lifecycleState: 'released',
    revisionKind: 'official-release', providerId: 'macro-calendar-fed',
    descriptorId: macroEconomicCalendarQueryPolicy.fedDecisionDescriptorId,
    actual: { displayValue: '3.1%', numericValue: 3.1, unit: 'percent' }, publishedAt: '2026-12-09T19:00:00.000Z',
    detectedAt: '2026-12-09T19:01:00.000Z', recordedAt: '2026-12-09T19:01:00.000Z',
    sourceUrl: 'https://official.invalid/decision', evidenceHash: 'decision-evidence', evidenceRefs: [],
    snapshotHash: 'decision-hash', parserVersion: 'fixture-v1', caveats: []
  }
  const store = createMacroCalendarValueOverrideStore({
    readAll: async () => [{ eventKey, actual: { displayValue: '3.5%' }, consensus: { displayValue: '3.4%' }, updatedAt: '2026-12-09T20:00:00.000Z' }],
    writeAll: async () => undefined
  })
  const cache = createMacroCalendarValueOverrideCache(store)
  const service = createMacroEconomicCalendarQueryService({
    repository: { listEffectiveMonthAsOf: () => [revision], getEffectiveEventAsOf: () => revision } as never,
    valueOverrides: cache
  })

  return cache.refresh().then(() => {
    const before = service.queryMonth({ month: '2026-12', asOf: '2026-12-09T19:30:00.000Z' })
    const eventsBefore = before.state === 'available' ? before.events : []
    const projectedBefore = project(eventsBefore as unknown as readonly Record<string, unknown>[], '2026-12-09T19:30:00.000Z')
    expect(valueOf(projectedBefore.facts, MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.actual)).toBe('3.1%')
    expect(projectedBefore.caveats.has(MARKET_ANALYSIS_CONTEXT_CAVEATS.readerEnteredValue)).toBe(false)

    const after = service.queryMonth({ month: '2026-12', asOf: '2026-12-10T00:00:00.000Z' })
    const eventsAfter = after.state === 'available' ? after.events : []
    const projectedAfter = project(eventsAfter as unknown as readonly Record<string, unknown>[], '2026-12-10T00:00:00.000Z')
    expect(valueOf(projectedAfter.facts, MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.actual)).toBe('3.5%')
    expect(projectedAfter.caveats.has(MARKET_ANALYSIS_CONTEXT_CAVEATS.readerEnteredValue)).toBe(true)
  })
})
