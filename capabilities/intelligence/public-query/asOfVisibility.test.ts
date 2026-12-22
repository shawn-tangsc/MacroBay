import { describe, expect, it } from 'vitest'

import { MARKET_INTELLIGENCE_QUERY_CAVEATS } from '@capabilities/intelligence/browser'
import {
  compareIsoTime,
  isVisibleAsOf,
  isWithinEventTimeWindow,
  normalizeMaxItems,
  normalizeTimeWindow,
  VISIBLE_AT
} from './asOfVisibility'

/**
 * 旧路径是兼容薄壳：纯判据/时间窗行为断言已随机制迁到
 * `capabilities/shared-contracts/asOfVisibility.test.ts`（夹具词表）；这里只核对壳把本读口契约的
 * caveat 词表正确注入共享函数，以及转出的入口仍指向同一实现。
 */
describe('asOfVisibility shell binds the intelligence query caveat table', () => {
  it('labels invalid timestamps and overridden lookback with the read-model caveats', () => {
    const invalid = normalizeTimeWindow({ asOf: 'not-a-date' })
    expect(invalid.caveats).toContain(MARKET_INTELLIGENCE_QUERY_CAVEATS.invalidVisibleTimestamp)

    const override = normalizeTimeWindow({
      asOf: '2026-07-08T10:00:00.000Z',
      from: '2026-07-08T08:00:00.000Z',
      lookbackWindowMs: 3_600_000
    })
    expect(override.caveats).toContain(MARKET_INTELLIGENCE_QUERY_CAVEATS.explicitWindowOverrodeLookback)
  })

  it('forwards the shared visibility predicates and window helpers', () => {
    expect(
      isVisibleAsOf(VISIBLE_AT.item({ detectedAt: '2026-07-08T09:00:00.000Z' }), '2026-07-08T10:00:00.000Z')
    ).toBe(true)
    expect(compareIsoTime('2026-07-08T09:00:00.000Z', '2026-07-08T10:00:00.000Z')).toBeLessThan(0)
    expect(
      isWithinEventTimeWindow('2026-07-08T09:00:00.000Z', {
        from: '2026-07-08T08:00:00.000Z',
        to: '2026-07-08T10:00:00.000Z'
      })
    ).toBe(true)
    expect(normalizeMaxItems(undefined)).toEqual({ value: 20, truncated: false })
  })
})
