import { describe, expect, it, vi } from 'vitest'

import { evaluateTradeCondition, type TradeConditionContext } from './tradeCondition'

function context(overrides: Partial<TradeConditionContext> = {}): TradeConditionContext {
  return {
    resolvePriceLevel: () => 100,
    readLivePrice: async () => ({ ok: true, price: 101 }),
    readReading: async () => ({ ok: true, value: 4.2 }),
    readingBaseline: () => 4.5,
    ...overrides
  }
}

describe('event-trade 条件判定', () => {
  it('price：above / below 命中与未命中；档位算不出或读不到回 undetermined 具名原因', async () => {
    const above = { kind: 'price' as const, instrument: 'btc' as const, comparator: 'above' as const, levelRef: 'start-price' as const }
    await expect(evaluateTradeCondition(above, context())).resolves.toEqual({ state: 'met' })
    await expect(evaluateTradeCondition(above, context({ readLivePrice: async () => ({ ok: true, price: 99 }) }))).resolves.toEqual({ state: 'not-met' })
    await expect(evaluateTradeCondition(above, context({ resolvePriceLevel: () => undefined }))).resolves.toEqual({ state: 'undetermined', reasonCode: 'level-unknown' })
    await expect(evaluateTradeCondition(above, context({ readLivePrice: async () => ({ ok: false, reason: 'quote-stale' }) }))).resolves.toEqual({ state: 'undetermined', reasonCode: 'quote-stale' })
    await expect(evaluateTradeCondition(above, context({ readLivePrice: async () => ({ ok: false, reason: 'session-closed' }) }))).resolves.toEqual({ state: 'undetermined', reasonCode: 'quote-missing' })
    await expect(evaluateTradeCondition(above, context({ readLivePrice: async () => ({ ok: false, reason: 'symbol-not-in-pool' }) }))).resolves.toEqual({ state: 'undetermined', reasonCode: 'instrument-unsupported' })
  })

  it('reading-level：阈值比较，读数缺失回 undetermined', async () => {
    const below = { kind: 'reading-level' as const, reading: 'macro-research:us2y:level', comparator: 'below' as const, level: 4.3 }
    await expect(evaluateTradeCondition(below, context())).resolves.toEqual({ state: 'met' })
    await expect(evaluateTradeCondition(below, context({ readReading: async () => ({ ok: true, value: 4.35 }) }))).resolves.toEqual({ state: 'not-met' })
    await expect(evaluateTradeCondition(below, context({ readReading: async () => ({ ok: false }) }))).resolves.toEqual({ state: 'undetermined', reasonCode: 'reading-missing' })
  })

  it('reading-change：用冻结基准算变化；基准缺失回 baseline-unknown', async () => {
    const fall = { kind: 'reading-change' as const, reading: 'macro-research:us2y:level', comparator: 'below' as const, delta: -0.05 }
    // 4.2 - 4.5 = -0.3 < -0.05
    await expect(evaluateTradeCondition(fall, context())).resolves.toEqual({ state: 'met' })
    await expect(evaluateTradeCondition(fall, context({ readReading: async () => ({ ok: true, value: 4.48 }) }))).resolves.toEqual({ state: 'not-met' })
    await expect(evaluateTradeCondition(fall, context({ readingBaseline: () => undefined }))).resolves.toEqual({ state: 'undetermined', reasonCode: 'baseline-unknown' })
    const read = vi.fn(async () => ({ ok: true as const, value: 4.2 }))
    await evaluateTradeCondition(fall, context({ readReading: read }))
    expect(read).toHaveBeenCalledWith('macro-research:us2y:level')
  })
})
