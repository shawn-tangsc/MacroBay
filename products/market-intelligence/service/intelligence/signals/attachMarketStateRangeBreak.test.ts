import { describe, expect, it } from 'vitest'

import type { ClosedBar } from '../cross-asset/binanceCrossAssetClient'
import { attachMarketStateRangeBreakSignals } from './attachMarketStateRangeBreak'

/**
 * 状态机的**端到端**（2026-12-10）：走 Reader → producer 这条真链，不喂判据参数。
 *
 * 为什么必须端到端：判据里写了 `breakout`、Reader 也读了「上一拍是否在外面」，但只要装配处
 * 没把这两个口接上，`previousPassed` 恒为 undefined → `breakout` 恒等于 `passed` → 每拍照报，
 * 状态机等于空转。用户那天三小时 11 次就是这么来的。
 *
 * 持久化用同一套形状：`readPreviousPassed` / `writeOutside` 读写一张 KV（真装配落在
 * `cross_asset_meta`，这里用 Map 顶替，接口与键语义一致）。
 */
const KEY = 'market-state.range-break.outside'
const HISTORY_DAYS = ['2026-11-25', '2026-11-26', '2026-11-27']

function bar(symbol: string, endIso: string, high: number, low: number, close = high): ClosedBar {
  const barEndMs = Date.parse(endIso)
  return {
    symbol: symbol as ClosedBar['symbol'],
    barOpenMs: barEndMs - 300_000,
    barEndMs,
    open: String(low), high: String(high), low: String(low), close: String(close), volume: '1'
  }
}

/** 三个完整日：区间 100–110。今日的 K 由每个 scenario 自己摆。 */
function history(): ClosedBar[] {
  return HISTORY_DAYS.map(day => bar('BTCUSDT', `${day}T23:55:00.000Z`, 110, 100))
}

function mount() {
  const notes = new Map<string, string>()
  const feed = { bars: [] as readonly ClosedBar[] }
  const query = attachMarketStateRangeBreakSignals({
    readClosedBars: input => feed.bars.filter(candidate =>
      candidate.symbol === input.symbol && candidate.barEndMs >= input.fromMs && candidate.barEndMs <= input.toMs),
    readIndexSource: () => 'proxy',
    readPreviousPassed: ({ previousTickBucketStart }) => {
      const raw = notes.get(KEY)
      if (raw === undefined) return {}
      try {
        const parsed = JSON.parse(raw) as { bucket?: string; outside?: Record<string, boolean> }
        // 只有「正好上一拍」的记录才算数：中间漏了一拍就当没有历史（见到即新），
        // 不拿几小时前的状态冒充上一拍。
        return parsed.bucket === previousTickBucketStart && parsed.outside !== undefined ? parsed.outside : {}
      } catch { return {} }
    },
    writeOutside: ({ tickBucketStart, outside }) => {
      notes.set(KEY, JSON.stringify({ bucket: tickBucketStart, outside }))
    }
  })
  return { query, feed, notes }
}

/** 某一拍：今日那根 5 分钟 K 的收盘价决定「在区间内还是外」。 */
async function tickAt(
  harness: ReturnType<typeof mount>,
  iso: string,
  close: number
): Promise<readonly string[]> {
  harness.feed.bars = [...history(), bar('BTCUSDT', iso, Math.max(close, 100), Math.min(close, 110), close)]
  const entries = await harness.query.query({ asOf: iso })
  // 只关心 BTC 这条腿：其余腿在这份夹具里没有 K，会如实产「读不到」的条目，与状态机无关。
  return entries.map(entry => entry.signal.ruleId).filter(ruleId => ruleId === 'range-break-btc')
}

describe('区间突破状态机（端到端：Reader → producer）', () => {
  it('① 第一次穿出去 → 产信号（BTC）', async () => {
    const harness = mount()
    expect(await tickAt(harness, '2026-11-28T12:00:00.000Z', 110.99)).toEqual(['range-break-btc'])
  })

  it('② 下一拍仍在区间外 → 不产信号（状态机生效，不是每拍照报）', async () => {
    const harness = mount()
    await tickAt(harness, '2026-11-28T12:00:00.000Z', 110.99)
    // 价格还在外面（更高），但这不是「新穿出去」。
    expect(await tickAt(harness, '2026-11-28T12:15:00.000Z', 111.2)).toEqual([])
  })

  it('③ 回到区间内、再穿出去 → 第二次产信号', async () => {
    const harness = mount()
    await tickAt(harness, '2026-11-28T12:00:00.000Z', 110.99)
    await tickAt(harness, '2026-11-28T12:15:00.000Z', 111.2)
    // 回到区间内：安静，但要把「不在外面」写回去，下一拍穿出才算新突破。
    expect(await tickAt(harness, '2026-11-28T12:30:00.000Z', 105)).toEqual([])
    expect(await tickAt(harness, '2026-11-28T12:45:00.000Z', 110.99)).toEqual(['range-break-btc'])
  })

  it('④ 中间漏了一拍 → 不拿旧状态冒充上一拍，按「见到即新」处理', async () => {
    const harness = mount()
    await tickAt(harness, '2026-11-28T12:00:00.000Z', 110.99)
    // 跳过 12:15，直接 12:30：上一拍的记录（12:00）与「上一拍桶」（12:15）对不上 → 视为没有历史。
    expect(await tickAt(harness, '2026-11-28T12:30:00.000Z', 111.2)).toEqual(['range-break-btc'])
  })
})
