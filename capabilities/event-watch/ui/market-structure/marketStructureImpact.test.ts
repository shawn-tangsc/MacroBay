import { describe, expect, it } from 'vitest'

import { marketStructureImpactCopyBase, marketStructureImpactOf } from './marketStructureImpact'

const resolveKey = (key: string): string => key

describe('市场结构日 · 固定解读', () => {
  it('五类结构日按事件码取各自的机制文案，黑五与半日市不出这一块', () => {
    expect(marketStructureImpactOf('evt.quad-witching', resolveKey)?.line)
      .toBe(`${marketStructureImpactCopyBase}.quadWitching`)
    expect(marketStructureImpactOf('evt.index-rebalance-quarterly', resolveKey)?.line)
      .toBe(`${marketStructureImpactCopyBase}.indexRebalanceQuarterly`)
    expect(marketStructureImpactOf('evt.index-rebalance-annual', resolveKey)?.line)
      .toBe(`${marketStructureImpactCopyBase}.indexRebalanceAnnual`)
    expect(marketStructureImpactOf('evt.index-reconstitution-annual', resolveKey)?.line)
      .toBe(`${marketStructureImpactCopyBase}.indexReconstitutionAnnual`)
    expect(marketStructureImpactOf('evt.index-rebalance-mid-quarter', resolveKey)?.line)
      .toBe(`${marketStructureImpactCopyBase}.indexRebalanceMidQuarter`)
    expect(marketStructureImpactOf('evt.black-friday', resolveKey)).toBeUndefined()
    expect(marketStructureImpactOf('evt.half-day-thanksgiving-next', resolveKey)).toBeUndefined()
    expect(marketStructureImpactOf(undefined, resolveKey)).toBeUndefined()
  })
})
