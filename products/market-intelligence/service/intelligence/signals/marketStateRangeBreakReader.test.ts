import { describe, expect, it } from 'vitest'

import type { ClosedBar } from '../cross-asset/binanceCrossAssetClient'
import {
  createRangeBreakTickReader,
  type RangeBreakTickReaderDeps
} from './marketStateRangeBreakReader'
import { evaluateRangeBreak, type RangeBreakLeg } from './marketStateRangeBreak'

/**
 * 区间突破的读取口：从 5 分钟存量聚合出「过去三个完整日」的盘中高低。
 *
 * 这一层最容易错的两处，用例专门钉：
 *
 * 1. **一根 K 归哪一天按它的结束时刻算**。23:55–00:00 那根属于前一天；按开始时刻归会把它算到新的一天，
 *    那一天的高低就同时吃到两天。
 * 2. **缺一天不许往前补**。中间少一天就拿更早的一天顶上，读出来的是「过去四天里的三天」，
 *    区间变宽、破位被吞掉，而且看板上没有任何痕迹。
 */
const ASOF = '2026-11-28T12:00:00.000Z'
const TICK = '2026-11-28T12:00:00.000Z'
const PREVIOUS_TICK = '2026-11-28T11:45:00.000Z'

function bar(symbol: string, endIso: string, high: number, low: number, close = high): ClosedBar {
  const barEndMs = Date.parse(endIso)
  return {
    symbol: symbol as ClosedBar['symbol'],
    barOpenMs: barEndMs - 300_000,
    barEndMs,
    open: String(low), high: String(high), low: String(low), close: String(close), volume: '1'
  }
}

function reader(options: Readonly<{
  bars?: readonly ClosedBar[]
  indexSource?: 'real' | 'proxy' | 'unavailable'
  throwFor?: string
}> = {}) {
  const deps: RangeBreakTickReaderDeps = {
    readStore: (input) => {
      if (options.throwFor === input.symbol) throw new Error('cross-asset-store-unavailable')
      return (options.bars ?? []).filter(candidate =>
        candidate.symbol === input.symbol && candidate.barEndMs >= input.fromMs && candidate.barEndMs <= input.toMs)
    },
    readIndexSource: async () => options.indexSource ?? 'proxy'
  }
  return createRangeBreakTickReader(deps)
}

function legOf(results: ReturnType<typeof evaluateRangeBreak>, leg: RangeBreakLeg) {
  const found = results.find(result => result.leg === leg)
  if (!found) throw new Error(`no result for ${leg}`)
  return found
}

/** 三个完整日 + 今日桶都在的底子：区间 100–110，今日最高 200（不许进区间）。 */
function quietHistory(): ClosedBar[] {
  return [
    bar('BTCUSDT', '2026-11-25T23:55:00.000Z', 108, 101),
    bar('BTCUSDT', '2026-11-26T23:55:00.000Z', 110, 100),
    bar('BTCUSDT', '2026-11-27T23:55:00.000Z', 106, 102),
    bar('BTCUSDT', TICK, 200, 104, 104),
    bar('BTCUSDT', PREVIOUS_TICK, 104, 103)
  ]
}

describe('createRangeBreakTickReader', () => {
  it('attributes a bar to the day its close falls in, not to the day it opened', async () => {
    // 23:55–00:00 那根收在 28 日 00:00，属于 **27 日**；00:00–00:05 那根才属于 28 日。
    const readTick = reader({
      bars: [
        // 开盘 27 日 23:55、收盘 28 日 00:00：这一根属于 27 日。
        bar('BTCUSDT', '2026-11-28T00:00:00.000Z', 110, 100),
        // 开盘 28 日 00:00、收盘 00:05：这一根才属于 28 日。
        bar('BTCUSDT', '2026-11-28T00:05:00.000Z', 120, 105),
        bar('BTCUSDT', '2026-11-26T23:55:00.000Z', 108, 101),
        bar('BTCUSDT', '2026-11-25T23:55:00.000Z', 107, 99)
      ]
    })
    const reading = await readTick({ asOf: '2026-11-28T00:10:00.000Z' })
    const days = reading.legs.btc!.days
    expect(days.map(day => day.day)).toEqual(['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28'])
    expect(days.find(day => day.day === '2026-11-27')).toMatchObject({ high: 110, low: 100, complete: true })
    expect(days.find(day => day.day === '2026-11-28')).toMatchObject({ high: 120, low: 105, complete: false })
  })

  it('never invents an empty day for a weekend or a market holiday', async () => {
    // 2026-11-28 是周六，11-26 是感恩节：交易日腿的最后三天是 24、25、27。
    // 感恩节与周六都不是「空日」——它们根本不是候选日。
    const readTick = reader({
      bars: [
        bar('QQQUSDT', '2026-11-24T23:55:00.000Z', 108, 101),
        bar('QQQUSDT', '2026-11-25T23:55:00.000Z', 110, 100),
        bar('QQQUSDT', '2026-11-27T23:55:00.000Z', 106, 102)
      ]
    })
    const reading = await readTick({ asOf: ASOF })
    const days = reading.legs.index!.days
    expect(days.map(day => day.day)).toEqual(['2026-11-24', '2026-11-25', '2026-11-27'])
    expect(days.every(day => day.high !== null && day.low !== null && day.complete)).toBe(true)
    // 区间照常判得出来：收盘 106 在区间内。
    expect(legOf(evaluateRangeBreak({ ...reading, legs: { ...reading.legs, index: { ...reading.legs.index!, close: 106 } } }), 'index').decision)
      .toBe('quiet')
  })

  it('reports a missing middle day as a broken window instead of reaching further back', async () => {
    // 26 日一根都没有：不许拿 24 日补成「三个完整日」。
    const readTick = reader({
      bars: [
        bar('BTCUSDT', '2026-11-24T23:55:00.000Z', 130, 90),
        bar('BTCUSDT', '2026-11-25T23:55:00.000Z', 108, 101),
        bar('BTCUSDT', '2026-11-27T23:55:00.000Z', 106, 102),
        bar('BTCUSDT', TICK, 104, 103)
      ]
    })
    const reading = await readTick({ asOf: ASOF })
    const days = reading.legs.btc!.days
    expect(days.map(day => [day.day, day.high])).toEqual([
      ['2026-11-25', 108],
      ['2026-11-26', null],
      ['2026-11-27', 106],
      ['2026-11-28', 104]
    ])
    const btc = legOf(evaluateRangeBreak(reading), 'btc')
    expect(btc.decision).toBe('unreadable')
    expect(btc.reason).toBe('window-gap')
  })

  it('keeps today out of the range while still carrying it as an incomplete bucket', async () => {
    const readTick = reader({ bars: quietHistory() })
    const reading = await readTick({ asOf: ASOF })
    expect(reading.legs.btc!.days.at(-1)).toMatchObject({ day: '2026-11-28', high: 200, complete: false })
    const btc = legOf(evaluateRangeBreak(reading), 'btc')
    // 今日最高 200 若进了区间，上限就是 200，收盘 104 永远破不了——这里判的是区间 100–110。
    expect(btc.rangeHigh).toBe(110)
    expect(btc.decision).toBe('quiet')
  })

  it('tells a failed read apart from a gap', async () => {
    const failed = await reader({ throwFor: 'BTCUSDT', bars: quietHistory() })({ asOf: ASOF })
    const failedBtc = legOf(evaluateRangeBreak(failed), 'btc')
    expect(failedBtc.decision).toBe('unreadable')
    expect(failedBtc.reason).toBe('read-failed')

    const missingDay = await reader({
      bars: [
        bar('BTCUSDT', '2026-11-25T23:55:00.000Z', 108, 101),
        bar('BTCUSDT', '2026-11-27T23:55:00.000Z', 106, 102),
        bar('BTCUSDT', TICK, 104, 103)
      ]
    })({ asOf: ASOF })
    const gapBtc = legOf(evaluateRangeBreak(missingDay), 'btc')
    expect(gapBtc.reason).toBe('window-gap')
    // 两个理由必须不同：一个是去查数据，一个是等那一天的数据到齐。
    expect(gapBtc.reason).not.toBe(failedBtc.reason)
  })

  it('says why the dollar and gold cannot be judged instead of pretending they are quiet', async () => {
    const reading = await reader({ bars: quietHistory() })({ asOf: ASOF })
    // 宏观序列只有单点读数，没有盘中高低：拿读数当高低就是编一个区间出来。
    for (const leg of ['dxy', 'gold'] as const) {
      expect(reading.legs[leg]?.unavailable).toBe('no-intraday-high-low')
      const result = legOf(evaluateRangeBreak(reading), leg)
      expect(result.decision).toBe('unreadable')
      expect(result.reason).toBe('no-intraday-high-low')
    }
  })

  it('does not judge the index while the real cash index answers the row', async () => {
    const reading = await reader({ bars: quietHistory(), indexSource: 'real' })({ asOf: ASOF })
    expect(reading.indexSource).toBe('real')
    expect(legOf(evaluateRangeBreak(reading), 'index').reason).toBe('index-real')
  })

  it('anchors the tick on the bucket start and gives every judged leg a close', async () => {
    const reading = await reader({ bars: quietHistory() })({ asOf: '2026-11-28T12:00:00.183Z' })
    expect(reading.tickBucketStart).toBe(TICK)
    expect(reading.previousTickBucketStart).toBe(PREVIOUS_TICK)
    expect(reading.legs.btc!.close).toBe(104)
  })
})
