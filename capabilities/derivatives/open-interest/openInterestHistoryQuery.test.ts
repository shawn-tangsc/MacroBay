import { describe, expect, it, vi } from 'vitest'

import type { PositioningStoredBar } from '../store/perpetualPositioningStore'
import { queryOpenInterestHistoryAsync } from './openInterestHistoryQuery'

const asOf = '2026-10-29T00:00:00.000Z'
const asOfMs = Date.parse(asOf)

/** `count` closed 15m buckets ending one bucket before `asOf`, flat open interest. */
function rows(count: number, change?: (index: number, bar: PositioningStoredBar) => PositioningStoredBar): PositioningStoredBar[] {
  const start = asOfMs - count * 900_000
  return Array.from({ length: count }, (_, index) => {
    const bar: PositioningStoredBar = {
      observedAt: new Date(start + index * 900_000).toISOString(),
      notionalUsd: 8_000_000_000,
      volumeBase: 1_000,
      closePrice: 79_000
    }
    return change ? change(index, bar) : bar
  })
}

const store = (btc: readonly PositioningStoredBar[], eth: readonly PositioningStoredBar[] = btc) => ({
  read: vi.fn(async () => ({ state: 'available' as const, btc, eth }))
})

describe('open interest query', () => {
  it('folds a full week into one point per hour, stamped at the hour', async () => {
    const result = await queryOpenInterestHistoryAsync({ asOf, window: '7d', store: store(rows(672)) })
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.btc.length).toBe(168)
    for (const point of result.btc) expect(point.observedAt.endsWith(':00.000Z')).toBe(true)
  })

  it('carries the newest reading even though the folded point is stamped at the hour', async () => {
    // 折叠点落在 01:00，而它承载的最新读数是 01:45：卡面判「是否滞后」要用后者（用户 2026-11-10 现场）。
    const result = await queryOpenInterestHistoryAsync({ asOf, window: '7d', store: store(rows(672)) })
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.btc.at(-1)!.observedAt.endsWith(':00.000Z')).toBe(true)
    expect(result.newestReadingAt).toBe(new Date(asOfMs - 900_000).toISOString())
  })

  it('keeps the native 15-minute points on the 24-hour window', async () => {
    const result = await queryOpenInterestHistoryAsync({ asOf, window: '24h', store: store(rows(96)) })
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.btc).toHaveLength(96)
    expect(result.btc.at(-1)!.observedAt).toBe(new Date(asOfMs - 900_000).toISOString())
  })

  it('reads one extra lookback so a liquidation can be judged at the window edge', async () => {
    const s = store(rows(672))
    await queryOpenInterestHistoryAsync({ asOf, window: '7d', store: s })
    // 默认（卡片走的那条）：窗口加投降判定的一次回看，和加分位之前一模一样。
    expect(s.read).toHaveBeenCalledWith({ asOf, bars: 672 + 96 })
    await queryOpenInterestHistoryAsync({ asOf, window: '24h', store: s })
    expect(s.read).toHaveBeenLastCalledWith({ asOf, bars: 96 + 96 })
  })

  it('reaches back 40 whole UTC days only when the day series is asked for', async () => {
    const s = store(rows(672))
    const result = await queryOpenInterestHistoryAsync({ asOf, window: '7d', store: s, includeDailyCloses: true })
    // 一次读同时答窗口与日收盘：40 个整 UTC 日 × 96 格。
    expect(s.read).toHaveBeenCalledWith({ asOf, bars: 3_744 })
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.dailyCloses!.btc.unit).toBe('utc-day')
  })

  it('leaves the day series out of the default read', async () => {
    const result = await queryOpenInterestHistoryAsync({ asOf, window: '7d', store: store(rows(672)) })
    if (result.state !== 'available') throw new Error('expected available')
    expect('dailyCloses' in result).toBe(false)
  })

  it('groups one close per UTC day and leaves a day with no bucket out', async () => {
    // 三天整桶，中间那天整天缺失：日收盘是两天的，样本数就是 2——补前值会变成 3。
    const threeDays = rows(288).filter((bar) => !bar.observedAt.startsWith('2026-10-27'))
    const result = await queryOpenInterestHistoryAsync({ asOf, window: '7d', store: store(threeDays), includeDailyCloses: true })
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.dailyCloses!.btc).toEqual({
      unit: 'utc-day',
      samples: 2,
      points: [
        { day: '2026-10-26', close: 8_000_000_000 },
        { day: '2026-10-28', close: 8_000_000_000 }
      ]
    })
    expect(result.dailyCloses!.btc.points.map((point) => point.day)).not.toContain('2026-10-27')
  })

  it('takes each day’s last bucket as its close', async () => {
    const shaped = rows(192, (index, bar) => ({ ...bar, notionalUsd: index }))
    const result = await queryOpenInterestHistoryAsync({ asOf, window: '24h', store: store(shaped), includeDailyCloses: true })
    if (result.state !== 'available') throw new Error('expected available')
    // 192 桶跨 10-27 与 10-28；每天取的是自己的最后一格（95 / 191），不是当天第一格。
    expect(result.dailyCloses!.btc.points.at(-1)).toEqual({ day: '2026-10-28', close: 191 })
    expect(result.dailyCloses!.btc.samples).toBe(2)
  })

  it('computes changes from native buckets, not from folded points', async () => {
    const withDrop = rows(672, (index, bar) => index === 671 ? { ...bar, notionalUsd: 7_840_000_000 } : bar)
    const result = await queryOpenInterestHistoryAsync({ asOf, window: '7d', store: store(withDrop) })
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.change!.btc).toEqual({ h1Pct: -2, h24Pct: -2 })
  })

  it('omits a change whose reference bucket is missing instead of writing zero', async () => {
    const sparse = rows(672).filter(bar => Date.parse(bar.observedAt) !== asOfMs - 86_400_000 - 900_000)
    const result = await queryOpenInterestHistoryAsync({ asOf, window: '7d', store: store(sparse) })
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.change!.btc.h24Pct).toBeUndefined()
    expect(result.change!.btc.h1Pct).toBeDefined()
  })

  it('marks a 15-minute collapse inside the window and keeps it out of the next one', async () => {
    const at = 500
    const collapse = rows(672, (index, bar) => index < at ? bar : index === at
      ? { ...bar, notionalUsd: 7_840_000_000, closePrice: 78_000, volumeBase: 3_000 }
      : bar)
    const weekly = await queryOpenInterestHistoryAsync({ asOf, window: '7d', store: store(collapse) })
    if (weekly.state !== 'available') throw new Error('expected available')
    expect(weekly.liquidationHintsState).toBe('available')
    expect(weekly.liquidationHints?.length).toBeGreaterThan(0)

    const daily = await queryOpenInterestHistoryAsync({ asOf, window: '24h', store: store(collapse) })
    if (daily.state !== 'available') throw new Error('expected available')
    expect(daily.liquidationHints).toBeUndefined()
  })

  it('carries every hit in the window instead of the newest eight', async () => {
    // 5 桶 × 2 资产 = 10 次命中。用户 2026-11-29：「这个区间里面，有多少显示多少」——
    // 十条全带上，不许再有「只留最近八条」那道显示上限。
    const collapsing = (count: number): PositioningStoredBar[] => rows(count, (index, bar) => {
      const age = count - 1 - index
      if (age >= 5) return bar
      const step = 5 - age
      return {
        ...bar,
        notionalUsd: 8_000_000_000 * Math.pow(0.974, step),
        volumeBase: 2_500,
        closePrice: 79_000 * Math.pow(0.99, step)
      }
    })
    const result = await queryOpenInterestHistoryAsync({ asOf, window: '24h', store: store(collapsing(120)) })
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.liquidationHints).toHaveLength(10)
    expect(result.liquidationHintsTotal).toBe(10)
    // 一条没丢，就不许报「截断」。
    expect(result.liquidationHintsTruncated).toBeUndefined()
  })

  it('drops the oldest only when the payload cannot hold them all, and reports every one of them', async () => {
    // 7 天窗口、96 根以后的每根都满足三条：命中数远超 32 KiB 的载荷预算。能带多少带多少，
    // 差额只能靠总数报出来——不许悄悄少，也不许因为装不下就把整张图变成「读不到」。
    // 每 3 小时一处骤降：一周 56 处 × 2 资产 = 112 条，远超 32 KiB 能带走的量。
    const dense = rows(672 + 96, (index, bar) => index >= 96 && index % 12 === 0
      ? { ...bar, notionalUsd: 7_840_000_000, volumeBase: 3_000, closePrice: 75_840 }
      : bar)
    const result = await queryOpenInterestHistoryAsync({ asOf, window: '7d', store: store(dense) })
    if (result.state !== 'available') throw new Error('expected available')
    const carried = result.liquidationHints ?? []
    // 比原来那道 8 条上限多得多：预算是唯一的天花板。
    expect(carried.length).toBeGreaterThan(8)
    expect(result.liquidationHintsTotal).toBeGreaterThan(carried.length)
    expect(result.liquidationHintsTruncated).toBe(true)
    // 带走的是最新的那批：最后一条就是窗口里最新的一次命中（3 小时前那一处骤降）。
    expect(carried.at(-1)!.observedAt).toBe(new Date(asOfMs - 12 * 900_000).toISOString())
    expect(carried[0]!.observedAt < carried.at(-1)!.observedAt).toBe(true)
  })

  it('reports marks unavailable when the volume leg is missing, without blanking the series', async () => {
    const halfVolume = rows(672, (index, bar) => index % 2 === 0 ? { ...bar, volumeBase: null, closePrice: null } : bar)
    const result = await queryOpenInterestHistoryAsync({ asOf, window: '7d', store: store(halfVolume) })
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.liquidationHintsState).toBe('unavailable')
    expect(result.liquidationHints).toBeUndefined()
    expect(result.btc.length).toBe(168)
  })

  it('returns empty when the store has nothing', async () => {
    await expect(queryOpenInterestHistoryAsync({ asOf, window: '7d', store: { read: vi.fn(async () => ({ state: 'empty' as const })) } }))
      .resolves.toEqual({ state: 'empty', asOf, window: '7d' })
  })

  it('refuses a bad instant, a bad window, or an unusable store', async () => {
    const unavailable = { state: 'unavailable', failureCode: 'open-interest-history-query-unavailable' }
    await expect(queryOpenInterestHistoryAsync({ asOf: '2026-10-29 00:00', window: '7d', store: store([]) })).resolves.toEqual(unavailable)
    await expect(queryOpenInterestHistoryAsync({ asOf, window: '30d', store: store([]) })).resolves.toEqual(unavailable)
    await expect(queryOpenInterestHistoryAsync({ asOf, window: '7d', store: { read: vi.fn(async () => ({ state: 'unavailable' as const })) } })).resolves.toEqual(unavailable)
  })

  it('refuses a series that is not strictly ascending rather than sorting it', async () => {
    const broken = [...rows(24)].reverse()
    await expect(queryOpenInterestHistoryAsync({ asOf, window: '24h', store: store(broken) })).resolves.toEqual({
      state: 'unavailable', failureCode: 'open-interest-history-query-unavailable'
    })
  })

  it('stays inside the DTO byte budget', async () => {
    const result = await queryOpenInterestHistoryAsync({ asOf, window: '7d', store: store(rows(672)) })
    if (result.state !== 'available') throw new Error('expected available')
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(32 * 1024)
  })
})
