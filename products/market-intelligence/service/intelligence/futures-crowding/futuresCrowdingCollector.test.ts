import { describe, expect, it, vi } from 'vitest'

import { createFuturesCrowdingCollector, futuresCrowdingCollectionPolicy } from './futuresCrowdingCollector'

/**
 * 采集作业（2026-12-07 落库）：三个能力各一个定义，关掉就摘掉；一轮只写读到的那些桶。
 *
 * 这里钉的是「作业层」的三件事：关掉时不发请求、同桶重跑不重复写、某一项读不到时不写脏数据。
 */
const hour = 3_600_000
const nowMs = Date.parse('2026-12-07T10:30:00.000Z')
const asOf = new Date(nowMs).toISOString()
const bucketMs = Math.floor(nowMs / hour) * hour

const ratioPayload = (asset: 'btc' | 'eth') => ({
  state: 'available' as const, asOf, asset, barMs: hour, windowMs: 7 * 24 * hour,
  points: {
    topPositions: [{ observedAt: '2026-12-07T10:00:00.000Z', ratio: asset === 'btc' ? 1.65 : 1.73 }],
    topAccounts: [{ observedAt: '2026-12-07T10:00:00.000Z', ratio: 2.1 }],
    allAccounts: [{ observedAt: '2026-12-07T10:00:00.000Z', ratio: 1.9 }]
  }
})

function build(input: Readonly<{
  enabled?: Record<string, boolean>
  ratioState?: 'available' | 'unavailable'
  footprintState?: 'available' | 'unavailable'
}> = {}) {
  const schedules: string[] = []
  const removed: string[] = []
  const handlers = new Map<string, () => Promise<void>>()
  const jobRuntime = {
    registerHandler: (id: string, handler: () => Promise<void>) => { handlers.set(id, handler) },
    setSchedule: async (definition: { id: string }) => { schedules.push(definition.id) },
    removeSchedule: async (id: string) => { removed.push(id) }
  }
  const store = {
    upsertRatio: vi.fn(async (_input: unknown) => 'updated' as const),
    upsertFootprint: vi.fn(async (_input: unknown) => 'updated' as const),
    upsertLiquidation: vi.fn(async (_input: unknown) => 'updated' as const)
  }
  const read = {
    ratios: vi.fn(async ({ asset }: { asset: 'btc' | 'eth' }) =>
      input.ratioState === 'unavailable' ? { state: 'unavailable' as const, failureCode: 'x' } : ratioPayload(asset)),
    footprint: vi.fn(async () => input.footprintState === 'unavailable'
      ? { state: 'unavailable' as const, failureCode: 'x' }
      : {
          state: 'available' as const, asOf, windowMs: 7 * 24 * hour, barMs: hour, bars: 168,
          bands: {
            btc: [{ lowPrice: 44_400, highPrice: 44_700, buyVolume: 66_000, sellVolume: 66_361 }],
            eth: [{ lowPrice: 1_400, highPrice: 1_420, buyVolume: 4_000_000, sellVolume: 592_118 }]
          }
        }),
    liquidationMap: vi.fn(async () => ({
      state: 'available' as const, asOf, asset: 'btc' as const, lastPrice: 44_500,
      rangeLow: 40_975, rangeHigh: 53_933, notionalUnit: 'usd' as const, estimated: true as const,
      levels: [{ price: 41_300, notionalUsd: 5.0e8 }]
    }))
  }
  const enabled = input.enabled ?? { ratio: true, footprint: true, liquidation: true }
  const collector = createFuturesCrowdingCollector({
    jobRuntime: jobRuntime as never, read: read as never, store: store as never,
    isEnabled: async (kind) => enabled[kind] !== false,
    now: () => nowMs
  })
  return { collector, store, read, schedules, removed, handlers }
}

describe('合约拥挤度采集', () => {
  it('关掉的能力不挂作业、也不发请求', async () => {
    const built = build({ enabled: { ratio: true, footprint: false, liquidation: false } })
    await built.collector.sync()
    expect(built.schedules).toEqual([futuresCrowdingCollectionPolicy.jobs.ratio])
    expect(built.removed).toEqual([futuresCrowdingCollectionPolicy.jobs.footprint, futuresCrowdingCollectionPolicy.jobs.liquidation])
    // 关掉的那项直接跑一轮：一次请求都不发。
    expect(await built.collector.run('footprint')).toBe(0)
    expect(built.read.footprint).not.toHaveBeenCalled()
  })

  it('多空比：两个资产各写一桶，桶时刻对齐整点', async () => {
    const built = build()
    expect(await built.collector.run('ratio')).toBe(2)
    expect(built.store.upsertRatio).toHaveBeenCalledTimes(2)
    const first = built.store.upsertRatio.mock.calls[0]?.[0] as unknown as {
      asset: string; bucket: { bucketMs: number; topPositions: number }
    }
    expect(first.asset).toBe('btc')
    expect(first.bucket.bucketMs).toBe(bucketMs)
    expect(first.bucket.topPositions).toBe(1.65)
  })

  it('足迹图：一次读带回两个资产，各写一桶；档原样存不合并', async () => {
    const built = build()
    expect(await built.collector.run('footprint')).toBe(2)
    expect(built.read.footprint).toHaveBeenCalledTimes(1)
    const eth = built.store.upsertFootprint.mock.calls[1]?.[0] as unknown as {
      bands: readonly { lowPrice: number; highPrice: number; buyBase: number; sellBase: number }[]
      windowStartMs: number
      windowEndMs: number
    }
    expect(eth.bands).toEqual([{ lowPrice: 1_400, highPrice: 1_420, buyBase: 4_000_000, sellBase: 592_118 }])
    // 快照必须带窗口起止：没有它就没法判过期、没法复盘「当时那两条带」。
    expect(eth.windowEndMs - eth.windowStartMs).toBe(7 * 24 * hour)
  })

  it('读不到就不写：不把空结果当成一桶写进去', async () => {
    const built = build({ ratioState: 'unavailable', footprintState: 'unavailable' })
    expect(await built.collector.run('ratio')).toBe(0)
    expect(await built.collector.run('footprint')).toBe(0)
    expect(built.store.upsertRatio).not.toHaveBeenCalled()
    expect(built.store.upsertFootprint).not.toHaveBeenCalled()
  })

  it('handler 到点自己再查一次开关：挂着但刚关掉时也不花额度', async () => {
    const built = build()
    await built.collector.sync()
    const flag = { value: true }
    const collector = createFuturesCrowdingCollector({
      jobRuntime: { registerHandler: () => undefined, setSchedule: async () => undefined, removeSchedule: async () => undefined } as never,
      read: built.read as never, store: built.store as never,
      isEnabled: async () => flag.value,
      now: () => nowMs
    })
    flag.value = false
    expect(await collector.run('ratio')).toBe(0)
  })
})
