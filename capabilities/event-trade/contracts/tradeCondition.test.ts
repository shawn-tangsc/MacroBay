import { describe, expect, it, vi } from 'vitest'

import { evaluateTradeCondition, type TradeConditionContext } from './tradeCondition'

function context(overrides: Partial<TradeConditionContext> = {}): TradeConditionContext {
  return {
    resolvePriceLevel: () => 100,
    readLivePrice: async () => ({ ok: true, price: 101 }),
    readClosedPrice: async (_instrument, closeAt) => ({ ok: true, price: 101, observedAt: closeAt }),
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

  it('比较含边界：above 等于阈值、below 等于阈值都算命中', async () => {
    const above = { kind: 'price' as const, instrument: 'btc' as const, comparator: 'above' as const, levelRef: 'start-price' as const }
    const below = { ...above, comparator: 'below' as const }
    await expect(evaluateTradeCondition(above, context({ readLivePrice: async () => ({ ok: true, price: 100 }) }))).resolves.toEqual({ state: 'met' })
    await expect(evaluateTradeCondition(below, context({ readLivePrice: async () => ({ ok: true, price: 100 }) }))).resolves.toEqual({ state: 'met' })
    const levelAbove = { kind: 'reading-level' as const, reading: 'macro-research:us2y:level', comparator: 'above' as const, level: 4.2 }
    await expect(evaluateTradeCondition(levelAbove, context())).resolves.toEqual({ state: 'met' })
    const changeAbove = { kind: 'reading-change' as const, reading: 'macro-research:us2y:level', comparator: 'above' as const, delta: -0.05 }
    await expect(evaluateTradeCondition(changeAbove, context({ readReading: async () => ({ ok: true, value: 4.45 }) }))).resolves.toEqual({ state: 'met' })
  })

  it('缺省 confirmation 仍是 quote：读即时价，不读收线', async () => {
    const condition = { kind: 'price' as const, instrument: 'btc' as const, comparator: 'above' as const, levelRef: 'start-price' as const }
    const readLivePrice = vi.fn(async () => ({ ok: true as const, price: 101 }))
    const readClosedPrice = vi.fn(async () => ({ ok: true as const, price: 99, observedAt: '2026-12-26T09:00:00.000Z' }))
    await expect(evaluateTradeCondition(condition, context({ readLivePrice, readClosedPrice }))).resolves.toEqual({ state: 'met' })
    expect(readLivePrice).toHaveBeenCalledTimes(1)
    expect(readClosedPrice).not.toHaveBeenCalled()
  })

  it('1h-close：盘中插针不算，只按整点收盘判；等于阈值算命中', async () => {
    const condition = {
      kind: 'price' as const, instrument: 'btc' as const, comparator: 'above' as const,
      levelRef: 'start-price' as const, confirmation: '1h-close' as const
    }
    const readLivePrice = vi.fn(async () => ({ ok: true as const, price: 120 }))
    const readClosedPrice = vi.fn(async () => ({ ok: true as const, price: 99, observedAt: '2026-12-26T09:00:00.000Z' }))
    await expect(evaluateTradeCondition(condition, context({ readLivePrice, readClosedPrice }), {
      evaluatedAt: '2026-12-26T09:20:00.000Z', activeFrom: '2026-12-26T08:00:00.000Z'
    })).resolves.toEqual({ state: 'not-met' })
    expect(readLivePrice).not.toHaveBeenCalled()
    expect(readClosedPrice).toHaveBeenCalledWith('btc', '2026-12-26T09:00:00.000Z')
    await expect(evaluateTradeCondition(condition, context({
      readClosedPrice: async () => ({ ok: true, price: 100, observedAt: '2026-12-26T09:00:00.000Z' })
    }), { evaluatedAt: '2026-12-26T09:20:00.000Z', activeFrom: '2026-12-26T08:00:00.000Z' })).resolves.toEqual({ state: 'met' })
  })

  it('1h-close：第一根收线还没到回 close-not-yet，不读收线也不判未命中', async () => {
    const condition = {
      kind: 'price' as const, instrument: 'btc' as const, comparator: 'above' as const,
      levelRef: 'start-price' as const, confirmation: '1h-close' as const
    }
    const readClosedPrice = vi.fn(async () => ({ ok: true as const, price: 101, observedAt: '2026-12-26T09:00:00.000Z' }))
    await expect(evaluateTradeCondition(condition, context({ readClosedPrice }), {
      evaluatedAt: '2026-12-26T08:59:59.000Z', activeFrom: '2026-12-26T08:00:00.000Z'
    })).resolves.toEqual({ state: 'undetermined', reasonCode: 'close-not-yet' })
    // 发布时刻正好在整点：那一根不算（closeAt 必须严格晚于发布时刻）
    await expect(evaluateTradeCondition(condition, context({ readClosedPrice }), {
      evaluatedAt: '2026-12-26T09:00:00.000Z', activeFrom: '2026-12-26T09:00:00.000Z'
    })).resolves.toEqual({ state: 'undetermined', reasonCode: 'close-not-yet' })
    expect(readClosedPrice).not.toHaveBeenCalled()
  })

  it('1h-close：第一根未越过、第二根越过在第二根触发', async () => {
    const condition = {
      kind: 'price' as const, instrument: 'btc' as const, comparator: 'above' as const,
      levelRef: 'start-price' as const, confirmation: '1h-close' as const
    }
    const readClosedPrice = vi.fn(async (_instrument: string, closeAt: string) => ({
      ok: true as const,
      price: closeAt === '2026-12-26T10:00:00.000Z' ? 101 : 99,
      observedAt: closeAt
    }))
    const ctx = context({ readClosedPrice })
    await expect(evaluateTradeCondition(condition, ctx, {
      evaluatedAt: '2026-12-26T09:30:00.000Z', activeFrom: '2026-12-26T08:00:00.000Z'
    })).resolves.toEqual({ state: 'not-met' })
    await expect(evaluateTradeCondition(condition, ctx, {
      evaluatedAt: '2026-12-26T10:30:00.000Z', activeFrom: '2026-12-26T08:00:00.000Z'
    })).resolves.toEqual({ state: 'met' })
    expect(readClosedPrice).toHaveBeenLastCalledWith('btc', '2026-12-26T10:00:00.000Z')
  })

  it('1h-close：读不到/不是该收线/休市/品种不支持各自具名，不判失效', async () => {
    const condition = {
      kind: 'price' as const, instrument: 'btc' as const, comparator: 'above' as const,
      levelRef: 'start-price' as const, confirmation: '1h-close' as const
    }
    const evaluation = { evaluatedAt: '2026-12-26T09:20:00.000Z', activeFrom: '2026-12-26T08:00:00.000Z' }
    await expect(evaluateTradeCondition(condition, context({
      readClosedPrice: async () => ({ ok: false, reason: 'not-wired' })
    }), evaluation)).resolves.toEqual({ state: 'undetermined', reasonCode: 'close-missing' })
    await expect(evaluateTradeCondition(condition, context({
      readClosedPrice: async () => ({ ok: true, price: 101, observedAt: '2026-12-26T08:55:00.000Z' })
    }), evaluation)).resolves.toEqual({ state: 'undetermined', reasonCode: 'close-stale' })
    await expect(evaluateTradeCondition(condition, context({
      readClosedPrice: async () => ({ ok: false, reason: 'session-closed' })
    }), evaluation)).resolves.toEqual({ state: 'undetermined', reasonCode: 'session-closed' })
    await expect(evaluateTradeCondition(condition, context({
      readClosedPrice: async () => ({ ok: false, reason: 'instrument-unsupported' })
    }), evaluation)).resolves.toEqual({ state: 'undetermined', reasonCode: 'instrument-unsupported' })
    // 没给求值时刻：不知道应判哪根收线，回 undetermined 而不是命中
    await expect(evaluateTradeCondition(condition, context())).resolves.toEqual({ state: 'undetermined', reasonCode: 'close-not-yet' })
  })

  it('utc-day-close：只在 UTC 00:00 后判，发布后的第一根日收盘才可确认', async () => {
    const condition = {
      kind: 'price' as const, instrument: 'btc' as const, comparator: 'above' as const,
      levelRef: 'start-price' as const, confirmation: 'utc-day-close' as const
    }
    const readClosedPrice = vi.fn(async (_instrument: string, closeAt: string) => ({
      ok: true as const, price: 101, observedAt: closeAt
    }))
    const ctx = context({ readClosedPrice })
    await expect(evaluateTradeCondition(condition, ctx, {
      evaluatedAt: '2026-12-25T23:59:59.000Z', activeFrom: '2026-12-25T08:00:00.000Z'
    })).resolves.toEqual({ state: 'undetermined', reasonCode: 'close-not-yet' })
    expect(readClosedPrice).not.toHaveBeenCalled()
    await expect(evaluateTradeCondition(condition, ctx, {
      evaluatedAt: '2026-12-26T00:00:00.000Z', activeFrom: '2026-12-25T08:00:00.000Z'
    })).resolves.toEqual({ state: 'met' })
    expect(readClosedPrice).toHaveBeenCalledWith('btc', '2026-12-26T00:00:00.000Z')
  })

  it('读数类条件：发布前/发布时刻的读数回 reading-not-yet，只认发布后的新确认读数', async () => {
    const level = { kind: 'reading-level' as const, reading: 'macro-research:us2y:level', comparator: 'above' as const, level: 4.2 }
    const change = { kind: 'reading-change' as const, reading: 'macro-research:us2y:level', comparator: 'above' as const, delta: -0.05 }
    const evaluation = { evaluatedAt: '2026-12-26T09:00:00.000Z', activeFrom: '2026-12-26T08:00:00.000Z' }
    await expect(evaluateTradeCondition(level, context({
      readReading: async () => ({ ok: true, value: 4.6, observedAt: '2026-12-26T08:00:00.000Z' })
    }), evaluation)).resolves.toEqual({ state: 'undetermined', reasonCode: 'reading-not-yet' })
    await expect(evaluateTradeCondition(level, context({
      readReading: async () => ({ ok: true, value: 4.6, observedAt: '2026-12-26T08:00:00.001Z' })
    }), evaluation)).resolves.toEqual({ state: 'met' })
    await expect(evaluateTradeCondition(level, context({
      readReading: async () => ({ ok: true, value: 4.6 })
    }), evaluation)).resolves.toEqual({ state: 'undetermined', reasonCode: 'reading-not-yet' })
    await expect(evaluateTradeCondition(change, context({
      readReading: async () => ({ ok: true, value: 4.6, observedAt: '2026-12-26T07:59:00.000Z' })
    }), evaluation)).resolves.toEqual({ state: 'undetermined', reasonCode: 'reading-not-yet' })
    // 没给 activeFrom 的旧调用保持原样（辰龙存量）
    await expect(evaluateTradeCondition(level, context({
      readReading: async () => ({ ok: true, value: 4.6, observedAt: '2026-12-26T07:59:00.000Z' })
    }))).resolves.toEqual({ state: 'met' })
  })
})
