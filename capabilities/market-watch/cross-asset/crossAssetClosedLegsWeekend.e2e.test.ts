import { describe, expect, it } from 'vitest'

import { createCrossAssetSnapshotQuery } from '@capabilities/market-watch/browser'
import { createMacroLegSessionOf } from '@capabilities/market-watch/browser'

/**
 * 端到端：周末形状（**不含窗口起点锚点**，和真库一样）+ 真场次实现。
 *
 * 这是这轮唯一一直没交的凭证：接上场次 → 判读成立、档位是原档、`closedLegs` 里两条宏观腿各带
 * **真实收市时刻**；拆掉注入 → 回到今天的行为（`legs-missing`）。
 *
 * 为什么夹具故意不喂窗口起点：真实周末里黄金最后一根收盘落在窗口**之外**，窗口曲线末段是空槽。
 * 喂了锚点就跑不出真机那个形状，之前的用例正是这么「绿得没意义」的。
 */
const asOf = Date.parse('2026-12-13T12:00:00.000Z') // 周六
const step = 300_000
const windowStart = asOf - 86_400_000
const lastClose = Date.parse('2026-12-11T21:55:00.000Z') // 周五最后一根
const dayBefore = lastClose - 86_400_000 // 它自己的 24h 锚点

type Symbol = 'USTEC' | 'QQQUSDT' | 'ETHUSDT' | 'BTCUSDT'
const bar = (symbol: Symbol, index: number) => ({
  symbol, barOpenMs: windowStart + index * step - step, barEndMs: windowStart + index * step,
  open: '1', high: '1', low: '1', close: String(100 + index * 0.2), volume: '1'
})
const bars = (symbol: Symbol) => Array.from({ length: 289 }, (_, index) => bar(symbol, index)).filter(candidate => candidate.barEndMs <= asOf)

function snapshotOf(withSession: boolean): { state: string; scenario?: string; reason?: string; closedLegs?: readonly { leg: string; atMs: string }[] } {
  const query = createCrossAssetSnapshotQuery({
    now: () => asOf,
    store: { revision: 1, queryAt: (input: { symbol: Symbol; asOfMs: number }) => bars(input.symbol).filter(candidate => candidate.barEndMs <= input.asOfMs) },
    indexFeed: () => ({ state: 'unavailable' as const }),
    // 宏观只有周五收盘与它自己的 24h 锚点：窗口里一个点都没有（真周末就是这样）。
    macroSeries: (seriesId: string, fromMs: number, toMs: number) => {
      const points = seriesId === 'xau-usd' ? [{ atMs: dayBefore, value: 100 }, { atMs: lastClose, value: 110 }]
        : seriesId === 'dxy-real' || seriesId === 'dxy-synthetic' ? [{ atMs: dayBefore, value: 100 }, { atMs: lastClose, value: 90 }]
          : []
      return points.filter(point => point.atMs > fromMs && point.atMs <= toMs)
    },
    live: () => ({ state: 'unavailable' as const, quotes: { index: { state: 'missing' as const }, btc: { state: 'missing' as const }, eth: { state: 'missing' as const } } }),
    ...(withSession ? { legSessionOf: createMacroLegSessionOf() } : {})
  })
  const snapshot = (query as { query: (input: { range: '24h' }) => { reading?: { state: string; scenario?: string; reason?: string; closedLegs?: readonly { leg: string; atMs: string }[] } } }).query({ range: '24h' })
  return snapshot.reading ?? { state: 'absent' }
}

describe('周末端到端：场次接上与拆掉', () => {
  it('接上场次：判读成立、档位是原档、closedLegs 两条腿各带真实收市时刻', () => {
    const reading = snapshotOf(true)
    expect(reading.state).toBe('judged')
    expect(reading.scenario).toBe('risk-on')
    // atMs 必须是**最后一个有值收盘**的时刻（2026-12-11T21:55Z），不是窗口末尾、不是「现在」。
    expect(reading.closedLegs).toEqual([
      { leg: 'dxy', atMs: '2026-12-11T21:55:00.000Z' },
      { leg: 'gold', atMs: '2026-12-11T21:55:00.000Z' }
    ])
  })

  it('拆掉注入：回到今天的行为——停盘腿被当成缺数据（legs-missing）', () => {
    const reading = snapshotOf(false)
    expect(reading.state).toBe('undetermined')
    expect(reading.reason).toBe('legs-missing')
  })
})
