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
