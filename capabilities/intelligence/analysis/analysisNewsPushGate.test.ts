import { describe, expect, it } from 'vitest'

import { newsPushGateOf } from './analysisNewsPushGate'

// deservesPush 的判据：清单总分 ≥ 24 且 sensitivity 高或中。
const pushable = { score: 24, sensitivity: 'high' as const }

describe('newsPushGateOf：关注相关度门槛（r57 P1-3）', () => {
  it('量级够但关注相关度低于门槛 → 不推 interest-below-threshold', () => {
    expect(newsPushGateOf(pushable, { relevance: 3, threshold: 5 }))
      .toEqual({ push: false, reason: 'interest-below-threshold' })
  })

  it('相关度 ≥ 门槛 / 相关度未判（缺席）/ 未传画像 → 照常推', () => {
    expect(newsPushGateOf(pushable, { relevance: 5, threshold: 5 })).toEqual({ push: true })
    expect(newsPushGateOf(pushable, { relevance: 9, threshold: 5 })).toEqual({ push: true })
    expect(newsPushGateOf(pushable, { relevance: undefined, threshold: 5 })).toEqual({ push: true })
    expect(newsPushGateOf(pushable)).toEqual({ push: true })
  })

  it('量级不够时仍报原因为先（不被关注门槛覆盖）', () => {
    expect(newsPushGateOf({ magnitude: 5, score: 10, sensitivity: 'high' }, { relevance: 0, threshold: 5 }))
      .toEqual({ push: false, reason: 'gate-not-met' })
    expect(newsPushGateOf(undefined, { relevance: 0, threshold: 5 }))
      .toEqual({ push: false, reason: 'magnitude-absent' })
  })
})
