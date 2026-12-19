import { describe, expect, it } from 'vitest'

import {
  latestCrossingsPerKind,
  relativeStrengthCrossovers,
  type RelativeStrengthTick
} from '@capabilities/market-watch/browser'
import type { SharpMoveLeg } from '@capabilities/market-watch/browser'

/**
 * §3 第 5 行「相对强弱换人」（用户 2026-11-28 定 A 档：只标图 + 发通知，不进分析）。
 *
 * 判的是**顺序翻了**，不是「谁涨得多」。用例守四件会真的发生的事：
 *
 * 1. 翻一次报一次、翻回来再报一次——键按「对 + 拍桶」，不是按滑动中的 24 小时窗口，
 *    否则同一次交叉会在之后每一拍重复出现。
 * 2. 同一个事实不许报两遍：BTC↔ETH 那对同时正好换掉第一名时，只出一条。
 * 3. 缺一条腿只是那条腿不参与排序，其余的照样判；不拿前值借位，也不猜。
 * 4. 上一拍缺失、或两拍中间漏了一拍，**不判**——「没翻转」与「比不了」不是一句话。
 */
const TICK = '2026-11-28T01:15:00.000Z'
const PREVIOUS = '2026-11-28T01:00:00.000Z'

type Returns = Partial<Record<SharpMoveLeg, number>>

function tick(current: Returns, previous: Returns, options: Readonly<{ previousTick?: string | null; tick?: string }> = {}): RelativeStrengthTick {
  return {
    tickBucketStart: options.tick ?? TICK,
    previousTickBucketStart: options.previousTick === undefined ? PREVIOUS : options.previousTick,
    currentReturns: current,
    previousReturns: previous
  }
}

describe('relativeStrengthCrossovers', () => {
  it('reports one crossover when two legs swap places', () => {
    // 上一拍黄金领先、BTC 在后；这一拍反过来。
    const crossovers = relativeStrengthCrossovers(tick(
      { btc: 1.5, gold: 0.9 },
      { btc: 0.9, gold: 1.5 }
    ))
    expect(crossovers).toHaveLength(1)
    expect(crossovers[0]).toMatchObject({
      a: 'btc',
      b: 'gold',
      previousAhead: 'gold',
      currentAhead: 'btc',
      reason: 'leader-change'
    })
    expect(crossovers[0]!.dedupeKey).toBe('btc-gold@2026-11-28T01:15:00.000Z')
  })

  it('carries both legs own 24h returns, so the notification never recomputes them', () => {
    const [crossover] = relativeStrengthCrossovers(tick(
      { btc: 1.5, gold: 0.9 },
      { btc: 0.9, gold: 1.5 }
    ))
    // 正文说「BTC 超过黄金」时，两个数就是判据用的那两个，不是读侧另算一遍。
    expect(crossover!.returns).toEqual({ btc: 1.5, gold: 0.9 })
  })

  it('reports the swap back as another crossover, with a key of its own tick', () => {
    const there = relativeStrengthCrossovers(tick({ btc: 1.5, gold: 0.9 }, { btc: 0.9, gold: 1.5 }))
    const back = relativeStrengthCrossovers(tick(
      { btc: 0.9, gold: 1.5 },
      { btc: 1.5, gold: 0.9 },
      { tick: '2026-11-28T01:30:00.000Z', previousTick: TICK }
    ))
    expect(back).toHaveLength(1)
    expect(back[0]!.previousAhead).toBe('btc')
    expect(back[0]!.currentAhead).toBe('gold')
    // 同一次交叉在下一拍不会重复出现：键里带拍桶，两拍两个键。
    expect(back[0]!.dedupeKey).not.toBe(there[0]!.dedupeKey)
    // 同一拍再算一次，键一模一样（重复扫描不会变成第二条通知）。
    expect(relativeStrengthCrossovers(tick({ btc: 1.5, gold: 0.9 }, { btc: 0.9, gold: 1.5 }))[0]!.dedupeKey)
      .toBe(there[0]!.dedupeKey)
  })

  it('reports two crossovers in one tick with different keys when two pairs flip at once', () => {
    // 上一拍：美元第一（2.0），金第二（1.0），BTC 0.5 领先 ETH 0.2。
    // 这一拍：ETH 第一（2.5）超过 BTC（2.0），美元掉到 0.5 —— 第一名换人，且 BTC↔ETH 也翻了。
    const crossovers = relativeStrengthCrossovers(tick(
      { dxy: 0.5, gold: 1.0, btc: 2.0, eth: 2.5 },
      { dxy: 2.0, gold: 1.0, btc: 0.5, eth: 0.2 }
    ))
    expect(crossovers).toHaveLength(2)
    expect(crossovers.map(crossover => crossover.dedupeKey).sort())
      .toEqual(['btc-eth@2026-11-28T01:15:00.000Z', 'eth-dxy@2026-11-28T01:15:00.000Z'])
    expect(crossovers.find(crossover => crossover.dedupeKey.startsWith('eth-dxy'))).toMatchObject({
      reason: 'leader-change', previousAhead: 'dxy', currentAhead: 'eth'
    })
    expect(crossovers.find(crossover => crossover.dedupeKey.startsWith('btc-eth'))).toMatchObject({
      reason: 'btc-eth', previousAhead: 'btc', currentAhead: 'eth'
    })
  })

  it('reports the BTC↔ETH pair once when that swap is also the leader change', () => {
    // 上一拍 ETH 第一、BTC 在后；这一拍 BTC 第一。同一个事实：只许一条。
    const crossovers = relativeStrengthCrossovers(tick(
      { btc: 2.0, eth: 0.5 },
      { btc: 0.5, eth: 2.0 }
    ))
    expect(crossovers).toHaveLength(1)
    expect(crossovers[0]).toMatchObject({ a: 'btc', b: 'eth', reason: 'leader-change' })
    expect(crossovers[0]!.dedupeKey).toBe('btc-eth@2026-11-28T01:15:00.000Z')
  })

  it('leaves a leg out of the ranking when it has no reading, and still judges the rest', () => {
    // 美元这一拍没有 24h 收益：它不参与排序，不许拿上一拍的值顶上来。
    const crossovers = relativeStrengthCrossovers(tick(
      { btc: 1.5, gold: 0.9 },
      { dxy: 2.0, btc: 0.9, gold: 1.5 }
    ))
    expect(crossovers).toHaveLength(1)
    expect(crossovers[0]).toMatchObject({ a: 'btc', b: 'gold', currentAhead: 'btc' })
    // 没有任何一条交叉牵到美元。
    expect(crossovers.every(crossover => crossover.a !== 'dxy' && crossover.b !== 'dxy')).toBe(true)
  })

  it('reports nothing when there is nothing to compare, instead of guessing', () => {
    // 上一拍整拍缺失。
    expect(relativeStrengthCrossovers(tick({ btc: 1.5 }, {}, { previousTick: null }))).toHaveLength(0)
    // 漏一拍：两拍之间成了 30 分钟，不是「没翻转」。
    expect(relativeStrengthCrossovers(tick({ btc: 1.5, gold: 0.9 }, { btc: 0.9, gold: 1.5 }, {
      previousTick: '2026-11-28T00:45:00.000Z'
    }))).toHaveLength(0)
    // 只有一条腿有读数：连一对都组不成。
    expect(relativeStrengthCrossovers(tick({ btc: 1.5 }, { btc: 0.9 }))).toHaveLength(0)
  })

  it('does not invent a crossover from a tie', () => {
    // 两条腿收益完全相同：先后由固定腿序决定，腿序不随拍变化，所以不算翻转。
    expect(relativeStrengthCrossovers(tick({ btc: 1.0, gold: 1.0 }, { btc: 1.0, gold: 1.0 }))).toHaveLength(0)
  })

  it('judges the tick it is given, anchored on the tick bucket start', () => {
    // 触发时刻带毫秒抖动时，键落在拍桶上，不落在抖动后的时刻上。
    const crossovers = relativeStrengthCrossovers(tick(
      { btc: 1.5, gold: 0.9 },
      { btc: 0.9, gold: 1.5 },
      { tick: '2026-11-28T01:15:00.183Z' }
    ))
    expect(crossovers).toHaveLength(1)
    expect(crossovers[0]!.dedupeKey).toBe('btc-gold@2026-11-28T01:15:00.000Z')
  })
})

describe('stepMs and observedAt', () => {
  it('judges a five-minute step when the caller asks for the curve grid', () => {
    // 图上按曲线自己的 5 分钟网格逐格比：同一个判据，不复制第二份。
    const crossovers = relativeStrengthCrossovers({
      tickBucketStart: '2026-11-28T01:05:00.000Z',
      previousTickBucketStart: '2026-11-28T01:00:00.000Z',
      stepMs: 5 * 60 * 1000,
      currentReturns: { btc: 1.5, gold: 0.9 },
      previousReturns: { btc: 0.9, gold: 1.5 }
    })
    expect(crossovers).toHaveLength(1)
    // 记录带拍桶起点：图上的 x 坐标就用它，读侧不重算。
    expect(crossovers[0]!.observedAt).toBe('2026-11-28T01:05:00.000Z')
  })

  it('keeps the fifteen-minute step as the default and refuses a five-minute gap there', () => {
    expect(relativeStrengthCrossovers({
      tickBucketStart: '2026-11-28T01:05:00.000Z',
      previousTickBucketStart: '2026-11-28T01:00:00.000Z',
      currentReturns: { btc: 1.5, gold: 0.9 },
      previousReturns: { btc: 0.9, gold: 1.5 }
    })).toHaveLength(0)
  })
})

describe('latestCrossingsPerKind', () => {
  /** 在某一拍造一条「第一名换人」：黄金从领先变成 BTC 领先。 */
  function leaderChangeAt(tick: string) {
    const [crossover] = relativeStrengthCrossovers({
      tickBucketStart: tick,
      previousTickBucketStart: new Date(Date.parse(tick) - 15 * 60 * 1000).toISOString(),
      currentReturns: { btc: 1.5, gold: 0.9 },
      previousReturns: { btc: 0.9, gold: 1.5 }
    })
    return crossover!
  }

  /** 在某一拍造一条「BTC↔ETH 换人」：第一名始终是纳指，只有币内这一对换了先后。 */
  function btcEthAt(tick: string) {
    const [crossover] = relativeStrengthCrossovers({
      tickBucketStart: tick,
      previousTickBucketStart: new Date(Date.parse(tick) - 15 * 60 * 1000).toISOString(),
      currentReturns: { index: 2, btc: 1.0, eth: 0.5 },
      previousReturns: { index: 2, btc: 0.5, eth: 1.0 }
    })
    return crossover!
  }

  it('keeps only the latest crossing of one kind when the window holds several', () => {
    // 24 小时窗口里同一种换人会翻好几次：全画就是一片叠点，读不出是哪一拍。
    const crossings = latestCrossingsPerKind([
      leaderChangeAt('2026-11-28T01:00:00.000Z'),
      leaderChangeAt('2026-11-28T01:30:00.000Z'),
      leaderChangeAt('2026-11-28T01:15:00.000Z')
    ])
    expect(crossings).toHaveLength(1)
    expect(crossings[0]!.observedAt).toBe('2026-11-28T01:30:00.000Z')
  })

  it('keeps one of each kind, newest first', () => {
    const crossings = latestCrossingsPerKind([
      btcEthAt('2026-11-28T01:00:00.000Z'),
      leaderChangeAt('2026-11-28T01:15:00.000Z')
    ])
    expect(crossings.map(crossing => crossing.reason)).toEqual(['leader-change', 'btc-eth'])
    expect(crossings.map(crossing => crossing.observedAt)).toEqual([
      '2026-11-28T01:15:00.000Z',
      '2026-11-28T01:00:00.000Z'
    ])
  })

  it('collapses the same tick and pair reported twice', () => {
    const crossing = leaderChangeAt('2026-11-28T01:15:00.000Z')
    expect(latestCrossingsPerKind([crossing, crossing])).toHaveLength(1)
  })

  it('says nothing when the window has no crossing', () => {
    expect(latestCrossingsPerKind([])).toEqual([])
  })
})
