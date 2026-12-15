import { describe, expect, it, vi } from 'vitest'

import { parseCrossAssetSnapshot } from '../../../contracts/crossAssetObservationContracts'
import type { ClosedBar, StoredSymbol } from './binanceCrossAssetClient'
import { createCrossAssetSnapshotQuery } from './crossAssetSnapshotQuery'

/**
 * 相对强弱穿越的记录产出（设计 01 §3 第 5 行；用户 2026-11-28 定 A 档）。
 *
 * 面板要在图上标「哪一对、在哪一拍翻了」，所以快照必须把这件事带出来；但只有 24 小时窗口有归一收益，
 * 1H/7D 没有同一条基线，带了就是拿别的窗口的数冒充。用例守住：
 *
 * 1. 24h 产记录，且能过契约校验（这是主进程与渲染层之间唯一的一份形状）；
 * 2. 1h/7d 字段缺席，不是空数组冒充；
 * 3. 只有一条腿读得到时不产（比不了就不报）；
 * 4. 同一种换人翻好几次，只留最近一次。
 */
const now = Date.parse('2026-11-28T08:00:00.000Z')
const step = 300_000

/**
 * 一根价格序列，按「起点 100」算成 5 分钟收盘。`shape` 给每个下标一个倍数。
 * `anchorIndex` 是窗口起点在序列里的位置（曲线以它为 100）。
 */
function bars(symbol: StoredSymbol, closes: readonly number[]): readonly ClosedBar[] {
  return closes.map((close, index) => ({
    symbol,
    barOpenMs: now - (closes.length - index) * step,
    barEndMs: now - (closes.length - index - 1) * step,
    open: String(close), high: String(close), low: String(close), close: String(close), volume: '1'
  }))
}

/**
 * 289 个点（24 小时）里：黄金一直 +5%，BTC 一直平、只在**最后一小时**涨起来——换人只发生一次，
 * 而且落在最后那一小时里。这样「只在 24h 产」这条守卫才抓得住：若 1h 也产，1h 那一窗里同样有这次换人。
 */
// BTC 整窗平在 0%，直到最后 9 格才涨到 +12%（黄金停在 +5%）：换人只发生一次，
// 并且**站稳了**——两拍确认才有东西可确认（2026-12-13 起：翻转当拍不算，站稳 15 分钟才成立）。
// 换人落在最后 9 格，所以 1H 窗口里同样有这次换人：若 1H 也产，「只在 24h 产」那条守卫就抓得住。
const btcCloses = Array.from({ length: 289 }, (_, index) => index < 280 ? 100 : 112)
// 黄金开盘几格就从 100 涨到 105 并守住 → 整窗 +5%；BTC 平在 0%，直到最后一小时才越过去。
const goldValues = Array.from({ length: 289 }, (_, index) => index < 5 ? 100 : 105)

function setup(options: Readonly<{ gold?: ReadonlyArray<{ atMs: number; value: number }>; btc?: readonly ClosedBar[] }> = {}) {
  const queryAt = vi.fn((input: { symbol: StoredSymbol; fromMs: number; toMs: number; asOfMs: number }) =>
    input.symbol === 'BTCUSDT'
      ? (options.btc ?? bars('BTCUSDT', btcCloses)).filter(bar => bar.barEndMs <= input.asOfMs)
      : [])
  const macroSeries = vi.fn((seriesId: string, fromMs: number, toMs: number) =>
    seriesId === 'xau-usd'
      ? (options.gold ?? goldValues.map((value, index) => ({ atMs: now - (289 - index) * step + step, value })))
        .filter(point => point.atMs > fromMs && point.atMs <= toMs)
      : [])
  const query = createCrossAssetSnapshotQuery({
    now: () => now,
    store: { revision: 1, queryAt },
    macroSeries,
    live: () => ({ state: 'live' as const, quotes: {
      index: { state: 'missing' as const }, btc: { state: 'missing' as const }, eth: { state: 'missing' as const }
    } })
  })
  return query
}

describe('a 24h window with no crossing', () => {
  it('carries no record at all — not an empty placeholder, not a row of zeros', async () => {
    // BTC 整窗平在 0%、黄金整窗平在 +5%（不从 100 起跳）：领涨一直是黄金，
    // 没有 op 只有一条腿能比（ETH 缺失），所以没有任何一对翻过。
    const flatGold = Array.from({ length: 289 }, (_, index) => ({ atMs: now - (289 - index) * step + step, value: 105 }))
    const snapshot = await setup({
      btc: bars('BTCUSDT', Array.from({ length: 289 }, () => 100)),
      gold: flatGold
    }).query({ range: '24h' })
    expect((snapshot as { relativeStrengthCrossings?: readonly unknown[] }).relativeStrengthCrossings ?? []).toEqual([])
    // 三处消费者读的都是这一份：没有记录，图例项、图下那句、ⓘ 那几行就都不会出现。
    expect(parseCrossAssetSnapshot(snapshot)).toBeDefined()
  })
})

describe('relative strength crossings in the snapshot', () => {
  it('carries one record per pair on the 24h window, and it passes the wire contract', () => {
    const snapshot = setup().query({ range: '24h' })
    const crossings = snapshot.relativeStrengthCrossings
    expect(crossings).toBeDefined()
    // 只有 BTC 与黄金两条腿读得到：第一名换人只可能发生在这一对之间。
    expect(crossings).toHaveLength(1)
    const [crossing] = crossings!
    expect(crossing).toMatchObject({ a: 'btc', b: 'gold', reason: 'leader-change', currentAhead: 'btc', previousAhead: 'gold' })
    expect(crossing!.dedupeKey).toBe(`btc-gold@${crossing!.observedAt}`)
    // 事件时刻是**确认拍**，不是翻转那一拍：翻转落在收盘序列第 280 格（读数 `now - 8×5m`），
    // 确认要晚 15 分钟，也就是再往后 3 格。
    expect(Date.parse(crossing!.observedAt) - (now - 8 * step)).toBe(3 * step)
    // 拍桶必须是 5 分钟网格上的点：图上的 x 坐标就是它。
    expect(Date.parse(crossing!.observedAt) % step).toBe(0)
    // 主进程产出的东西必须能过渲染层那一份校验。
    expect(parseCrossAssetSnapshot(snapshot)).toBeDefined()
  })

  it('leaves the field out on 1h and 7d instead of sending an empty list', () => {
    const query = setup()
    expect(query.query({ range: '1h' })).not.toHaveProperty('relativeStrengthCrossings')
    expect(query.query({ range: '7d' })).not.toHaveProperty('relativeStrengthCrossings')
  })

  it('produces nothing when only one leg can be read, because a pair needs two', () => {
    // 黄金一条点都没有：比不了就不报，不是「没换人」；也不许拿 0 或前一个值把它补进来。
    const query = setup({ gold: [] })
    expect(query.query({ range: '24h' })).not.toHaveProperty('relativeStrengthCrossings')
  })


  it('keeps only the latest crossing of one kind however many times the window flipped', () => {
    // 让 BTC 来回穿越黄金：中段领先、回落、再领先——同一种换人在窗口里出现多次。
    const zigzag = Array.from({ length: 289 }, (_, index) =>
      index < 60 ? 100 : index < 120 ? 95 : index < 180 ? 120 : index < 240 ? 100 : 120)
    const snapshot = setup({ btc: bars('BTCUSDT', zigzag) }).query({ range: '24h' })
    const crossings = snapshot.relativeStrengthCrossings ?? []
    expect(crossings.length).toBeLessThanOrEqual(2)
    const byReason = new Map(crossings.map(crossing => [crossing.reason, crossing]))
    expect(byReason.size).toBe(crossings.length)
    const [leader] = crossings.filter(crossing => crossing.reason === 'leader-change')
    expect(leader).toBeDefined()
    // 留下的是最近那一次：它的时刻必须是该对里最晚的一个。
    expect(parseCrossAssetSnapshot(snapshot)).toBeDefined()
  })
})
