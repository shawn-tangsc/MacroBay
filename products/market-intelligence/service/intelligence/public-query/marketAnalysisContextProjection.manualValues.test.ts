import { expect, it } from 'vitest'

import type { AgentFact } from '../../../contracts/marketAnalysisContracts'
import { MARKET_ANALYSIS_CONTEXT_CAVEATS, MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS } from '../../../contracts/marketAnalysisContracts'
import type { MacroCalendarProviderObservation } from '../macro-calendar/marketCalendarObservationNormalization'
import type { MarketAnalysisDomainObservation } from './marketAnalysisContextProjection'
import { projectMacroCalendar } from './marketAnalysisContextProjection'

/**
 * 读者自己填的数进分析：**来源即指标名**（技术方案 v2 §5）。
 *
 * 一句上下文级 caveat 让模型不知道是哪一条，于是「引用时要说明来源」这条规则变得不可执行，
 * 反而更容易把某个真实市场预期的数说成读者填的。所以三条事实各自换名字，值只出现一次。
 */
const asOf = '2026-11-28T06:00:00.000Z'

function observation(overrides: Partial<MacroCalendarProviderObservation> = {}): MacroCalendarProviderObservation {
  return {
    eventKey: 'market-observation-us-cpi-2026-m09', releaseGroupKey: 'market-observation-us-cpi-2026-m09',
    eventFamily: 'economic-indicator', titleKey: '美国 核心 CPI 年率', countryCode: 'US', importance: 'high',
    periodKey: '2026-M09', lifecycleState: 'released', coverage: 'available',
    scheduledDate: '2026-10-15', scheduledAt: '2026-10-15T12:30:00.000Z', publishedAt: '2026-10-15T12:31:00.000Z',
    detectedAt: '2026-10-15T11:31:00.000Z', providerIds: ['macro-calendar-0xrouter-economic-data'],
    caveats: [], actual: { displayValue: '3.5%' }, consensus: { displayValue: '3.4%' },
    consensusState: 'available', surprise: 'beat', ...overrides
  } as MacroCalendarProviderObservation
}

function project(events: readonly MacroCalendarProviderObservation[]): Readonly<{ facts: readonly AgentFact[]; caveats: ReadonlySet<string> }> {
  const facts: AgentFact[] = []
  const evidenceRefs = new Map()
  const caveats = new Set<string>()
  const observations: Partial<Record<string, MarketAnalysisDomainObservation>> = {}
  projectMacroCalendar({ official: undefined, provider: { observations: events, caveats: [] } as never },
    asOf, facts, evidenceRefs as never, caveats, observations as never)
  return { facts, caveats }
}

const metricsOf = (facts: readonly AgentFact[]) => facts.map(fact => fact.metric)
const valueOf = (facts: readonly AgentFact[], metric: string) => facts.find(fact => fact.metric === metric)?.value

it('names the reader\'s numbers after their source instead of the neutral metric', () => {
  const { facts, caveats } = project([observation({ valueSources: { actual: 'manual', consensus: 'manual', updatedAt: '2026-11-28T04:10:00.000Z' } })])

  expect(valueOf(facts, MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.readerEnteredActual)).toBe('3.5%')
  expect(valueOf(facts, MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.readerEnteredConsensus)).toBe('3.4%')
  // 值只出现一次：中性名字那几条不再并列出现。
  expect(metricsOf(facts)).not.toContain(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.actual)
  expect(metricsOf(facts)).not.toContain(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.consensus)
  // 增补一句汇总，供读者在诊断里一眼看到这类输入存在。
  expect(caveats.has(MARKET_ANALYSIS_CONTEXT_CAVEATS.readerEnteredValue)).toBe(true)
})

it('renames only the side the reader filled', () => {
  const { facts } = project([observation({ valueSources: { actual: 'source', consensus: 'manual', updatedAt: '2026-11-28T04:10:00.000Z' } })])

  expect(valueOf(facts, MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.actual)).toBe('3.5%')
  expect(valueOf(facts, MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.readerEnteredConsensus)).toBe('3.4%')
})

it('renames the surprise when either input was entered by hand', () => {
  const { facts } = project([observation({ valueSources: { actual: 'manual', consensus: 'source', updatedAt: '2026-11-28T04:10:00.000Z' } })])

  expect(metricsOf(facts)).toContain(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.readerEnteredSurprise)
  expect(metricsOf(facts)).not.toContain(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.surprise)
})

it('keeps the neutral names and no summary caveat for a row nobody touched', () => {
  const { facts, caveats } = project([observation()])

  expect(valueOf(facts, MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.actual)).toBe('3.5%')
  expect(metricsOf(facts)).toContain(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.surprise)
  expect(caveats.has(MARKET_ANALYSIS_CONTEXT_CAVEATS.readerEnteredValue)).toBe(false)
})
