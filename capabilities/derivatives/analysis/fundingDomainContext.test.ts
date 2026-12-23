import { describe, expect, it, vi } from 'vitest'

import {
  type AnalysisDomain,
  type MarketAnalysisDomainObservation
} from '@capabilities/shared-contracts'
import type { AgentFact } from '@platform/ai/analysis-run'
import { projectFundingDomain } from './fundingDomainContext'

const asOf = '2026-12-07T11:44:00.000Z'
const observedAt = '2026-12-07T10:00:00.000Z'

const funding = {
  state: 'available' as const, asOf,
  btc: [{ observedAt, ratePercent: 0.01 }],
  eth: [{ observedAt, ratePercent: -0.02 }]
}
const positioning = {
  state: 'available' as const, asOf, window: '24h' as const,
  btc: [{ observedAt, notionalUsd: 8_940_000_000 }],
  eth: [{ observedAt, notionalUsd: 2_460_000_000 }],
  liquidationHintsState: 'available' as const
}
const crowdingSnapshot = {
  state: 'available' as const,
  ratios: {
    btc: { observedAt, topPositions: 1.6476, topAccounts: 2.1368, allAccounts: 1.9621 },
    eth: { observedAt, topPositions: 1.7263, topAccounts: 2.3795, allAccounts: 1.6151 }
  }
}

function empty() {
  const facts: AgentFact[] = []
  const caveats = new Set<string>()
  const observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>> = {}
  return { facts, caveats, observations }
}

describe('资金域上下文装配', () => {
  it('reads both halves together and projects the funding domain', async () => {
    const service = {
      queryFundingRateHistory: vi.fn(async () => funding),
      queryOpenInterestHistory: vi.fn(async () => positioning)
    }
    const { facts, caveats, observations } = empty()
    await projectFundingDomain({ queryService: service, asOf, facts, caveats, observations })

    expect(service.queryFundingRateHistory).toHaveBeenCalledWith({ asOf })
    expect(service.queryOpenInterestHistory).toHaveBeenCalledWith({ asOf, window: '24h' })
    expect(observations.funding).toMatchObject({ queryState: 'available', freshness: 'fresh' })
    expect(facts.some(fact => fact.metric === 'funding-rate-percent')).toBe(true)
    expect(facts.some(fact => fact.metric === 'open-interest-notional-usd')).toBe(true)
    // 没配 0xRouter：不发拥挤度请求，只记「没配」缺口。
    expect(caveats.has('futures-crowding-not-configured')).toBe(true)
  })

  it('adds crowding facts when configured and snapshot is readable', async () => {
    const service = {
      queryFundingRateHistory: vi.fn(async () => funding),
      queryOpenInterestHistory: vi.fn(async () => positioning),
      hasFuturesCrowding: () => true,
      queryFuturesCrowdingSnapshot: vi.fn(async () => crowdingSnapshot)
    }
    const { facts, caveats, observations } = empty()
    await projectFundingDomain({ queryService: service, asOf, facts, caveats, observations })

    expect(service.queryFuturesCrowdingSnapshot).toHaveBeenCalledWith({ asOf })
    expect(facts.filter(fact => fact.metric.startsWith('long-short-ratio-'))).toHaveLength(6)
    expect(caveats.has('futures-crowding-not-configured')).toBe(false)
    expect(observations.funding).toMatchObject({ queryState: 'available' })
  })

  it('folds a failing read into an unavailable funding observation', async () => {
    const service = {
      queryFundingRateHistory: vi.fn(async () => { throw new Error('read failed') }),
      queryOpenInterestHistory: vi.fn(async () => positioning)
    }
    const { facts, caveats, observations } = empty()
    await projectFundingDomain({ queryService: service, asOf, facts, caveats, observations })

    expect(observations.funding).toMatchObject({
      queryState: 'unavailable',
      freshness: 'unavailable',
      caveats: ['query-unavailable']
    })
  })

  it('X4：queryAnalysisExtras 的预估费率/强平带/分位进快照，强平带必带估算 caveat', async () => {
    const extras = {
      asOf,
      premiumIndex: { state: 'available' as const, btc: { state: 'available' as const, observedAt, value: {
        nextFundingTime: '2026-12-24T08:00:00.000Z', estimatedFundingRatePercent: 0.0123, basisRatePercent: 0.0045
      } } },
      liquidationBands: { state: 'available' as const, btc: { state: 'available' as const, observedAt, value: {
        levels: [{ price: 99_000, notionalUsd: 150_000_000 }, { price: 101_000, notionalUsd: 80_000_000 }],
        totalNotionalUsd: 230_000_000, markPrice: 100_000
      } } },
      percentiles: { state: 'available' as const, btc: { state: 'available' as const, observedAt: asOf, value: {
        openInterestChange4hPct: 2.1, openInterestChange4hPercentile: 88.5, gaps: [] as const
      } } }
    }
    const service = {
      queryFundingRateHistory: vi.fn(async () => funding),
      queryOpenInterestHistory: vi.fn(async () => positioning),
      queryAnalysisExtras: vi.fn(async () => extras)
    }
    const { facts, caveats, observations } = empty()
    await projectFundingDomain({ queryService: service, asOf, facts, caveats, observations })

    expect(service.queryAnalysisExtras).toHaveBeenCalledWith({ asOf })
    expect(facts.some((entry) => entry.metric === 'funding-estimated-rate-percent')).toBe(true)
    expect(facts.some((entry) => entry.metric === 'liquidation-band-below-distance-pct')).toBe(true)
    expect(facts.some((entry) => entry.metric === 'open-interest-change-4h-percentile')).toBe(true)
    expect(caveats.has('derivatives-liquidation-bands-estimated')).toBe(true)
    expect(observations.funding).toMatchObject({ queryState: 'available' })
  })
})
