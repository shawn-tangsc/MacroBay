import { expect, it } from 'vitest'

import type { OptionSkewCardSection, FearGreedSnapshotResult } from '../../../contracts/intelligenceQueryContracts'
import { MARKET_ANALYSIS_CONTEXT_CAVEATS } from '../../../contracts/marketAnalysisContracts'
import type { AgentFact, AnalysisDomain } from '../../../contracts/marketAnalysisContracts'
import type { MarketAnalysisDomainObservation } from './domainObservationMerge'
import { projectSentiment } from './sentimentFactProjection'

const AS_OF = '2026-11-28T06:00:00.000Z'
const DAY = '2026-11-27'
const dayInstant = (day: string) => `${day}T00:00:00.000Z`

const greed = (overrides: Partial<Extract<FearGreedSnapshotResult, { state: 'available' }>> = {}): FearGreedSnapshotResult => ({
  state: 'available', asOf: AS_OF, score: 29, bucket: 'fear', observedAt: dayInstant(DAY), ...overrides
})

const skew = (overrides: Partial<Extract<OptionSkewCardSection, { state: 'available' }>> = {}): OptionSkewCardSection => ({
  state: 'available',
  latest: { riskReversal: 105, observedAt: dayInstant(DAY), tenorDays: 30, putIv25: 60, callIv25: 55, expiries: ['2026-12-25', '2026-12-26'] },
  direction: { kind: 'flat' },
  observedAt: dayInstant(DAY), latestDay: DAY, daysAgo: 0, stale: false, seriesStart: '2026-10-29',
  points: [
    { day: DAY, observedAt: dayInstant(DAY), riskReversal: 105 },
    { day: '2026-11-26', observedAt: dayInstant('2026-11-26'), riskReversal: 102 },
    { day: '2026-11-25', observedAt: dayInstant('2026-11-25'), riskReversal: 101 },
    { day: '2026-11-24', observedAt: dayInstant('2026-11-24'), riskReversal: 100 },
    { day: '2026-11-23', observedAt: dayInstant('2026-11-23'), riskReversal: 97 }
  ],
  ...overrides
})

function project(input: Readonly<{ index?: FearGreedSnapshotResult; optionSkew?: OptionSkewCardSection }>) {
  const facts: AgentFact[] = []
  const caveats = new Set<string>()
  const observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>> = {}
  projectSentiment(input.index, input.optionSkew, undefined, AS_OF, facts, caveats, observations)
  return { facts, caveats, observations }
}

it('projects both legs of the sentiment domain, each as its own fact', () => {
  const { facts, caveats, observations } = project({ index: greed(), optionSkew: skew() })
  expect(facts.map(fact => fact.metric)).toEqual([
    'fear-greed-index', 'option-skew-risk-reversal-points', 'option-skew-change-5d-points'
  ])
  const latest = facts.find(fact => fact.metric === 'option-skew-risk-reversal-points')
  expect(latest).toMatchObject({
    domain: 'sentiment', subject: 'market', value: 105, unit: 'points',
    sourceId: 'deribit-options',
    // 读数带自己的观察时刻，不是这一跑的 asOf：偏斜是判「昨天收盘时的保费」。
    observedAt: dayInstant(DAY)
  })
  // 五桶端点差：105 − 97 = 8 个波动点。
  expect(facts.find(fact => fact.metric === 'option-skew-change-5d-points')?.value).toBe(8)
  expect(caveats.size).toBe(0)
  expect(observations.sentiment).toMatchObject({ queryState: 'available', factCount: 3 })
})

it('omits the change fact when fewer than five day buckets exist, and never invents one', () => {
  const short = skew({ points: [
    { day: DAY, observedAt: dayInstant(DAY), riskReversal: 105 },
    { day: '2026-11-26', observedAt: dayInstant('2026-11-26'), riskReversal: 102 }
  ] })
  const { facts } = project({ index: greed(), optionSkew: short })
  expect(facts.map(fact => fact.metric)).toEqual(['fear-greed-index', 'option-skew-risk-reversal-points'])
})

it('names an unreadable skew leg as a gap instead of dropping it silently', () => {
  for (const state of [
    { state: 'unavailable' as const, failureCode: 'option-skew-query-unavailable' as const },
    { state: 'empty' as const },
    { state: 'not-connected' as const }
  ]) {
    const { facts, caveats } = project({ index: greed(), optionSkew: state })
    expect(facts.map(fact => fact.metric)).toEqual(['fear-greed-index'])
    // 指数还在，情绪那一半照样能写；缺的那一路必须写进缺口。
    expect(caveats.has(MARKET_ANALYSIS_CONTEXT_CAVEATS.optionSkewUnavailable)).toBe(true)
  }
})

it('stays quiet about skew that was never wired, because that is not a failed read', () => {
  const { facts, caveats } = project({ index: greed() })
  expect(facts.map(fact => fact.metric)).toEqual(['fear-greed-index'])
  expect(caveats.has(MARKET_ANALYSIS_CONTEXT_CAVEATS.optionSkewUnavailable)).toBe(false)
})

it('keeps a stale skew reading as a fact and says it is stale', () => {
  const { facts, caveats } = project({ index: greed(), optionSkew: skew({ stale: true, daysAgo: 3 }) })
  expect(facts.some(fact => fact.metric === 'option-skew-risk-reversal-points')).toBe(true)
  expect(caveats.has(MARKET_ANALYSIS_CONTEXT_CAVEATS.queryStale)).toBe(true)
})

it('keeps the domain usable when the index is unreadable but skew answers', () => {
  const { facts, observations } = project({ index: { state: 'unavailable', failureCode: 'fear-greed-query-unavailable' }, optionSkew: skew() })
  expect(facts.map(fact => fact.metric)).toEqual(['option-skew-risk-reversal-points', 'option-skew-change-5d-points'])
  // 只按指数那一条腿判域状态，就会把唯一拿得到的读数报成「不可用」。
  expect(observations.sentiment).toMatchObject({ queryState: 'available', factCount: 2 })
})

it('reports the domain unavailable only when nothing could be read at all', () => {
  const { facts, observations } = project({ index: { state: 'unavailable', failureCode: 'fear-greed-query-unavailable' }, optionSkew: { state: 'empty' } })
  expect(facts).toEqual([])
  expect(observations.sentiment).toMatchObject({ queryState: 'unavailable', factCount: 0 })
})
