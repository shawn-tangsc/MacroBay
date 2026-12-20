import { describe, expect, it } from 'vitest'

import { readableAnalysisFactValue } from '@capabilities/briefing/browser'
import { mergeAnalysisModelVocabulary } from '@capabilities/shared-contracts'
import type { AgentFact } from '@platform/ai/analysis-run'
import type { FundingRateHistoryResult } from '../contracts/fundingRateHistoryContracts'
import type { OpenInterestHistoryResult } from '../contracts/openInterestHistory'
import { derivativesAnalysisVocabulary } from './analysisVocabulary'
import { projectFunding } from './fundingDomainProjection'

const asOf = '2026-10-29T00:00:00.000Z'
const at = (minutesAgo: number) => new Date(Date.parse(asOf) - minutesAgo * 60_000).toISOString()

const funding: FundingRateHistoryResult = {
  state: 'available',
  asOf,
  btc: [24, 16, 8, 0].map(hours => ({ observedAt: at(hours * 60), ratePercent: hours === 0 ? 0.0062 : 0.0121 })),
  eth: [24, 16, 8, 0].map(hours => ({ observedAt: at(hours * 60), ratePercent: hours === 0 ? -0.0031 : 0.0002 }))
}

const positioning: OpenInterestHistoryResult = {
  state: 'available',
  asOf,
  window: '24h',
  btc: [{ observedAt: at(15), notionalUsd: 8_940_000_000 }],
  eth: [{ observedAt: at(15), notionalUsd: 2_460_000_000 }],
  change: { btc: { h1Pct: -0.4, h24Pct: -6.5 }, eth: { h1Pct: 0.2, h24Pct: 6.4 } },
  liquidationHintsState: 'available'
}

function project(oi: OpenInterestHistoryResult | undefined) {
  const facts: AgentFact[] = []
  const caveats = new Set<string>()
  const observations = {}
  projectFunding(funding, oi, asOf, facts, caveats, observations)
  return facts.filter(fact => fact.sourceId === 'binance-futures-positioning' && ['open-interest-notional-usd', 'open-interest-change-24h-pct', 'positioning-state'].includes(fact.metric))
}

describe('open interest facts', () => {
  it('carries the level, the 24h direction and the state per asset', () => {
    const facts = project(positioning)
    expect(facts).toHaveLength(6)
    expect(facts.find(fact => fact.subject === 'BTC' && fact.metric === 'open-interest-notional-usd')?.value).toBe(8_940_000_000)
    expect(facts.find(fact => fact.subject === 'BTC' && fact.metric === 'open-interest-change-24h-pct')?.value).toBe(-6.5)
    expect(facts.find(fact => fact.subject === 'BTC' && fact.metric === 'positioning-state')?.value).toBe('deleveraging')
    // ETH: open interest up 6.4% while the rate is negative — the crowding case, not the refill one.
    expect(facts.find(fact => fact.subject === 'ETH' && fact.metric === 'positioning-state')?.value).toBe('short-crowded')
  })

  it('keeps one identity per metric so a moving number reads as changed, not added', () => {
    const first = project(positioning).map(fact => fact.factId).sort()
    const later = project({ ...positioning, btc: [{ observedAt: at(0), notionalUsd: 8_900_000_000 }] }).map(fact => fact.factId).sort()
    expect(later).toEqual(first)
  })

  it('drops the change and the state when the reference buckets are missing', () => {
    // 契约里 `change` 两个资产都在，缺的是**那一个数**：BTC 的 24h 参照桶没了，写空对象、
    // 不写一个假的数——投影据此不给 BTC 出 change 事实。
    const sparse = project({ ...positioning, change: { btc: {}, eth: { h24Pct: 2.7 } } })
    expect(sparse.filter(fact => fact.subject === 'BTC').map(fact => fact.metric)).toEqual(['open-interest-notional-usd'])
  })

  it('adds nothing when the positioning half is unavailable', () => {
    expect(project({ state: 'unavailable', failureCode: 'open-interest-history-query-unavailable' })).toHaveLength(0)
    expect(project(undefined)).toHaveLength(0)
  })

  it('names the state in Chinese for the model instead of handing it the identifier', () => {
    const vocabulary = mergeAnalysisModelVocabulary(derivativesAnalysisVocabulary)
    expect(readableAnalysisFactValue(vocabulary, 'positioning-state', 'deleveraging', null)).toBe('去杠杆 · 多头减仓')
    expect(readableAnalysisFactValue(vocabulary, 'open-interest-notional-usd', 8_940_000_000, 'USD')).toContain('亿')
  })
})
