import { describe, expect, it } from 'vitest'

import { positioningPolicy } from '../../../contracts/openInterestPositioning'
import {
  WHALE_PRICE_MISMATCH_RATIO, cockpitFailureCodes, cockpitFreshnessMs, completeHourlyBuckets, isFundingNeutral,
  isSegmentStale, liquidationBandDistancePct, medianPrice, sameBucketRatios, whalePriceMismatch
} from './cockpitReadPort'

/**
 * 读口的派生逻辑（技术文档第二版 §2/§5）。这些判据**只在这一层实现一次**，
 * 界面拿到的就是算好的 `stale` / `coverageHours` / `medianEntryPrice`，不许自己再算。
 */
const hour = 3_600_000
const asOf = '2026-12-08T08:30:00.000Z'
const asOfMs = Date.parse(asOf)

describe('分段新鲜度（不是统一 2 小时）', () => {
  it('现价费率 5 分钟、小时级 2 小时、快照 4 小时、鲸鱼 8 小时', () => {
    expect(cockpitFreshnessMs).toEqual({ price: 5 * 60_000, hourly: 2 * hour, snapshot: 4 * hour, whale: 8 * hour })
  })

  it('同一时刻不同段判出不同结果：6 分钟前的现价过期，但 6 分钟前的鲸鱼不算过期', () => {
    const sixMinutesAgo = new Date(asOfMs - 6 * 60_000).toISOString()
    expect(isSegmentStale(asOf, sixMinutesAgo, cockpitFreshnessMs.price)).toBe(true)
    expect(isSegmentStale(asOf, sixMinutesAgo, cockpitFreshnessMs.whale)).toBe(false)
    // 3 小时前的快照刚过期，3 小时前的鲸鱼还新鲜——按段判就是这个意思。
    const fiveHoursAgo = new Date(asOfMs - 5 * hour).toISOString()
    expect(isSegmentStale(asOf, fiveHoursAgo, cockpitFreshnessMs.snapshot)).toBe(true)
    expect(isSegmentStale(asOf, fiveHoursAgo, cockpitFreshnessMs.whale)).toBe(false)
    // 坏时刻按过期处理（宁可说旧，不许当真）。
    expect(isSegmentStale(asOf, 'not-a-time', cockpitFreshnessMs.whale)).toBe(true)
  })
})

describe('覆盖小时数只数完整桶', () => {
  it('末尾未收盘桶不计，非整点桶也不计', () => {
    // asOf 08:30Z：最后收盘的整点桶是 07:00Z（覆盖 07:00–08:00），08:00Z 那桶还没收盘。
    const buckets = [
      { bucketMs: Date.parse('2026-12-08T05:00:00.000Z') },
      { bucketMs: Date.parse('2026-12-08T06:00:00.000Z') },
      { bucketMs: Date.parse('2026-12-08T07:00:00.000Z') }, // 已收盘，计
      { bucketMs: Date.parse('2026-12-08T08:00:00.000Z') }, // 未收盘，不计
      { bucketMs: Date.parse('2026-12-08T07:30:00.000Z') }  // 非整点，不计
    ]
    expect(completeHourlyBuckets({ asOf, buckets })).toBe(3)
  })
})

describe('鲸鱼中位价与 20% 判据', () => {
  it('偶数个取中间两点均值，空数组 undefined', () => {
    expect(medianPrice([100, 102, 104])).toBe(102)
    expect(medianPrice([100, 104])).toBe(102)
    expect(medianPrice([])).toBeUndefined()
  })

  it('偏离现价超过 20% 判这一整段不可用，并给具名码', () => {
    expect(whalePriceMismatch(100, 110)).toBe(false)
    expect(whalePriceMismatch(100, 130)).toBe(true)
    expect(WHALE_PRICE_MISMATCH_RATIO).toBe(0.2)
    expect(cockpitFailureCodes.whalePriceMismatch).toBe('whale-price-mismatch')
    // 现价缺就不能拿它判鲸鱼（那是别的段的失败）。
    expect(whalePriceMismatch(100, undefined)).toBe(false)
  })
})

describe('距离与费率口径', () => {
  it('距带 %：分母现价、分子「现价 − 近侧边」，带符号', () => {
    // 现价 90,146、下方近侧边 84,200 → 正 6.60%
    expect(liquidationBandDistancePct({ markPrice: 90_146, nearEdgePrice: 84_200 })!).toBeCloseTo(6.6, 1)
    // 现价在带下方 → 负值（表盘方向写文字，不反转）。
    expect(liquidationBandDistancePct({ markPrice: 80_000, nearEdgePrice: 84_200 })!).toBeLessThan(0)
    expect(liquidationBandDistancePct({ markPrice: 0, nearEdgePrice: 84_200 })).toBeUndefined()
  })

  it('中性区判定引常量，不写字面量', () => {
    expect(isFundingNeutral(0.01)).toBe(true)
    expect(isFundingNeutral(-0.01)).toBe(true)
    expect(isFundingNeutral(0.02)).toBe(false)
    expect(isFundingNeutral(undefined)).toBeUndefined()
    // 边界就是常量本身：中性区 = 拥挤档的一半。
    expect(isFundingNeutral(positioningPolicy.fundingNeutralBandPct)).toBe(true)
    expect(isFundingNeutral(positioningPolicy.fundingNeutralBandPct + 1e-9)).toBe(false)
  })

  it('三条多空比必须同一桶，不同桶判不出', () => {
    const same = sameBucketRatios({
      topPositions: [{ observedAt: asOf, ratio: 1.65 }],
      topAccounts: [{ observedAt: asOf, ratio: 1.94 }],
      allAccounts: [{ observedAt: asOf, ratio: 1.62 }]
    })
    expect(same).toMatchObject({ bucketAt: asOf, topPositions: 1.65, allAccounts: 1.62 })
    expect(sameBucketRatios({
      topPositions: [{ observedAt: asOf, ratio: 1.65 }],
      topAccounts: [{ observedAt: '2026-12-08T07:00:00.000Z', ratio: 1.94 }],
      allAccounts: [{ observedAt: asOf, ratio: 1.62 }]
    })).toBeUndefined()
  })
})
