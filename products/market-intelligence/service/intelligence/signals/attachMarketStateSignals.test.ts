import { expect, it } from 'vitest'

import type { ClosedBar } from '../cross-asset/binanceCrossAssetClient'
import { crossAssetPolicy } from '../cross-asset/crossAssetPolicy'
import { analysisSchedulePolicy } from '../analysis/analysisSchedulePolicy'
import { attachMarketStateSignals } from './attachMarketStateSignals'

/**
 * 挂载这条链本身：三个入口 → 一拍读数 → 信号。
 *
 * 这里不验判据（那是 `marketStateSharpMove.test.ts` 的事），验的是**形状接得对**：
 * 同步的存量读数、另一份宏观序列、以及「纳指走哪条腿」这三处一旦接错，症状是永远不产信号，
 * 看起来和市场很安静一模一样。
 */
const tickStart = '2026-11-28T03:15:00.000Z'
const bar = (symbol: string, endMs: number, close: number): ClosedBar => ({
  symbol: symbol as ClosedBar['symbol'],
  barOpenMs: endMs - crossAssetPolicy.intervalMs,
  barEndMs: endMs,
  open: String(close), high: String(close), low: String(close), close: String(close), volume: '0'
})

it('turns a passed leg into one available signal, and every unread leg into an unavailable one', async () => {
  const currentMs = Date.parse(tickStart)
  const previousMs = currentMs - analysisSchedulePolicy.tickIntervalMs
  const btc = crossAssetPolicy.assets.btc
  const query = attachMarketStateSignals({
    // 只有 BTC 两条腿都有读数：本拍 110 对上一拍 100 → +10%，过两条线里更严的那条。
    readClosedBars: ({ symbol, fromMs, toMs }) => symbol === btc
      ? [bar(symbol, previousMs, 100), bar(symbol, currentMs, 110)].filter(value => value.barEndMs >= fromMs && value.barEndMs <= toMs)
      : [],
    readMacroSeries: () => [],
    readIndexSource: () => 'proxy'
  })

  const signals = await query.query({ asOf: tickStart })

  const btcSignal = signals.find(entry => entry.signal.ruleId === 'sharp-move-btc')
  expect(btcSignal?.signal).toMatchObject({ moduleId: 'market-state', asset: null, severity: 'medium', readiness: 'available', triggerOwner: 'module-signal' })
  expect(btcSignal?.signal.values.returnPercent).toBe(10)
  // 去重键必须落在**这一拍**的桶上：键里带窗口起点的话，同一件事每拍都会重报一次。
  expect(btcSignal?.signal.dedupeKey).toContain('sharp-move-btc')
  expect(btcSignal?.signal.dedupeKey).toContain(tickStart)
  expect(btcSignal?.window).toEqual({ unit: 'buckets', amount: 1, bucketMs: analysisSchedulePolicy.tickIntervalMs, upperBoundMs: analysisSchedulePolicy.tickIntervalMs })

  // 其余四条腿读不到：它们各一条 `unavailable`，而不是从列表里消失。
  expect(signals).toHaveLength(5)
  for (const entry of signals.filter(value => value.signal.ruleId !== 'sharp-move-btc')) {
    expect(entry.signal.readiness).toBe('unavailable')
  }
})

it('does not judge the index leg when the licensed index answers', async () => {
  const currentMs = Date.parse(tickStart)
  const query = attachMarketStateSignals({
    // 真实指数十五分钟才取一次：即使存量里有 K，这一条腿也不判（先判来源，再判读数）。
    readClosedBars: ({ symbol }) => [bar(symbol, currentMs, 20_000), bar(symbol, currentMs - analysisSchedulePolicy.tickIntervalMs, 19_000)],
    readMacroSeries: () => [],
    readIndexSource: () => 'real'
  })
  const signals = await query.query({ asOf: tickStart })
  const index = signals.find(entry => entry.signal.ruleId === 'sharp-move-nasdaq')
  expect(index?.signal.readiness).toBe('unavailable')
})

/**
 * 急动的**状态机端到端**（2026-12-10，与区间突破同一套语义，各用各的键）。
 *
 * 用户「加上啊」：一次行情只报一次——只有「上一拍没超阈、这一拍超了」才唤起分析；一直在阈值外
 * 照旧是 `passed` 状态（牌子照画），但不再报；必须回落到阈值内再超出去才算下一次。
 */
it('state machine: reports the first crossing only, not every tick while above the line', async () => {
  const { attachMarketStateSignals: attach } = await import('./attachMarketStateSignals')
  const notes = new Map<string, string>()
  const KEY = 'market-state.sharp-move.exceeded'
  const feed = { bars: [] as readonly ReturnType<typeof bar>[] }
  const query = attach({
    readClosedBars: input => feed.bars.filter(candidate =>
      candidate.symbol === input.symbol && candidate.barEndMs >= input.fromMs && candidate.barEndMs <= input.toMs),
    readMacroSeries: () => [],
    readIndexSource: () => 'proxy',
    readPreviousExceeded: ({ previousTickBucketStart }) => {
      const raw = notes.get(KEY)
      if (raw === undefined) return {}
      try {
        const parsed = JSON.parse(raw) as { bucket?: string; outside?: Record<string, boolean> }
        return parsed.bucket === previousTickBucketStart && parsed.outside !== undefined ? parsed.outside : {}
      } catch { return {} }
    },
    writeExceeded: ({ tickBucketStart, exceeded }) => {
      notes.set(KEY, JSON.stringify({ bucket: tickBucketStart, outside: exceeded }))
    }
  })

  const at = async (iso: string, previousClose: number, close: number): Promise<readonly string[]> => {
    const currentMs = Date.parse(iso)
    feed.bars = [
      bar('BTCUSDT', currentMs - analysisSchedulePolicy.tickIntervalMs, previousClose),
      bar('BTCUSDT', currentMs, close)
    ]
    const entries = await query.query({ asOf: iso })
    return entries.map(entry => entry.signal.ruleId).filter(ruleId => ruleId === 'sharp-move-btc')
  }

  // ① 100 → 104：+4% 越过 BTC 相对线 1.5% → 首次命中
  expect(await at('2026-11-28T12:00:00.000Z', 100, 104)).toEqual(['sharp-move-btc'])
  // ② 仍然超阈（104 → 108）：不是「刚穿出去」，不报
  expect(await at('2026-11-28T12:15:00.000Z', 104, 108)).toEqual([])
  // ③ 回落到阈值内（108 → 108.2 只 +0.19%），再穿出去（108.2 → 112）→ 第二次命中
  expect(await at('2026-11-28T12:30:00.000Z', 108, 108.2)).toEqual([])
  expect(await at('2026-11-28T12:45:00.000Z', 108.2, 112)).toEqual(['sharp-move-btc'])
})
