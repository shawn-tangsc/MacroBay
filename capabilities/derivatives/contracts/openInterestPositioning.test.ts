import { describe, expect, it } from 'vitest'

import { openInterestBucketPolicy } from './openInterestHistory'

import {
  liquidationHintPolicy,
  positioningPolicy,
  positioningStateIds,
  resolvePositioningState,
  detectLiquidationHints,
  type PositioningBar
} from './openInterestPositioning'

const funding = { fundingNowPct: 0.006, fundingAgoPct: 0.01 }

describe('positioning state', () => {
  it('names each of the six states from open interest and funding together', () => {
    expect(resolvePositioningState({ notionalChange24hPct: -8, ...funding })).toBe('deleveraging')
    expect(resolvePositioningState({ notionalChange24hPct: 6, fundingNowPct: -0.001, fundingAgoPct: 0.01 })).toBe('short-crowded')
    expect(resolvePositioningState({ notionalChange24hPct: 6, fundingNowPct: 0.031, fundingAgoPct: 0.02 })).toBe('long-crowded')
    expect(resolvePositioningState({ notionalChange24hPct: 6, fundingNowPct: 0.008, fundingAgoPct: 0.01 })).toBe('refilling')
    expect(resolvePositioningState({ notionalChange24hPct: 1.2, ...funding })).toBe('neutral')
    expect(resolvePositioningState({ notionalChange24hPct: -8, fundingNowPct: 0.02, fundingAgoPct: 0.01 })).toBe('mixed')
  })

  it('treats the thresholds as closed on the significant side and open on the crowded side', () => {
    expect(positioningPolicy.notionalChange24hSignificantPct).toBe(5)
    expect(resolvePositioningState({ notionalChange24hPct: -5, ...funding })).toBe('deleveraging')
    expect(resolvePositioningState({ notionalChange24hPct: -4.99, ...funding })).toBe('neutral')
    // Funding exactly at zero is still "not paying", so it refills rather than crowds shorts.
    expect(resolvePositioningState({ notionalChange24hPct: 5, fundingNowPct: 0, fundingAgoPct: 0.01 })).toBe('refilling')
    // Exactly at the crowded bound is the top of normal, not the start of crowded.
    expect(resolvePositioningState({ notionalChange24hPct: 5, fundingNowPct: 0.03, fundingAgoPct: 0.01 })).toBe('refilling')
    expect(resolvePositioningState({ notionalChange24hPct: 5, fundingNowPct: 0.0301, fundingAgoPct: 0.01 })).toBe('long-crowded')
  })

  it('says nothing when a number is missing rather than calling it neutral', () => {
    expect(resolvePositioningState({ fundingNowPct: 0.006, fundingAgoPct: 0.01 })).toBeUndefined()
    expect(resolvePositioningState({ notionalChange24hPct: -8, fundingAgoPct: 0.01 })).toBeUndefined()
    expect(resolvePositioningState({ notionalChange24hPct: -8, fundingNowPct: 0.006 })).toBeUndefined()
    expect(resolvePositioningState({ notionalChange24hPct: Number.NaN, ...funding })).toBeUndefined()
  })

  it('exposes its ids in a frozen list so vocabularies can be checked against it', () => {
    expect(Object.isFrozen(positioningStateIds)).toBe(true)
    expect([...positioningStateIds]).toHaveLength(6)
  })
})

/** `count` closed buckets, flat open interest, then whatever the caller wants to graft on. */
function bars(count: number, change?: (index: number, bar: PositioningBar) => PositioningBar): PositioningBar[] {
  return Array.from({ length: count }, (_, index) => {
    const base: PositioningBar = {
      observedAt: new Date(Date.UTC(2026, 9, 28, 0, 0) + index * 900_000).toISOString(),
      notionalUsd: 8_000_000_000,
      volumeBase: 1_000,
      closePrice: 80_000
    }
    return change ? change(index, base) : base
  })
}

function withDrop(at: number, dropPct = -2, pricePct = -1.2, multiple = 3): PositioningBar[] {
  return bars(at + 1, (index, bar) => index < at ? bar : {
    ...bar,
    notionalUsd: 8_000_000_000 * (1 + dropPct / 100),
    closePrice: 80_000 * (1 + pricePct / 100),
    volumeBase: 1_000 * multiple
  })
}

describe('liquidation marks', () => {
  it('marks a bucket where open interest, price and volume all moved together', () => {
    const result = detectLiquidationHints({ asset: 'btc', bars: withDrop(120), direction: 'long' })
    expect(result.state).toBe('available')
    expect(result.hints).toHaveLength(1)
    expect(result.hints[0]).toMatchObject({ asset: 'btc', dropPct: -2, volumeMultiple: 3 })
    // 判定当时那一格的收盘价与带符号涨跌：随判定一起存，之后不再回头算。
    expect(result.hints[0]).toMatchObject({ pricePct: expect.any(Number), closePrice: expect.any(Number) })
    expect(result.hints[0]!.pricePct!).toBeLessThan(0)
  })

  it('needs all three conditions, not two', () => {
    expect(detectLiquidationHints({ asset: 'btc', bars: withDrop(120, -1.4), direction: 'long' }).hints).toHaveLength(0)
    expect(detectLiquidationHints({ asset: 'btc', bars: withDrop(120, -2, -0.7), direction: 'long' }).hints).toHaveLength(0)
    expect(detectLiquidationHints({ asset: 'btc', bars: withDrop(120, -2, -1.2, 1.9), direction: 'long' }).hints).toHaveLength(0)
  })

  it('includes the boundary values themselves', () => {
    const result = detectLiquidationHints({ asset: 'btc', bars: withDrop(120, -1.5, -0.8, 2), direction: 'long' })
    expect(result.hints).toHaveLength(1)
  })

  it('reports unavailable when too few closed buckets carry volume, instead of reporting nothing', () => {
    const missing = bars(200, (index, bar) => index < 21 ? { ...bar, volumeBase: null } : bar)
    expect(detectLiquidationHints({ asset: 'btc', bars: missing, direction: 'long' })).toMatchObject({ state: 'unavailable', hints: [] })
    const tolerant = bars(200, (index, bar) => index < 19 ? { ...bar, volumeBase: null } : bar)
    expect(detectLiquidationHints({ asset: 'btc', bars: tolerant, direction: 'long' }).state).toBe('available')
  })

  it('cannot judge a bucket without a full window of volume behind it', () => {
    expect(detectLiquidationHints({ asset: 'btc', bars: withDrop(40), direction: 'long' }).hints).toHaveLength(0)
    expect(detectLiquidationHints({ asset: 'btc', bars: [], direction: 'long' })).toMatchObject({ state: 'available', hints: [] })
  })

  it('keeps every mark inside the bars: the window decides how many, not a display cap', () => {
    // 用户 2026-11-29：「这个区间里面，有多少显示多少」——判定不再按 8 条截断，
    // 装不装得下由载荷预算决定（那一步在查询里，见 `openInterestHistoryQuery.test.ts`）。
    const many = bars(1_400, (index, bar) => index > 100 && index % 120 === 0
      ? { ...bar, notionalUsd: 7_840_000_000, closePrice: 79_000, volumeBase: 3_000 }
      : bar)
    const result = detectLiquidationHints({ asset: 'eth', bars: many, direction: 'long' })
    // 120、240 … 1320：11 处，全部留下（以前只留最近 8 条）。
    expect(result.hints).toHaveLength(11)
    expect(result.hints.at(-1)!.observedAt > result.hints[0]!.observedAt).toBe(true)
  })

  it('ignores a bucket whose previous close is unknown', () => {
    const broken = bars(130, (index, bar) => index === 119 ? { ...bar, closePrice: null } : index === 120
      ? { ...bar, notionalUsd: 7_840_000_000, closePrice: 79_000, volumeBase: 3_000 }
      : bar)
    expect(detectLiquidationHints({ asset: 'btc', bars: broken, direction: 'long' }).hints).toHaveLength(0)
  })
})

describe('liquidation mark anchoring', () => {
  it('carries the notional value of the bucket it marks', () => {
    const result = detectLiquidationHints({ asset: 'btc', bars: withDrop(120), direction: 'long' })
    expect(result.hints[0]).toMatchObject({ notionalUsd: 8_000_000_000 * 0.98 })
  })
})

describe('liquidation lookback', () => {
  it('is a duration, so its bar count follows the judgement bucket', () => {
    expect(liquidationHintPolicy.lookbackMs).toBe(24 * 3_600_000)
    expect(liquidationHintPolicy.lookbackBars).toBe(96)
    // Counted on the judgement bucket, not the storage bucket: while storage gets finer, the
    // baseline must stay one day, so 96 — never 288.
    expect(openInterestBucketPolicy.signalBucketMs).toBe(900_000)
    expect(Math.round(liquidationHintPolicy.lookbackMs / openInterestBucketPolicy.signalBucketMs)).toBe(96)
    expect(Math.round(liquidationHintPolicy.lookbackMs / 300_000)).toBe(288)
  })
})

describe('short liquidation: the mirror of the same rule', () => {
  // 价格涨 + 持仓骤降 + 成交放大 = 空头被清；方向由规则参数定，同一个函数、同一套门槛。
  it('marks a bucket when price rises instead of falling', () => {
    const bars = Array.from({ length: 100 }, (_, index) => ({
      observedAt: new Date(Date.parse('2026-11-06T00:00:00.000Z') + index * 15 * 60_000).toISOString(),
      notionalUsd: index === 99 ? 970_000_000 : 1_000_000_000,
      volumeBase: index === 99 ? 2_500 : 1_000,
      closePrice: index === 99 ? 71_500 : 70_000
    }))
    const long = detectLiquidationHints({ asset: 'btc', bars, direction: 'long' })
    const short = detectLiquidationHints({ asset: 'btc', bars, direction: 'short' })
    expect(long.hints).toEqual([])
    expect(short.hints).toHaveLength(1)
    expect(short.hints[0]).toMatchObject({ direction: 'short' })
    expect(short.hints[0]!.pricePct!).toBeGreaterThan(0)
  })
})
