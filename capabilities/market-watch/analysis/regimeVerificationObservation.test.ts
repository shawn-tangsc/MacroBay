import { describe, expect, it } from 'vitest'

import { regimeVerificationObservationOf } from './regimeVerificationObservation'

/**
 * 核验用的档位观测（方案 186 §③）：`regime_persisted` 判的就是它。
 *
 * 只有判读状态是 `judged` 才给观测；判不出、没快照都返回 `undefined`——核验那边据此判
 * `insufficient-data`（**不是成立**）。这条如果反了，缺数据会被算成「档位没变」，台账立刻开始说谎。
 */
const ASOF = '2026-12-21T00:00:00.000Z'

describe('档位观测', () => {
  it('判读已判出：给 {observedAt, value}', () => {
    const snapshot = { reading: { state: 'judged', scenario: 'risk-off' } } as never
    expect(regimeVerificationObservationOf(snapshot, ASOF)).toEqual({ observedAt: ASOF, value: 'risk-off' })
  })

  it('判不出：undefined（→ insufficient-data，不是成立）', () => {
    const snapshot = { reading: { state: 'undetermined', reason: 'no-match' } } as never
    expect(regimeVerificationObservationOf(snapshot, ASOF)).toBeUndefined()
  })

  it('没快照 / 没判读：undefined', () => {
    expect(regimeVerificationObservationOf(undefined, ASOF)).toBeUndefined()
    expect(regimeVerificationObservationOf({} as never, ASOF)).toBeUndefined()
  })
})
