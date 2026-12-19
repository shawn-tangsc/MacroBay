import { describe, expect, it } from 'vitest'

import {
  confirmedRelativeStrengthCrossings,
  relativeStrengthCrossingPolicy,
  relativeStrengthCrossovers,
  type RelativeStrengthTick
} from '@capabilities/market-watch/browser'
import type { SharpMoveLeg } from '@capabilities/market-watch/browser'

/**
 * 2026-12-13 的两条门槛（用户当天批准）：**最小差值 + 两拍确认**。
 *
 * 起因是真机上 15 分钟内报了两条「换人」：18:26 BTC −0.03% 对 ETH −0.06%（差 0.03），
 * 18:41 ETH 1.69% 对 BTC 1.67%（差 0.02）。两条都只是零附近来回蹭，不是状态变化。
 */
type Returns = Partial<Record<SharpMoveLeg, number>>

const tickOf = (current: Returns, previous: Returns, at = '2026-12-13T18:15:00.000Z', previousAt = '2026-12-13T18:00:00.000Z'): RelativeStrengthTick => ({
  tickBucketStart: at,
  previousTickBucketStart: previousAt,
  currentReturns: current,
  previousReturns: previous
})

describe('最小差值：零附近来回蹭不算换人', () => {
  it('今天那两条噪声不再报：差 0.03 与 0.02 都不到门槛', () => {
    // 18:26 BTC −0.03% vs ETH −0.06%
    expect(relativeStrengthCrossovers(tickOf({ btc: -0.03, eth: -0.06 }, { btc: -0.06, eth: -0.03 }))).toEqual([])
    // 18:41 ETH 1.69% vs BTC 1.67%
    expect(relativeStrengthCrossovers(tickOf({ btc: 1.67, eth: 1.69 }, { btc: 1.69, eth: 1.67 }))).toEqual([])
  })

  it('边界：差 0.09 不算换人，0.11 算', () => {
    expect(relativeStrengthCrossovers(tickOf({ btc: 0.09, gold: 0 }, { btc: 0, gold: 0.09 }))).toEqual([])
    expect(relativeStrengthCrossovers(tickOf({ btc: 0.11, gold: 0 }, { btc: 0, gold: 0.11 }))).toHaveLength(1)
  })

  it('门槛只有一处：常量就是判据用的那个数', () => {
    // 数字要改只改这一个常量；别处再写一个 0.1 就是第二套事实。
    expect(relativeStrengthCrossingPolicy.minimumGapPercentagePoints).toBe(0.1)
  })
})

describe('两拍确认：翻转当拍不算，站稳了才算', () => {
  const at = (minute: number): string => `2026-12-13T18:${String(minute).padStart(2, '0')}:00.000Z`
  const point = (minute: number, returns: Returns): { at: string; returns: Returns } => ({ at: at(minute), returns })

  it('站稳 15 分钟后才成立，事件时刻取确认拍', () => {
    const { crossings } = confirmedRelativeStrengthCrossings({
      points: [
        point(0, { btc: 0, gold: 2 }),
        point(5, { btc: 3, gold: 2 }),
        point(10, { btc: 3.2, gold: 2 }),
        point(15, { btc: 3.1, gold: 2 }),
        point(20, { btc: 3.1, gold: 2 })
      ],
      stepMs: 300_000
    })
    expect(crossings).toHaveLength(1)
    expect(crossings[0]).toMatchObject({ a: 'btc', b: 'gold', currentAhead: 'btc', previousAhead: 'gold' })
    // 反转发生在 18:05，15 分钟后是 18:20：事件时刻与去重键都用**确认拍**，不是反转那一拍。
    expect(crossings[0]!.observedAt).toBe(at(20))
    expect(crossings[0]!.dedupeKey).toBe(`btc-gold@${at(20)}`)
  })

  it('15 分钟内翻回原顺序：丢弃，不发', () => {
    const { crossings, dropped } = confirmedRelativeStrengthCrossings({
      points: [
        point(0, { btc: 0, gold: 2 }),
        point(5, { btc: 3, gold: 2 }),
        point(10, { btc: 1, gold: 2 })
      ],
      stepMs: 300_000
    })
    expect(crossings).toEqual([])
    // 18:05 那一翻被判「翻回来了」；18:10 又翻回黄金的那一翻同样只是候选，窗口到头没站稳——
    // 两条都丢弃，一条都不发。
    expect(dropped).toEqual([
      { a: 'btc', b: 'gold', at: at(5), reason: 'reverted' },
      { a: 'btc', b: 'gold', at: at(10), reason: 'unconfirmed' }
    ])
  })

  /**
   * 真机那条（Chief 2026-12-13 反推）：翻转当拍差过门槛，到确认拍只剩一点点——
   * 通知正文念的正是确认拍那两个数，于是读者看到「NDX 0.01%，BTC −0.00%」。
   * 顺序还在不等于换人，确认拍必须复查同一条门槛。
   */
  it('确认拍差值缩到门槛以下：丢弃，不发（翻转拍 0.15 → 确认拍 0.01）', () => {
    const { crossings, dropped } = confirmedRelativeStrengthCrossings({
      points: [
        point(0, { btc: 0, gold: 2 }),
        point(5, { btc: 2.15, gold: 2 }),      // 翻转：差 0.15，过门槛
        point(10, { btc: 2.1, gold: 2 }),      // 顺序还在
        point(15, { btc: 2.1, gold: 2 }),
        point(20, { btc: 2.05, gold: 2.04 })   // 确认拍：顺序还在，但差 0.01
      ],
      stepMs: 300_000
    })
    expect(crossings).toEqual([])
    expect(dropped).toEqual([{ a: 'btc', b: 'gold', at: at(5), reason: 'gap-too-small' }])
  })

  it('确认拍读不到读数：等满上限仍确认不了就丢弃并留痕，不永远挂着', () => {
    const { crossings, dropped } = confirmedRelativeStrengthCrossings({
      points: [
        point(0, { btc: 0, gold: 2 }),
        point(5, { btc: 3, gold: 2 }),
        point(10, { btc: 3, gold: 2 }),
        point(15, { btc: 3 }),
        point(20, { btc: 3 })
      ],
      stepMs: 300_000
    })
    expect(crossings).toEqual([])
    expect(dropped).toEqual([{ a: 'btc', b: 'gold', at: at(5), reason: 'unconfirmed' }])
  })
})
