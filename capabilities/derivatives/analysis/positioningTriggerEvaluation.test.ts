import { describe, expect, it } from 'vitest'

import {
  crossedTiers,
  evaluateDailyTiers,
  evaluateLeadingTriggers,
  isSettlementReading,
  type PositioningGateAssetState,
  type PositioningGateState
} from './positioningTriggerEvaluation'

const asOf = '2026-12-24T01:15:00.000Z'

function stateWith(overrides: Readonly<{ BTC?: PositioningGateAssetState; ETH?: PositioningGateAssetState }>): PositioningGateState {
  return { asOf, assets: { BTC: overrides.BTC ?? {}, ETH: overrides.ETH ?? {} } }
}

const crowdLong: PositioningGateAssetState = {
  openInterestChange4hPct: 2.4,
  openInterestChange4hPercentile: 96,
  fundingRatePct: 0.032,
  fundingRatePercentile: 97,
  ratioTopPositions: 1.48,
  ratioTopPositionsPercentile: 93
}

describe('evaluateLeadingTriggers', () => {
  it('fires crowd-buildup high when the three crowded readings line up', () => {
    const { hits } = evaluateLeadingTriggers(stateWith({ BTC: crowdLong }))
    const hit = hits.find(entry => entry.triggerType === 'crowd-buildup')
    expect(hit).toMatchObject({
      asset: 'BTC', strength: 'high', side: 'long', moduleId: 'open-interest',
      observedAt: '2026-12-24T00:00:00.000Z', bucketMs: 4 * 60 * 60_000
    })
    expect(hit?.values).toMatchObject({ openInterestChange4hPercentile: 96, fundingRatePct: 0.032 })
  })

  it('does not fire crowd-buildup when a percentile is missing (named gap, no guess)', () => {
    const { hits, gaps } = evaluateLeadingTriggers(stateWith({
      BTC: { ...crowdLong, openInterestChange4hPercentile: undefined }
    }))
    expect(hits.filter(entry => entry.triggerType === 'crowd-buildup')).toEqual([])
    expect(gaps).toContainEqual(expect.objectContaining({
      triggerType: 'crowd-buildup', asset: 'BTC', reason: 'insufficient-samples',
      readingKeys: ['open-interest-change-4h-percentile']
    }))
  })

  it('fires crowd-buildup short for negative funding and low ratio percentile', () => {
    const { hits } = evaluateLeadingTriggers(stateWith({
      ETH: {
        ...crowdLong, fundingRatePct: -0.032, fundingRatePercentile: 3,
        ratioTopPositions: 0.82, ratioTopPositionsPercentile: 5
      }
    }))
    expect(hits.find(entry => entry.triggerType === 'crowd-buildup')).toMatchObject({ asset: 'ETH', side: 'short', strength: 'high' })
  })

  it('fires liq-band-near on the nearer side when its thickness share reaches 10%', () => {
    const { hits } = evaluateLeadingTriggers(stateWith({
      BTC: {
        liquidationTotalNotionalUsd: 10_000_000_000,
        liquidationBandBelowDistancePct: 2.1,
        liquidationBandBelowNotionalUsd: 1_200_000_000,
        liquidationBandAboveDistancePct: 6,
        liquidationBandAboveNotionalUsd: 2_000_000_000
      }
    }))
    expect(hits.find(entry => entry.triggerType === 'liq-band-near')).toMatchObject({
      asset: 'BTC', strength: 'medium', side: 'below',
      observedAt: '2026-12-24T01:15:00.000Z', bucketMs: 15 * 60_000
    })
  })

  it('does not fire liq-band-near for a thin or far band', () => {
    const thin = evaluateLeadingTriggers(stateWith({
      BTC: {
        liquidationTotalNotionalUsd: 10_000_000_000,
        liquidationBandBelowDistancePct: 1.0,
        liquidationBandBelowNotionalUsd: 500_000_000
      }
    }))
    expect(thin.hits.filter(entry => entry.triggerType === 'liq-band-near')).toEqual([])
    const far = evaluateLeadingTriggers(stateWith({
      BTC: {
        liquidationTotalNotionalUsd: 10_000_000_000,
        liquidationBandBelowDistancePct: 5.2,
        liquidationBandBelowNotionalUsd: 2_000_000_000
      }
    }))
    expect(far.hits.filter(entry => entry.triggerType === 'liq-band-near')).toEqual([])
  })

  it('fires funding-pre-settlement inside the 60-minute window when the estimate flips or is crowded', () => {
    const inside = evaluateLeadingTriggers(stateWith({
      BTC: {
        fundingNextSettlementAt: '2026-12-24T02:00:00.000Z',
        fundingRatePct: 0.004,
        fundingEstimatedRatePct: -0.021
      }
    }))
    expect(inside.hits.find(entry => entry.triggerType === 'funding-pre-settlement')).toMatchObject({
      asset: 'BTC', strength: 'medium', moduleId: 'funding-rate',
      observedAt: '2026-12-24T02:00:00.000Z', bucketMs: 8 * 60 * 60_000
    })
    const crowded = evaluateLeadingTriggers(stateWith({
      BTC: {
        fundingNextSettlementAt: '2026-12-24T02:00:00.000Z',
        fundingRatePct: 0.05,
        fundingEstimatedRatePct: 0.04
      }
    }))
    expect(crowded.hits.find(entry => entry.triggerType === 'funding-pre-settlement')?.strength).toBe('high')
  })

  it('does not fire funding-pre-settlement outside the window or when the estimate stays neutral', () => {
    const outside = evaluateLeadingTriggers(stateWith({
      BTC: { fundingNextSettlementAt: '2026-12-24T04:00:00.000Z', fundingRatePct: 0.004, fundingEstimatedRatePct: -0.021 }
    }))
    expect(outside.hits.filter(entry => entry.triggerType === 'funding-pre-settlement')).toEqual([])
    expect(outside.gaps).toContainEqual(expect.objectContaining({ triggerType: 'funding-pre-settlement', reason: 'not-applicable' }))
    const quiet = evaluateLeadingTriggers(stateWith({
      BTC: { fundingNextSettlementAt: '2026-12-24T02:00:00.000Z', fundingRatePct: 0.008, fundingEstimatedRatePct: 0.009 }
    }))
    expect(quiet.hits.filter(entry => entry.triggerType === 'funding-pre-settlement')).toEqual([])
  })

  it('fires the three quadrant-leading triggers and escalates on the 15m bucket', () => {
    const base = { openInterestChange4hPct: 2.5 }
    expect(evaluateLeadingTriggers(stateWith({ BTC: { ...base, priceReturn4hPct: 2.1 } }))
      .hits.find(entry => entry.triggerType === 'new-long')).toMatchObject({ strength: 'medium' })
    expect(evaluateLeadingTriggers(stateWith({ BTC: { openInterestChange4hPct: -2.4, priceReturn4hPct: 2.3 } }))
      .hits.find(entry => entry.triggerType === 'short-covering')).toMatchObject({ strength: 'medium' })
    expect(evaluateLeadingTriggers(stateWith({ BTC: { openInterestChange4hPct: 2.6, priceReturn4hPct: -1.8 } }))
      .hits.find(entry => entry.triggerType === 'new-short')).toMatchObject({ strength: 'medium' })
    expect(evaluateLeadingTriggers(stateWith({
      BTC: { ...base, priceReturn4hPct: 2.1, priceReturn15mPct: 0.9, openInterestChange15mPct: 1.6 }
    })).hits.find(entry => entry.triggerType === 'new-long')?.strength).toBe('high')
  })

  it('fires divergence when top positions and all accounts move oppositely by at least 2%', () => {
    const { hits } = evaluateLeadingTriggers(stateWith({
      BTC: {
        ratioTopPositions: 0.976, ratioTopPositionsPrevious: 1,
        ratioAllAccounts: 1.026, ratioAllAccountsPrevious: 1
      }
    }))
    expect(hits.find(entry => entry.triggerType === 'divergence')).toMatchObject({
      asset: 'BTC', strength: 'medium', bucketMs: 60 * 60_000
    })
    const same = evaluateLeadingTriggers(stateWith({
      BTC: {
        ratioTopPositions: 1.03, ratioTopPositionsPrevious: 1,
        ratioAllAccounts: 1.03, ratioAllAccountsPrevious: 1
      }
    }))
    expect(same.hits.filter(entry => entry.triggerType === 'divergence')).toEqual([])
  })
})

describe('daily tiers and settlement reading', () => {
  const tiersState = stateWith({
    BTC: {
      openInterestChange24hPct: 1.66, priceReturn24hPct: 3.7,
      fundingRatePct: 0.008, liquidationBandBelowDistancePct: 2.1,
      openInterestChange4hPercentile: 95, ratioTopPositionsPercentile: 92
    }
  })

  it('reads the four tiers per asset and detects cross-tier changes', () => {
    const tiers = evaluateDailyTiers(tiersState)
    expect(tiers.BTC).toMatchObject({
      positionState: { state: 'new-long', missing: [] },
      fundingTier: 'neutral', distanceTier: 'near',
      openInterestPercentileTier: 'high', ratioPercentileTier: 'high'
    })
    const moved = evaluateDailyTiers(stateWith({
      BTC: { ...tiersState.assets.BTC, priceReturn24hPct: -1.2, fundingRatePct: 0.05, liquidationBandBelowDistancePct: 1.2 }
    }))
    expect(crossedTiers(tiers, moved).map(entry => entry.cross)).toEqual(expect.arrayContaining([
      'position-state-change', 'funding-tier-change', 'distance-tier-change'
    ]))
    expect(crossedTiers(undefined, tiers)).toEqual([])
  })

  it('marks the settlement full reading only inside the 15-minute window after a settlement', () => {
    expect(isSettlementReading({
      asOf: '2026-12-24T00:05:00.000Z',
      assets: { BTC: { fundingNextSettlementAt: '2026-12-24T08:00:00.000Z' }, ETH: {} }
    })).toBe(true)
    expect(isSettlementReading({
      asOf: '2026-12-24T01:15:00.000Z',
      assets: { BTC: { fundingNextSettlementAt: '2026-12-24T08:00:00.000Z' }, ETH: {} }
    })).toBe(false)
  })
})
