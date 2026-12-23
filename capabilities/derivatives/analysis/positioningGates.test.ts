import { describe, expect, it } from 'vitest'

import { fundingSignFlipPolicy } from '../contracts/fundingSignFlip'
import { liquidationHintPolicy, positioningPolicy } from '../contracts/openInterestPositioning'
import {
  positioningGatePolicy,
  positioningGateTriggerIds,
  positioningGateTriggers
} from './positioningGates'

/**
 * X3 闸门表守卫：建议默认值、可调，但只能有一份。
 * 数值改了要同步文档 §5.3 / §6.2 与 SKILL；这里钉住当前提交值不被人静默改掉。
 */
describe('positioning gate table (2026-12-24 X3)', () => {
  it('has all eleven trigger types with the agreed phase and bucket', () => {
    expect([...positioningGateTriggerIds]).toEqual([
      'crowd-buildup', 'liq-band-near', 'funding-pre-settlement', 'funding-sign-flip', 'oi-flush',
      'short-covering', 'new-long', 'new-short', 'divergence', 'daily', 'data-gap'
    ])
    expect(positioningGateTriggers['crowd-buildup'].phase).toBe('leading')
    expect(positioningGateTriggers['liq-band-near'].phase).toBe('leading')
    expect(positioningGateTriggers['funding-pre-settlement'].phase).toBe('leading')
    expect(positioningGateTriggers['short-covering'].phase).toBe('leading')
    expect(positioningGateTriggers['new-long'].phase).toBe('leading')
    expect(positioningGateTriggers['new-short'].phase).toBe('leading')
    expect(positioningGateTriggers.divergence.phase).toBe('leading')
    // 旧两条降级为确认 / 记录，不作预警。
    expect(positioningGateTriggers['oi-flush'].phase).toBe('confirm')
    expect(positioningGateTriggers['funding-sign-flip'].phase).toBe('confirm')
    expect(positioningGateTriggers.daily.phase).toBe('routine')
    expect(positioningGateTriggers['data-gap'].phase).toBe('gap')
    for (const id of positioningGateTriggerIds) {
      expect(positioningGateTriggers[id].uniqueKey.length).toBeGreaterThan(0)
    }
  })

  it('keeps the proposed quantiles, sample floors and windows', () => {
    expect(positioningGatePolicy.sampleMinimums).toEqual({
      openInterestGrowth: 100,
      fundingRate: 40,
      longShortRatio: 120
    })
    expect(positioningGatePolicy.windows.signalBucketMs).toBe(15 * 60_000)
    expect(positioningGatePolicy.windows.quadrantBucketMs).toBe(4 * 60 * 60_000)
    expect(positioningGatePolicy.windows.divergenceBucketMs).toBe(60 * 60_000)
    expect(positioningGatePolicy.windows.fundingPreSettlementLeadMs).toBe(60 * 60_000)
    expect(positioningGatePolicy.quantiles).toEqual({
      openInterestGrowth: 90,
      openInterestGrowthExtreme: 95,
      fundingRateHigh: 80,
      fundingRateExtreme: 95,
      longShortRatioHigh: 90,
      longShortRatioLow: 10
    })
    expect(positioningGatePolicy.crowdBuildup.fundingQuantile).toBe(80)
    expect(positioningGatePolicy.crowdBuildup.fundingExtremeQuantile).toBe(95)
    expect(positioningGatePolicy.crowdBuildup.longShortRatioShortBelow).toBe(1.0)
  })

  it('keeps the liquidation band, funding pre-settlement, quadrant and divergence thresholds', () => {
    expect(positioningGatePolicy.liquidationBandNear).toEqual({
      nearDistancePct: 3,
      extremeDistancePct: 1.5,
      minimumThicknessShare: 0.1
    })
    expect(positioningGatePolicy.fundingPreSettlement.leadMs).toBe(60 * 60_000)
    expect(positioningGatePolicy.fundingPreSettlement.flipFloorPct).toBe(0.004)
    expect(positioningGatePolicy.fundingPreSettlement.crowdedPct).toBe(0.03)
    expect(positioningGatePolicy.quadrant).toEqual({
      priceMove4hPct: 1.5,
      openInterestMove4hPct: 2.0,
      escalationPrice15mPct: 0.8,
      escalationOpenInterest15mPct: 1.5
    })
    expect(positioningGatePolicy.divergence).toEqual({ changePct: 2, strongChangePct: 4, quietChangePct: 0.5 })
  })

  it('derives shared thresholds from the existing policies instead of a second copy', () => {
    expect(positioningGatePolicy.funding.neutralBandPct).toBe(positioningPolicy.fundingNeutralBandPct)
    expect(positioningGatePolicy.funding.crowdedPct).toBe(positioningPolicy.fundingCrowdedPct)
    expect(positioningGatePolicy.funding.signFlipFloorPct).toBe(fundingSignFlipPolicy.floorPct)
    expect(positioningGatePolicy.confirmations.oiFlush).toBe(liquidationHintPolicy)
    expect(positioningGatePolicy.confirmations.fundingSignFlip).toBe(fundingSignFlipPolicy)
  })

  it('keeps the merge window / daily read policy and the old two are confirm-only', () => {
    expect(positioningGatePolicy.notificationMergeWindowMs).toBe(2 * 60 * 60 * 1_000)
    expect(positioningGatePolicy.daily).toMatchObject({
      cadenceMs: 15 * 60_000,
      modelCall: false,
      push: false
    })
    expect(positioningGatePolicy.daily.crossTier).toContain('position-state-change')
    expect(positioningGatePolicy.daily.crossTier).toContain('funding-tier-change')
    expect(positioningGatePolicy.scope).toEqual({
      venue: 'binance-usdm-futures',
      assets: ['BTC', 'ETH'],
      window: '24h'
    })
  })
})
