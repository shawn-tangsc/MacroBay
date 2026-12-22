import { describe, expect, it, vi } from 'vitest'

import { FUTURES_CROWDING_CADENCE_MS, FUTURES_CROWDING_FRESHNESS_MS } from '../contracts/futuresCrowdingReadPath'
import { createFuturesCrowdingReader } from './futuresCrowdingReader'

/**
 * 库优先（2026-12-07 用户拍板落库）：**库新鲜时一次请求都不发**。
 *
 * 这条用**请求计数**断言，不用「两次结果相等」——结果相等在「每次都现取」的实现下也成立，
 * 那种断言等于没有。
 */
const hour = 3_600_000
const asOf = '2026-12-07T10:30:00.000Z'
const asOfMs = Date.parse(asOf)
const windowMs = 7 * 24 * hour

/** 一条盖满 7 天窗口的序列（167 点，与真机库里的行数一致）。 */
const ratioRows = Array.from({ length: 167 }, (_, index) => ({
  bucketMs: asOfMs - (166 - index) * hour,
  topPositions: 1.6 + index / 10_000,
  topAccounts: 2.1 + index / 10_000,
  allAccounts: 1.9 + index / 10_000
}))

function harness(input: Readonly<{
  ratioFresh?: boolean
  footprintFresh?: boolean
  liquidationFresh?: boolean
}>) {
  // 足迹/清算是 4 小时档：造「过期」就放到 10 小时前，「新鲜」就 1 小时前。
  const bucket = (fresh: boolean | undefined): number => fresh === false ? asOfMs - 10 * hour : asOfMs - hour
  const store = {
    readRatioSeries: vi.fn(async () => input.ratioFresh === false
      ? { state: 'empty' as const }
      : { state: 'available' as const, value: ratioRows.map((row) => ({ ...row, bucketMs: bucket(input.ratioFresh) - (asOfMs - row.bucketMs) })) }),
    readFootprint: vi.fn(async () => input.footprintFresh === false
      ? { state: 'empty' as const }
      : {
          state: 'available' as const,
          value: {
            collectedBucketMs: bucket(input.footprintFresh), windowStartMs: asOfMs - windowMs, windowEndMs: asOfMs,
            barMs: hour, bars: 168,
            bands: [{ lowPrice: 44_400, highPrice: 44_700, buyBase: 66_000, sellBase: 66_361 }]
          }
        }),
    readLiquidation: vi.fn(async () => input.liquidationFresh === false
      ? { state: 'empty' as const }
      : {
          state: 'available' as const,
          value: {
            collectedBucketMs: bucket(input.liquidationFresh), windowStartMs: asOfMs - windowMs, windowEndMs: asOfMs,
            lastPrice: 44_500, rangeLow: 40_975, rangeHigh: 53_933,
            levels: [{ price: 41_300, notionalUsd: 5.0e8 }]
          }
        }),
    upsertRatio: vi.fn(async () => true),
    upsertLiquidation: vi.fn(async () => true)
  }
  const read = {
    ratios: vi.fn(async () => ({
      state: 'available' as const, asOf, asset: 'btc' as const, barMs: hour, windowMs,
      points: {
        topPositions: [{ observedAt: '2026-12-07T10:00:00.000Z', ratio: 1.65 }],
        topAccounts: [{ observedAt: '2026-12-07T10:00:00.000Z', ratio: 2.1 }],
        allAccounts: [{ observedAt: '2026-12-07T10:00:00.000Z', ratio: 1.9 }]
      }
    })),
    footprint: vi.fn(async () => ({ state: 'unavailable' as const, failureCode: 'x' })),
    liquidationMap: vi.fn(async () => ({
      state: 'available' as const, asOf, asset: 'btc' as const, lastPrice: 47_927,
      rangeLow: 40_975, rangeHigh: 53_933, notionalUnit: 'usd' as const, estimated: true as const,
      levels: [{ price: 41_300, notionalUsd: 5.0e8 }]
    }))
  }
  const reader = createFuturesCrowdingReader({
    read: read as never, store: store as never, now: () => asOf
  })
  return { reader, read, store }
}

describe('库优先读路径', () => {
  it('库新鲜：多空比一次现取请求都不发（计数断言）', async () => {
    const { reader, read } = harness({ ratioFresh: true })
    const result = await reader.ratios({ asOf, asset: 'btc' })
    expect(result.state).toBe('available')
    expect(read.ratios).toHaveBeenCalledTimes(0)
  })

  it('库新鲜：清算地图零请求，且现价与区间来自同一份快照', async () => {
    const { reader, read } = harness({ liquidationFresh: true })
    const result = await reader.liquidationMap({ asOf, asset: 'btc' })
    expect(result).toMatchObject({ state: 'available', lastPrice: 44_500, rangeLow: 40_975, rangeHigh: 53_933 })
    expect(read.liquidationMap).toHaveBeenCalledTimes(0)
  })

  /**
   * 真机 2026-12-09：12:15（桶龄 3h15m）中表有数，13:16（桶龄 4h16m）中表与价位尺一起空。
   * 采集 4 小时一轮、桶按整点写；阈值恰好 4 小时时，每轮末尾都会被判过期 → 回落现取 → 一失败就是「未接」。
   * 阈值改成「采集间隔 + 一个桶」后，桶龄 4h16m 必须仍然命中库、零请求。
   */
  it('桶龄 4 小时 16 分仍在窗口内：命中库、零请求', async () => {
    const { reader, read, store } = harness({ liquidationFresh: true })
    store.readLiquidation.mockResolvedValueOnce({
      state: 'available' as const,
      value: {
        collectedBucketMs: asOfMs - (4 * hour + 16 * 60 * 1000),
        windowStartMs: asOfMs - windowMs, windowEndMs: asOfMs,
        lastPrice: 47_480, rangeLow: 41_396, rangeHigh: 52_829,
        levels: [{ price: 44_958, notionalUsd: 5.9e8 }]
      }
    } as never)
    const result = await reader.liquidationMap({ asOf, asset: 'btc' })
    expect(result.state, '桶龄 4h16m 被判过期，中表就会写未接').toBe('available')
    expect(read.liquidationMap, '判过期就会回落现取，多花一次请求').toHaveBeenCalledTimes(0)
  })

  it('库过期：才现取，并把结果回写', async () => {
    const { reader, read, store } = harness({ ratioFresh: false, liquidationFresh: false })
    await reader.ratios({ asOf, asset: 'btc' })
    expect(read.ratios).toHaveBeenCalledTimes(1)
    expect(store.upsertRatio).toHaveBeenCalled()
    await reader.liquidationMap({ asOf, asset: 'btc' })
    expect(read.liquidationMap).toHaveBeenCalledTimes(1)
    expect(store.upsertLiquidation).toHaveBeenCalled()
  })

  it('新鲜度与采集节奏都按类型分开，且两两对齐（阈值不短于采集间隔）', () => {
    // 多空比：1 小时一个点，阈值 2 小时（两个桶）。
    expect(FUTURES_CROWDING_CADENCE_MS.ratio).toBe(hour)
    expect(FUTURES_CROWDING_FRESHNESS_MS.ratio).toBe(2 * hour)
    // 足迹与清算：滚动快照，4 小时一次；阈值同为 4 小时——短于采集间隔就会「刚写就被判过期、又去现取」。
    expect(FUTURES_CROWDING_CADENCE_MS.footprint).toBe(4 * hour)
    expect(FUTURES_CROWDING_FRESHNESS_MS.footprint).toBe(4 * hour)
    expect(FUTURES_CROWDING_CADENCE_MS.liquidation).toBe(4 * hour)
    // 清算的阈值是「采集间隔 + 一个整点桶」：等于采集间隔时，桶一写下就开始倒计时，
    // 下一轮采集稍晚几分钟判 stale，界面回落现取一失败就是「未接」（2026-12-09 真机两次）。
    expect(FUTURES_CROWDING_FRESHNESS_MS.liquidation).toBe(5 * hour)
  })

  it('平均请求数 ≈ 7 次/小时（最坏一轮 10 次只在三种都到点时发生）', () => {
    const averagePerHour =
      (6 * hour) / FUTURES_CROWDING_CADENCE_MS.ratio
      + (2 * hour) / FUTURES_CROWDING_CADENCE_MS.footprint
      + (2 * hour) / FUTURES_CROWDING_CADENCE_MS.liquidation
    expect(averagePerHour).toBeCloseTo(7, 6)
    // 最坏一轮：多空比 6（3 条 × 2 资产）+ 足迹 2（一次读带回两资产）+ 清算 2。
    expect(6 + 2 + 2).toBe(10)
  })

  it('足迹图：4 小时内库命中零请求，超过 4 小时才现取', async () => {
    const withinFourHours = harness({ footprintFresh: true })
    await withinFourHours.reader.footprint({ asOf, asset: 'btc' })
    expect(withinFourHours.read.footprint).toHaveBeenCalledTimes(0)
    const expired = harness({ footprintFresh: false })
    await expired.reader.footprint({ asOf, asset: 'btc' })
    expect(expired.read.footprint).toHaveBeenCalledTimes(1)
  })

  it('真机形状：167 点、末点 1h44m 前、跨度盖满 7 天 -> 命中且零请求', async () => {
    // 真机库里的形状（2026-12-07 实测）：BTC 167 行，2026-11-30T12:00Z → 2026-12-07T10:00Z，
    // 那次读取却仍然发了请求并撞上 429。命中判据必须与「末点最多落后两个桶」一致。
    const newestMs = Date.parse('2026-12-07T10:00:00.000Z')
    const rows = Array.from({ length: 167 }, (_, index) => ({
      bucketMs: newestMs - (166 - index) * hour,
      topPositions: 1.6, topAccounts: 2.1, allAccounts: 1.9
    }))
    const read = { ratios: vi.fn(), footprint: vi.fn(), liquidationMap: vi.fn() }
    const store = {
      readRatioSeries: vi.fn(async () => ({ state: 'available' as const, value: rows })),
      readFootprint: vi.fn(async () => ({ state: 'empty' as const })),
      readLiquidation: vi.fn(async () => ({ state: 'empty' as const })),
      upsertRatio: vi.fn(async () => true),
      upsertLiquidation: vi.fn(async () => true)
    }
    const reader = createFuturesCrowdingReader({
      read: read as never, store: store as never,
      // 重启时 UTC 11:44，最新桶 10:00Z（1h44m 前）。
      now: () => '2026-12-07T11:44:00.000Z'
    })
    const result = await reader.ratios({ asOf: '2026-12-07T11:44:00.000Z', asset: 'btc' })
    expect(result.state).toBe('available')
    expect(read.ratios).toHaveBeenCalledTimes(0)
    const points = (result as Extract<typeof result, { state: 'available' }>).points
    expect(points.topPositions).toHaveLength(167)
    expect(points.topPositions.at(-1)!.observedAt).toBe('2026-12-07T10:00:00.000Z')
  })

  it('半条曲线不算命中：跨度不足 7 天要现取（否则图上会少一段）', async () => {
    const newestMs = Date.parse('2026-12-07T10:00:00.000Z')
    const shortRows = Array.from({ length: 20 }, (_, index) => ({
      bucketMs: newestMs - (19 - index) * hour, topPositions: 1.6, topAccounts: 2.1, allAccounts: 1.9
    }))
    const read = { ratios: vi.fn(async () => ({ state: 'unavailable' as const, failureCode: 'x' })), footprint: vi.fn(), liquidationMap: vi.fn() }
    const store = {
      readRatioSeries: vi.fn(async () => ({ state: 'available' as const, value: shortRows })),
      readFootprint: vi.fn(async () => ({ state: 'empty' as const })),
      readLiquidation: vi.fn(async () => ({ state: 'empty' as const })),
      upsertRatio: vi.fn(async () => true),
      upsertLiquidation: vi.fn(async () => true)
    }
    const reader = createFuturesCrowdingReader({ read: read as never, store: store as never, now: () => '2026-12-07T11:44:00.000Z' })
    await reader.ratios({ asOf: '2026-12-07T11:44:00.000Z', asset: 'btc' })
    expect(read.ratios).toHaveBeenCalledTimes(1)
  })

  it('首选（币安）可用时，0xRouter 那条一次都不走', async () => {
    const built = harness({ ratioFresh: false })
    const reader = createFuturesCrowdingReader({
      read: built.read as never, store: built.store as never, now: () => asOf,
      ratioPrimary: async () => ({
        state: 'available', asOf, asset: 'btc', barMs: hour, windowMs,
        points: {
          topPositions: [{ observedAt: '2026-12-07T10:00:00.000Z', ratio: 1.65 }],
          topAccounts: [{ observedAt: '2026-12-07T10:00:00.000Z', ratio: 2.1 }],
          allAccounts: [{ observedAt: '2026-12-07T10:00:00.000Z', ratio: 1.9 }]
        }
      })
    })
    const result = await reader.ratios({ asOf, asset: 'btc' })
    expect(result.state).toBe('available')
    expect(built.read.ratios).toHaveBeenCalledTimes(0)
    // 首选读到的数照常回写库（下一轮就零请求）。
    expect(built.store.upsertRatio).toHaveBeenCalled()
  })

  it('首选失败才回退 0xRouter，且回退不改选择', async () => {
    const built = harness({ ratioFresh: false })
    const primary = vi.fn(async (_input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>): Promise<import('../contracts/longShortRatio').LongShortRatioResult> =>
      ({ state: 'unavailable', failureCode: 'long-short-ratio-query-unavailable' }))
    const reader = createFuturesCrowdingReader({
      read: built.read as never, store: built.store as never, now: () => asOf, ratioPrimary: primary
    })
    const result = await reader.ratios({ asOf, asset: 'btc' })
    expect(primary).toHaveBeenCalledTimes(1)
    expect(built.read.ratios).toHaveBeenCalledTimes(1)
    expect(result.state).toBe('available')
  })
})

describe('多空比回写：只写三条序列都有的完整桶，绝不用 0 补缺', () => {
  it('三条时间戳不齐：只回写共同时刻的桶', async () => {
    const { reader, read, store } = harness({ ratioFresh: false })
    const t0 = '2026-12-07T08:00:00.000Z'
    const t1 = '2026-12-07T09:00:00.000Z'
    const t2 = '2026-12-07T10:00:00.000Z'
    read.ratios.mockResolvedValueOnce({
      state: 'available', asOf, asset: 'btc', barMs: hour, windowMs,
      points: {
        topPositions: [
          { observedAt: t0, ratio: 1.6 }, { observedAt: t1, ratio: 1.7 }, { observedAt: t2, ratio: 1.8 }
        ],
        topAccounts: [{ observedAt: t0, ratio: 2.1 }, { observedAt: t2, ratio: 2.2 }],
        allAccounts: [{ observedAt: t0, ratio: 1.9 }, { observedAt: t1, ratio: 2.0 }]
      }
    })
    const result = await reader.ratios({ asOf, asset: 'btc' })
    expect(result.state).toBe('available')
    expect(store.upsertRatio).toHaveBeenCalledTimes(1)
    expect(store.upsertRatio).toHaveBeenCalledWith({
      asset: 'btc',
      bucket: { bucketMs: Date.parse(t0), topPositions: 1.6, topAccounts: 2.1, allAccounts: 1.9 },
      collectedAt: asOf
    })
  })

  it('缓存里混着 0 值行：过滤坏点后仍新鲜就返回干净序列，不把非法 DTO 交给 IPC', async () => {
    const { reader, read, store } = harness({ ratioFresh: true })
    const dirty = ratioRows.map((row, index) => index === 10 ? { ...row, topAccounts: 0 } : { ...row })
    store.readRatioSeries.mockResolvedValueOnce({ state: 'available' as const, value: dirty })
    const result = await reader.ratios({ asOf, asset: 'btc' })
    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    for (const series of ['topPositions', 'topAccounts', 'allAccounts'] as const) {
      expect(result.points[series].every((point) => Number.isFinite(point.ratio) && point.ratio > 0)).toBe(true)
    }
    expect(result.points.topAccounts).toHaveLength(166)
    expect(read.ratios).toHaveBeenCalledTimes(0)
  })
})
